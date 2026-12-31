import { mock, test } from 'node:test';
import assert from 'node:assert/strict';

const calls = [];
globalThis.orbit = { call: async (cap, action, payload) => { calls.push({ cap, action, payload }); return { ok: true }; }, on: () => () => {} };
globalThis.BroadcastChannel = class { postMessage() {} };
const { state } = await import('../electron/extensions/onda/store.js');
const { ps, onDue, answerPrompt, playByName, playOccurrence, togglePause, stop } = await import('../electron/extensions/onda/player.js');
const { normalizeShow } = await import('../electron/extensions/onda/lib.js');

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
