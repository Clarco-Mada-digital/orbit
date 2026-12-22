import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSource, renewWindow, renewMs } from '../electron/extensions/onda/lib.js';

const items = Array.from({ length: 30 }, (_, i) => ({ key: `k${i}` }));

test('le renouvellement tourne début, milieu, fin', () => {
  const { renew } = normalizeSource({ kind: 'links', urls: ['https://a.b'], renew: { enabled: true, every: 3, unit: 'days' } });
  assert.equal(renew.from, 'rotate');
  assert.equal(renewMs(renew), 3 * 86400000);
  assert.equal(renewWindow(items, renew, 0)[0].key, 'k0');
  assert.equal(renewWindow(items, renew, 1)[0].key, 'k10');
  assert.equal(renewWindow(items, renew, 2)[0].key, 'k20');
  assert.equal(renewWindow(items, renew, 3)[0].key, 'k0');
});

test('options fixes, liste courte et désactivation', () => {
  const end = normalizeSource({ kind: 'rss', urls: ['https://a.b/f'], renew: { enabled: true, from: 'end' } }).renew;
  assert.equal(renewWindow(items, end, 0)[0].key, 'k20');
  assert.equal(renewWindow(items, end, 0, () => 0.5).length, 10);
  assert.equal(renewWindow(items.slice(0, 4), end, 0).length, 4);
  assert.equal(normalizeSource({ kind: 'folder', renew: { enabled: true } }).renew.enabled, false);
  assert.equal(renewWindow(items, normalizeSource({ kind: 'links' }).renew, 1).length, 30);
});
