// Zoom par défaut des pages (src/lib/pageZoom.js) : une app sans zoom propre
// suit le réglage, une app zoomée à la main garde son choix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampZoom, defaultZoomOf, effectiveZoom, hasOwnZoom, steppedZoom } from '../src/lib/pageZoom.js';

test('defaultZoomOf : 100 % par défaut, valeurs bornées', () => {
  assert.equal(defaultZoomOf({}), 1);
  assert.equal(defaultZoomOf(undefined), 1);
  assert.equal(defaultZoomOf({ defaultZoom: 0.8 }), 0.8);
  assert.equal(defaultZoomOf({ defaultZoom: 'abc' }), 1);
  assert.equal(defaultZoomOf({ defaultZoom: 0.1 }), 0.5);
  assert.equal(defaultZoomOf({ defaultZoom: 9 }), 3);
});

test('effectiveZoom : sans zoom propre, l’app suit le zoom par défaut', () => {
  const settings = { defaultZoom: 0.8 };
  assert.equal(effectiveZoom({ zoom: null }, settings), 0.8);
  assert.equal(effectiveZoom({}, settings), 0.8);
  assert.equal(effectiveZoom({ zoom: 1.25 }, settings), 1.25);
  // Un 100 % choisi à la main reste 100 %.
  assert.equal(effectiveZoom({ zoom: 1 }, settings), 1);
  assert.equal(hasOwnZoom({ zoom: null }), false);
  assert.equal(hasOwnZoom({ zoom: 0.9 }), true);
});

test('steppedZoom : le pas part du zoom visible', () => {
  const settings = { defaultZoom: 0.8 };
  assert.equal(steppedZoom({ zoom: null }, settings, 0.1), 0.9);
  assert.equal(steppedZoom({ zoom: null }, settings, -0.1), 0.7);
  assert.equal(steppedZoom({ zoom: 2.95 }, settings, 0.1), 3);
  assert.equal(steppedZoom({ zoom: 0.5 }, settings, -0.1), 0.5);
});

test('clampZoom : arrondi au centième, invalide → repli', () => {
  assert.equal(clampZoom(0.8999999), 0.9);
  assert.equal(clampZoom(null, 0.75), 0.75);
  assert.equal(clampZoom(-1, 1), 1);
});
