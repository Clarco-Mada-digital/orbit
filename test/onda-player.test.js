import { test } from 'node:test';
import assert from 'node:assert/strict';

const calls = [];
globalThis.orbit = { call: async (cap, action, payload) => { calls.push({ cap, action, payload }); return { ok: true }; }, on: () => () => {} };
globalThis.BroadcastChannel = class { postMessage() {} };
const { state } = await import('../electron/extensions/onda/store.js');
const { ps, onDue, answerPrompt } = await import('../electron/extensions/onda/player.js');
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
