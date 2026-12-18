import { test } from 'node:test';
import assert from 'node:assert/strict';
import { videoWidth } from '../electron/extensions/onda/videoSize.js';
import { hitsAllowed } from '../src/lib/extensionApps.js';

test('Onda conserve la taille demandée dans chaque lecteur et limite le rétrécissement', () => {
  assert.equal(videoWidth(528, 1200, 800), 528);
  assert.equal(videoWidth(320, 1200, 800, true), 320);
  assert.equal(videoWidth(100, 1200, 800, true), 240);
  assert.equal(videoWidth(100, 1200, 800), 200);
});

test('la vidéo et ses commandes restent dans la fenêtre et cliquables à tout zoom', () => {
  for (const [width, height] of [[1920, 1080], [1000, 600], [520, 360], [340, 200], [320, 600]]) {
    for (const zoom of [0.8, 1, 1.5, 2]) {
      const w = videoWidth(Infinity, width, height, true);
      const h = Math.ceil(w * 9 / 16) + 42;
      assert.ok(w <= width && h <= height);
      assert.ok(hitsAllowed([{ w: Math.round(w * zoom), h: Math.round(h * zoom) }], width * zoom, height * zoom));
    }
  }
});
