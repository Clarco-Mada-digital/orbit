import { mock, test } from 'node:test';
import assert from 'node:assert/strict';

const calls = [];
let answer = () => ({ ok: true });
globalThis.orbit = { call: async (cap, action, payload) => { calls.push({ cap, action, payload }); return answer(cap, action, payload); }, on: () => () => {} };
globalThis.BroadcastChannel = class { postMessage() {} };
const { state } = await import('../electron/extensions/onda/store.js');
const { ps, onDue, answerPrompt, playByName, playOccurrence, playLink, togglePause, stop } = await import('../electron/extensions/onda/player.js');
const { normalizeShow, liveTarget, liveInPage } = await import('../electron/extensions/onda/lib.js');

test('une émission proposée pendant une lecture peut passer juste après, avant la file existante', () => {
  const show = normalizeShow({ id: 'journal', name: 'Journal', source: { kind: 'links', urls: ['https://example.com'] }, schedule: { days: [1], times: ['08:00'] } });
  state.shows = [show]; state.settings.notify = false;
  ps.item = { kind: 'episode', title: 'Lecture en cours' };
  ps.queue = [{ kind: 'episode', id: 'suivant' }];
  const occ = { key: 'journal@test', showId: show.id, at: Date.now() };
  onDue(show, occ, [{ id: 'episode', title: 'Actualités' }]);
  const prompt = calls.find((c) => c.action === 'prompt').payload.prompt;
  assert.deepEqual(prompt.actions.map((a) => a.id), ['later', 'after', 'listen']);
  answerPrompt(prompt.id, 'after');
  assert.equal(ps.item.title, 'Lecture en cours');
  assert.equal(ps.queue[0].occ.key, occ.key);
  assert.equal(ps.queue[1].id, 'suivant');
});

// ── Direct ───────────────────────────────────────────────────────────────────
class FakeAudio extends EventTarget {
  constructor() { super(); FakeAudio.last = this; this.paused = true; this.volume = 1; this.currentTime = 0; this.loads = []; }
  set src(v) { this.url = v; this.loads.push(v); }
  get src() { return this.url; }
  hasAttribute() { return Boolean(this.url); }
  removeAttribute() { this.url = ''; }
  load() {}
  async play() { this.paused = false; this.dispatchEvent(new Event('play')); }
  pause() { this.paused = true; this.dispatchEvent(new Event('pause')); }
}
// Une seule horloge simulée pour tous : dans une nouvelle, effacer un minuteur
// de l'ancienne en retire un autre au hasard (défaut de node:test).
let clock = false;
const radio = (t) => {
  if (!clock) mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: new Date(2026, 5, 1, 12).getTime() });
  clock = true;
  globalThis.Audio = FakeAudio;
  const show = normalizeShow({ id: 'radio', name: 'Radio', duration: 30, source: { kind: 'stream', urls: ['https://radio.test/live.mp3'] }, schedule: { days: [0, 1, 2, 3, 4, 5, 6], times: ['11:00'] } });
  state.shows = [show];
  t.after(() => stop());
  return show;
};
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

test('un direct lancé après son créneau joue en continu', async (t) => {
  const show = radio(t);
  await playByName('Radio');
  await settle();
  for (let i = 0; i < 1200; i += 1) { FakeAudio.last.currentTime += 3; mock.timers.tick(3000); }
  assert.equal(ps.item?.kind, 'stream');
  assert.equal(ps.playing, true);
  assert.equal(FakeAudio.last.volume, state.settings.volume);
  stop();
  // Même chose depuis la ligne du passage de 11 h (30 min), cliquée à 13 h.
  await playOccurrence({ key: 'radio@x', showId: show.id, at: Date.now() - 2 * 3600_000 });
  assert.equal(ps.item.until, null);
});

test('un direct dans son créneau s’arrête à la fin de celui-ci, et ne télécharge plus', async (t) => {
  const show = radio(t);
  await playOccurrence({ key: 'radio@x', showId: show.id, at: Date.now() - 10 * 60_000 });
  await settle();
  FakeAudio.last.currentTime = 1;
  assert.equal(ps.item.until, Date.now() + 20 * 60_000);
  for (let i = 0; i < 415; i += 1) { FakeAudio.last.currentTime += 3; mock.timers.tick(3000); }
  assert.equal(ps.item, null);
  assert.equal(FakeAudio.last.src, '');
});

test('un flux coupé ou figé est repris ; la pause coupe vraiment', async (t) => {
  radio(t);
  await playByName('Radio');
  await settle();
  const a = FakeAudio.last;
  const before = a.loads.length;
  for (const name of ['ended', 'error']) {
    a.currentTime += 1;
    mock.timers.tick(3000);
    a.dispatchEvent(new Event(name));
    assert.equal(ps.item?.kind, 'stream');
    mock.timers.tick(2000);
    await settle();
  }
  assert.equal(a.loads.length, before + 2);
  for (let i = 0; i < 8; i += 1) mock.timers.tick(3000); // le son n'avance plus
  await settle();
  mock.timers.tick(3000);
  await settle();
  assert.equal(a.loads.length, before + 3);
  togglePause();
  assert.equal(a.src, '');
  mock.timers.tick(60000);
  assert.equal(a.loads.length, before + 3);
  togglePause();
  await settle();
  assert.equal(ps.playing, true);
});

test('une radio qui ne répond jamais finit par le dire', async (t) => {
  radio(t);
  await playByName('Radio');
  await settle();
  for (let i = 0; i < 8; i += 1) {
    FakeAudio.last.dispatchEvent(new Event('error'));
    mock.timers.tick(31000);
    await settle();
  }
  assert.equal(ps.item, null);
  assert.match(ps.error, /ne répond pas/);
});

