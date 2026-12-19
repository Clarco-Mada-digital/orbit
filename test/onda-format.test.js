import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSource, videoAt, ymd } from '../electron/extensions/onda/lib.js';

const saturday = (hour, minute = 0) => new Date(2026, 11, 19, hour, minute).getTime();
const weekend = { days: [6], video: true };
const source = formatRules => normalizeSource({ kind: 'links', formatRules });

test('Onda conserve le réglage historique et applique les exceptions par jour', () => {
  assert.equal(videoAt(normalizeSource({ video: true }), saturday(9)), true);
  assert.equal(videoAt(source([weekend]), saturday(9)), true);
  assert.equal(videoAt(source([weekend]), saturday(9) + 86400000), false);
  assert.equal(videoAt(normalizeSource({ video: true, formatRules: [{ days: [6], video: false }] }), saturday(9)), false);
  assert.deepEqual(source([{ days: [9], video: true }, { ...weekend, from: '25:00' }]).formatRules, []);
});

test('Onda applique la première plage et exclut sa borne de fin', () => {
  const evening = { days: [], from: '18h', video: true };
  const src = source([{ days: [6], from: '19:00', until: '20:00', video: false }, evening]);
  assert.deepEqual([17, 18, 19, 20].map(h => videoAt(src, saturday(h))), [false, true, false, true]);
  const night = source([{ ...weekend, from: '22:00', until: '02:00' }]);
  assert.equal(videoAt(night, saturday(1)), false);
  assert.equal(videoAt(night, saturday(22)), true);
  assert.equal(videoAt(night, saturday(25, 59)), true);
  assert.equal(videoAt(night, saturday(26)), false);
});

test('Onda prépare la même émission en audio puis en vidéo et réutilise chaque format', async () => {
  const modes = [];
  globalThis.orbit = { on: () => () => {}, call: async (_, action, payload) => {
    if (action === 'download') modes.push(payload.mode);
    return { ok: true, file: payload.name };
  } };
  const { state } = await import('../electron/extensions/onda/store.js');
  const { prepare } = await import('../electron/extensions/onda/engine.js');
  const show = { id: 'journal', source: { ...source([{ ...weekend, from: '18:00', until: '22:00' }]), advance: 'daily' } };
  const day = ymd(new Date(saturday(8)));
  state.episodes = [{ id: 'morning', key: 'item', showId: show.id, via: 'media', occ: '8', day,
    url: 'https://example.org/episode', title: 'Journal', video: false, status: 'ready' }];
  const at = hour => prepare(show, { key: String(hour), at: saturday(hour) });
  const [evening] = await at(18);
  assert.equal(evening.video, true);
  assert.equal((await at(20))[0].id, evening.id);
  assert.equal((await at(23))[0].id, 'morning');
  assert.equal((await at(8))[0].id, 'morning');
  assert.deepEqual(modes, ['video']);
});

test('Un mot ou une expression et le créneau doivent correspondre au même épisode', () => {
  const src = source([{ ...weekend, from: '18:00', contains: 'débat, édition spéciale' }]);
  const special = { title: 'Journal ÉDITION   SPECIALE' };
  assert.equal(videoAt(src, saturday(18), special), true);
  assert.equal(videoAt(src, saturday(17), special), false);
  assert.equal(videoAt(src, saturday(42), special), false);
  assert.equal(videoAt(src, saturday(18), { title: 'Le grand debat' }), true);
  assert.equal(videoAt(src, saturday(18), { description: 'débat' }), false);
});

test('Description facultative, priorité et exception audio', () => {
  const src = source([
    { days: [], searchIn: 'description', contains: 'rediffusion', video: false },
    { days: [], searchIn: 'all', contains: "l'invité", video: true },
  ]);
  assert.equal(videoAt(src, saturday(12), { description: 'L’invité du jour' }), true);
  assert.equal(videoAt(src, saturday(12), { title: 'L’invité' }), true);
  assert.equal(videoAt(src, saturday(12), { title: 'L’invité', description: 'Rediffusion' }), false);
  assert.equal(videoAt(src, saturday(12), { title: 'Journal' }), false);
});

test('Onda lit les descriptions publiques YouTube et Open Graph', async () => {
  const { parseYoutubeFeed, mediaDescription } = await import('../electron/extensions/onda/lib.js');
  const [item] = parseYoutubeFeed('<entry><yt:videoId>wGr6uM0e998</yt:videoId><published>2026-12-04T22:01:08Z</published><media:description>Sport &amp; débat</media:description></entry>');
  assert.equal(item.description, 'Sport & débat');
  assert.equal(mediaDescription('<meta content="Débat &amp; sport" property="og:description">'), 'Débat & sport');
  assert.equal(mediaDescription('<title>Débat</title>'), '');
});
