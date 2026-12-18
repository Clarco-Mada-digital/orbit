import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overlayScale, phoneHits } from '../extension-apps/orbit-phone/overlayHits.js';
import { normalizeHits, hitsAllowed, pointInHits } from '../src/lib/extensionApps.js';

test('le dock reste cliquable au bord avec le protocole existant d’Orbit', () => {
  for (const zoom of [0.8, 1, 1.25, 1.5]) {
    const w = 1200 / zoom;
    const h = 900 / zoom;
    const scale = overlayScale({ innerWidth: w, innerHeight: h, outerWidth: 1200, outerHeight: 900 });
    const hits = normalizeHits(phoneHits([
      { left: w - 22, right: w, top: h - 44, bottom: h, width: 22, height: 44 },
    ], scale));
    assert.ok(hitsAllowed(hits, 1200, 900));
    assert.ok(pointInHits(hits, 1199, 899));
    assert.ok(!pointInHits(hits, 1150, 899));
  }
});

test('les bordures de fenêtre ne sont pas interprétées comme un zoom', () => {
  assert.equal(overlayScale({ innerWidth: 900, innerHeight: 600, outerWidth: 910, outerHeight: 670 }), 1);
  assert.equal(overlayScale({ innerWidth: 900, innerHeight: 600, outerWidth: 0, outerHeight: 0 }), 1);
});

test('fenêtre Linux avec ombres, zoom 80 % : le clic atteint la languette visible', () => {
  // Fenêtre 1722 × 869, contenu 1690 × 827, ombres 16/16/10/32.
  const sizes = { innerWidth: 2113, innerHeight: 1034, outerWidth: 1722, outerHeight: 869 };
  for (const devicePixelRatio of [0.8, 1, 1.2, 1.6]) {
    const scale = overlayScale({ ...sizes, devicePixelRatio });
    assert.ok(Math.abs(scale - 0.8) < 0.001);
    const hits = normalizeHits(phoneHits([
      { left: 2091, right: 2113, top: 274, bottom: 318, width: 22, height: 44 },
    ], scale));
    assert.ok(pointInHits(hits, 1681, 237));
    assert.ok(!pointInHits(hits, 1669, 237));
  }
});

test('le zoom et la densité de l’écran sont indépendants', () => {
  const frame = { outerWidth: 1722, outerHeight: 869 };
  assert.equal(overlayScale({ ...frame, innerWidth: 1690, innerHeight: 827, devicePixelRatio: 1.5 }), 1);
  assert.equal(overlayScale({ ...frame, innerWidth: 1352, innerHeight: 662, devicePixelRatio: 1.25 }), 1.25);
  assert.equal(overlayScale({ outerWidth: 0, innerWidth: 2113, devicePixelRatio: 0.8 }), 0.8);
  assert.equal(overlayScale({ outerWidth: 2113, innerWidth: 2113, devicePixelRatio: 0.8 }), 0.8);
});