// ── Direct YouTube ou Facebook ───────────────────────────────────────────────
// Le cadre du site : `site({...})` rejoue ce que sa page envoie.
const site = (t) => {
  let listener;
  const sent = [];
  const frame = { src: '', contentWindow: { postMessage: (m) => sent.push(m) } };
  globalThis.document = { createElement: () => frame };
  globalThis.window = { addEventListener: (_n, fn) => { listener ||= fn; site.listener ||= fn; } };
  site.frame ||= frame; // le lecteur n'est créé qu'une fois
  site.sent ||= sent;
  t.after(() => { answer = () => ({ ok: true }); });
  return (data) => site.listener({ source: site.frame.contentWindow, data: { onda: 'direct', ...data } });
};
const page = (id) => ({ ok: true, text: id ? `<link rel="canonical" href="https://www.youtube.com/watch?v=${id}">` : '<html>' });

test('le direct d’une chaîne est attendu, puis joué, mis en pause et repris', async (t) => {
  radio(t);
  const say = site(t);
  let id = '';
  answer = (cap, action) => (cap === 'net' && action === 'fetch' ? page(id) : { ok: true });
  assert.equal((await playLink('https://www.youtube.com/@chaine')).ok, true);
  await settle();
  assert.equal(calls.filter((c) => c.cap === 'net').at(-1).payload.url, 'https://www.youtube.com/@chaine/live');
  assert.match(ps.error, /Pas encore en direct/);
  id = 'abcdefghijk';
  mock.timers.tick(30_000);
  await settle();
  assert.match(site.frame.src, /onda\/direct\.html\?yt=abcdefghijk&v=/);
  say({ type: 'state', time: 5, playing: true, held: false });
  mock.timers.tick(3000);
  assert.deepEqual([ps.playing, ps.error], [true, '']);
  // La pause garde le lecteur du site ; elle n'est pas prise pour une coupure.
  const src = site.frame.src;
  togglePause();
  say({ type: 'state', time: 5, playing: false, held: true });
  mock.timers.tick(180_000);
  assert.deepEqual([ps.playing, site.frame.src, site.sent.at(-1).cmd], [false, src, 'pause']);
  togglePause();
  say({ type: 'state', time: 9, playing: true, held: false });
  assert.equal(ps.playing, true);
  // L'émission se termine et la chaîne n'est plus en direct : c'est fini.
  id = '';
  mock.timers.tick(3000);
  say({ type: 'ended' });
  for (let i = 0; i < 6; i += 1) { mock.timers.tick(5000); await settle(); }
  assert.deepEqual([ps.item, ps.error], [null, '']);
});

test('« Écouter maintenant » : vidéo précise, vidéo interdite, radio sans extension', async (t) => {
  radio(t);
  const say = site(t);
  answer = (cap, action) => (action === 'probe' ? { ok: true, type: 'audio/mpeg' } : { ok: true });
  const shows = state.shows.length;
  await playLink('https://www.facebook.com/page/videos/1234567890123/');
  await settle();
  assert.match(decodeURIComponent(site.frame.src), /fb=https:\/\/www\.facebook\.com\/watch\/\?v=1234567890123/);
  say({ type: 'ended' });
  assert.equal(ps.item, null);
  await playLink('https://youtu.be/abcdefghijk');
  await settle();
  say({ type: 'error', code: 150 });
  assert.match(ps.error, /que sur YouTube/);
  await playLink('https://ecoute.test/fip');
  await settle();
  assert.deepEqual([ps.item.kind, FakeAudio.last.src], ['stream', 'https://ecoute.test/fip']);
  assert.equal(state.shows.length, shows);
  assert.equal((await playLink('pas une adresse')).ok, false);
});

test('reconnaître un direct YouTube ou Facebook', () => {
  const target = (u) => { const r = liveTarget(u); return r && (r.id || r.page); };
  assert.equal(target('https://www.youtube.com/live/abcdefghijk?si=x'), 'abcdefghijk');
  assert.equal(target('https://m.youtube.com/channel/UCabc/streams'), 'https://www.youtube.com/channel/UCabc/live');
  assert.equal(target('https://www.youtube.com/playlist?list=PL1'), null);
  assert.equal(target('https://web.facebook.com/watch/live/?v=1234567890'), '1234567890');
  assert.equal(target('https://www.facebook.com/page/videos/un-titre/1234567890/'), '1234567890');
  assert.equal(target('https://www.facebook.com/MaRadio'), 'https://www.facebook.com/MaRadio/live');
  assert.equal(target('https://www.facebook.com/profile.php?id=1000'), 'https://www.facebook.com/1000/live');
  assert.equal(target('https://fb.watch/abc/'), 'https://fb.watch/abc/');
  assert.equal(target('https://exemple-facebook.com.pirate.test/x'), null);
  assert.equal(liveInPage('facebook', '{"user":{"currently_live_video":{"id":"1234567890","x":1}}}').id, '1234567890');
  assert.equal(liveInPage('facebook', '{"id":"1234567890","is_live_streaming":false}'), null);
  assert.equal(liveInPage('youtube', '<link rel="canonical" href="https://www.youtube.com/channel/UCabc">'), null);
  // Le magnétoscope ne vaut que pour les radios.
  const show = (url) => normalizeShow({ name: 'x', record: true, source: { kind: 'stream', urls: [url] }, schedule: { days: [1], times: ['08:00'] } }).record;
  assert.deepEqual([show('https://www.youtube.com/@x'), show('https://radio.test/live.mp3')], [false, true]);
});
