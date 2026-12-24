import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memorySummary, sleepCandidates } from '../src/lib/health.js';

test('jamais en veille : app affichée, écran partagé, lecture en cours', () => {
  const apps = ['active', 'split', 'music', 'idle', 'closed'].map((id) => ({ id })).concat({ id: 'asleep', sleeping: true });
  const open = new Set(['active', 'split', 'music', 'idle', 'asleep']);
  const state = { activeApp: 'active', splitIds: ['split'], media: { music: { playing: true }, idle: { playing: false } } };
  assert.deepEqual(sleepCandidates(apps, open, state).map((a) => a.id), ['idle']);
});

test('un processus partagé ne compte qu’une fois', () => {
  const { totalKb, shared } = memorySummary({
    a: { pid: 1, residentSet: 100 },
    b: { pid: 1, residentSet: 100 },
    c: { pid: 2, residentSet: 50 },
  });
  assert.equal(totalKb, 150);
  assert.deepEqual([...shared], ['a', 'b']);
  assert.equal(memorySummary(undefined).totalKb, 0);
});
