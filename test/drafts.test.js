import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MAX_DRAFTS, getDraft, readDrafts, removeDraft, saveDraft, draftIdForFile } from '../src/lib/drafts.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

test('un brouillon s’enregistre, se met à jour sans doublon, puis se retire', () => {
  const s = memory();
  saveDraft({ id: 'new:1', name: 'Idée.md', text: 'a' }, s, 1);
  saveDraft({ id: 'new:1', name: 'Idée.md', text: 'ab' }, s, 2);
  assert.equal(readDrafts(s).length, 1);
  assert.equal(getDraft('new:1', s).text, 'ab');
  removeDraft('new:1', s);
  assert.equal(readDrafts(s).length, 0);
});

test('le plus récent en tête, et pas plus de MAX_DRAFTS', () => {
  const s = memory();
  for (let i = 0; i < MAX_DRAFTS + 5; i += 1) saveDraft({ id: `d${i}`, text: String(i) }, s, i);
  const list = readDrafts(s);
  assert.equal(list.length, MAX_DRAFTS);
  assert.equal(list[0].id, `d${MAX_DRAFTS + 4}`);
});

test('stockage illisible ou plein : jamais d’exception', () => {
  const broken = { getItem: () => '{pas du json', setItem: () => { throw new Error('quota'); } };
  assert.deepEqual(readDrafts(broken), []);
  assert.equal(saveDraft({ id: 'x', text: 'y' }, broken), false);
  assert.equal(draftIdForFile('/a/b.md'), 'file:/a/b.md');
});
