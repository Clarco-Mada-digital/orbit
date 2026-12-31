import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Une chaîne simulée : `feed` est ce que la source propose.
let feed = [];
let downloads = [];
let failing = false;
globalThis.orbit = {
  on: () => () => {},
  call: async (cap, action, p) => {
    await new Promise((r) => { setTimeout(r, 2); });
    if (action === 'fetch') {
      const items = feed.map((i) => `<item><title>${i.t}</title><guid>${i.t}</guid><enclosure url="https://x.test/${i.t}.mp3" type="audio/mpeg"/>${i.d ? `<pubDate>${new Date(i.d).toUTCString()}</pubDate>` : ''}</item>`);
      return { ok: true, status: 200, text: `<rss><channel><title>C</title>${items.join('')}</channel></rss>` };
    }
    if (action === 'download') {
      downloads.push(p.url);
      return failing ? { ok: false, error: 'coupure' } : { ok: true, file: `${p.name}.mp3`, size: 1 };
    }
    return { ok: true, files: [] };
  },
};
const { state } = await import('../electron/extensions/onda/store.js');
const engine = await import('../electron/extensions/onda/engine.js');
const { normalizeShow, newItems, trackId } = await import('../electron/extensions/onda/lib.js');

// Midi : ni « il y a une heure » ni « dans une heure » ne changent de jour.
const noon = new Date().setHours(12, 0, 0, 0);
const DAY = 86400000;
const old = [{ t: 'hier', d: noon - DAY }, { t: 'avant-hier', d: noon - 2 * DAY }, { t: 'vieux', d: noon - 3 * DAY }];
let n = 0;
const make = (watch = {}, source = {}) => {
  const show = normalizeShow({ id: `s${n += 1}`, name: 'Journal', source: { kind: 'rss', urls: [`https://x.test/feed${n}.xml`], mode: 'new', watch: { enabled: true, ...watch }, ...source }, schedule: { days: [0, 1, 2, 3, 4, 5, 6], times: ['08:00', '18:00'] } });
  state.shows = [show];
  return show;
};
const occ = (show, id) => ({ key: `${show.id}@${id}`, showId: show.id, at: noon });
const titles = () => state.episodes.filter((e) => e.status === 'ready').map((e) => e.title).sort();
// Le cache de la source dure une minute : une source modifiée le vide.
const check = async (show) => {
  engine.saveShow(show);
  await engine.watchNow(show.id);
};

beforeEach(() => {
  Object.assign(state, { shows: [], episodes: [], memory: {}, watch: {}, checks: {}, banned: {}, renewals: {} });
  state.settings.notify = false;
  downloads = [];
  failing = false;
  feed = old;
});

test('l’horaire et la surveillance au même moment : un seul épisode', async () => {
  const show = make();
  feed = [old[0]];
  await Promise.all([engine.watchNow(show.id), engine.prepare(show, occ(show, 'a'))]);
  assert.deepEqual(titles(), ['hier']);
  assert.equal(downloads.length, 1);
  assert.equal(state.episodes[0].occ, `${show.id}@a`);
});

test('sans nouveauté, un ancien épisode n’est jamais pris', async () => {
  const show = make({ onePerDay: true });
  await check(show);
  assert.deepEqual(titles(), ['hier']);
  await check(show);
  await check(show);
  assert.deepEqual(titles(), ['hier']);
  assert.equal(engine.foundToday(show), false, 'celui du jour reste attendu');
  feed = [{ t: 'jour', d: noon }, ...old];
  await check(show);
  assert.deepEqual(titles(), ['hier', 'jour']);
  assert.equal(engine.foundToday(show), true);
});

test('un épisode du jour récupéré par l’horaire suffit : plus de recherche', async () => {
  const show = make({ onePerDay: true });
  feed = [{ t: 'jour', d: noon }, ...old];
  await engine.prepare(show, occ(show, 'a'));
  assert.equal(engine.foundToday(show), true);
  await engine.prepare(show, occ(show, 'b'));
  assert.deepEqual(titles(), ['jour'], 'le second passage rediffuse le même');
  assert.deepEqual(state.episodes[0].alsoOcc, [`${show.id}@b`]);
});

test('matin : épisode d’hier ; le soir, celui du jour prend sa place', async () => {
  const show = make({ onePerDay: true });
  await engine.prepare(show, occ(show, 'a'));
  feed = [{ t: 'jour', d: noon }, ...old];
  await check(show);
  const [ep] = await engine.prepare(show, occ(show, 'b'));
  assert.equal(ep.title, 'jour');
  assert.deepEqual(titles(), ['hier', 'jour']);
});

test('un épisode supprimé ne revient pas', async () => {
  const show = make();
  await check(show);
  for (const e of [...state.episodes]) engine.removeEpisode(e.id);
  await check(show);
  assert.deepEqual(titles(), []);
});

test('un échec est retenté, sans empiler les essais', async () => {
  const show = make({ onePerDay: true });
  await check(show);
  feed = [{ t: 'jour', d: noon }, ...old];
  failing = true;
  await check(show);
  await check(show);
  assert.equal(state.episodes.filter((e) => e.status === 'error').length, 1);
  assert.equal(engine.foundToday(show), false);
  failing = false;
  await check(show);
  assert.deepEqual(titles(), ['hier', 'jour']);
  assert.equal(state.episodes.length, 2);
});

test('au-delà du maximum, le reste arrive à la vérification suivante', async () => {
  const show = make({ max: 1 });
  await check(show);
  feed = [{ t: 'n2', d: noon }, { t: 'n1', d: noon - 60000 }, ...old];
  await check(show);
  assert.deepEqual(titles(), ['hier', 'n2']);
  await check(show);
  assert.deepEqual(titles(), ['hier', 'n1', 'n2']);
});

test('les doublons d’une version précédente sont retirés', async () => {
  const show = make();
  const ep = { showId: show.id, key: 'k', url: 'https://youtu.be/abcdefghijk', status: 'ready', addedAt: noon, position: 0 };
  state.episodes = [{ ...ep, id: 'a', origin: 'watch', occ: null }, { ...ep, id: 'b', key: 'autre', url: 'https://www.youtube.com/watch?v=abcdefghijk&list=x', origin: 'show', occ: 'z', video: true }];
  await engine.cleanup();
  assert.deepEqual(state.episodes.map((e) => e.id), ['b']);
});

test('sans dates : seul ce qui est en tête est nouveau', () => {
  const list = (...keys) => keys.map((key, order) => ({ key, order, guessedDate: 1000 - order, link: 0 }));
  const seen = new Set(['a', 'b']);
  assert.deepEqual(newItems(list('n', 'a', 'b', 'ancien'), seen).map((i) => i.key), ['n']);
  assert.deepEqual(newItems(list('a', 'b', 'ancien'), seen), []);
  assert.equal(trackId({ url: 'https://youtube.com/shorts/abcdefghijk' }), trackId({ key: 'https://youtu.be/abcdefghijk' }));
});
