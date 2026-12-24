import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDataSaver, HEAVY_IMAGE_BYTES } from '../electron/data-saver.js';

const response = (over = {}) => ({
  webContentsId: 7,
  resourceType: 'image',
  responseHeaders: { 'Content-Length': [String(HEAVY_IMAGE_BYTES + 1)] },
  ...over,
});

test('éteinte, elle ne refuse rien', () => {
  assert.equal(createDataSaver().refuse(response()), false);
});

test('allumée, elle ne refuse que les images lourdes', () => {
  const s = createDataSaver();
  s.setEnabled(true);
  assert.equal(s.refuse(response()), true);
  assert.equal(s.refuse(response({ responseHeaders: { 'content-length': ['2000'] } })), false);
  assert.equal(s.refuse(response({ responseHeaders: {} })), false, 'taille inconnue');
  for (const type of ['mainFrame', 'script', 'media', 'xhr']) assert.equal(s.refuse(response({ resourceType: type })), false, type);
});

test('le choix de l’app l’emporte sur le réglage général', () => {
  const s = createDataSaver();
  s.setPage(7, { appId: 'a', mode: 'on' });
  assert.equal(s.refuse(response()), true);
  s.setEnabled(true);
  s.setPage(7, { appId: 'a', mode: 'off' });
  assert.equal(s.refuse(response()), false);
  s.setPage(7, { appId: 'a', mode: 'nimporte' });
  assert.equal(s.refuse(response()), true, 'mode inconnu : réglage général');
});

test('les données sont comptées par app, sans le cache', () => {
  const s = createDataSaver();
  s.setEnabled(true);
  assert.equal(s.setPage(7, { appId: 'a' }), true);
  assert.equal(s.setPage(7, { appId: 'a' }), false, 'déjà connue');
  s.completed(response({ responseHeaders: { 'content-length': ['1000'] } }));
  s.completed(response({ responseHeaders: { 'content-length': ['500'] }, fromCache: true }));
  s.completed(response({ webContentsId: 99 }));
  s.refuse(response());
  assert.deepEqual(s.usage(), { a: { received: 1000, avoided: HEAVY_IMAGE_BYTES + 1, images: 1 } });
  s.forgetPage(7);
  assert.equal(s.usage().a.received, 1000, 'le compteur survit à la fermeture de la page');
});
