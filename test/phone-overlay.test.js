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
