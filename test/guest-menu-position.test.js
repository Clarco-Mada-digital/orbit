import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guestMenuAnchor, fitGuestMenu } from '../src/lib/guestMenuPosition.js';

test('clic dans une vue décalée : le zoom de la page est déjà inclus', () => {
  const rect = { left: 72, top: 48 };
  for (const zoom of [0.75, 1, 1.5]) {
    assert.deepEqual(guestMenuAnchor({ x: 400, y: 200, zoom }, rect), { left: 472, top: 248 });
  }
  assert.deepEqual(guestMenuAnchor({ x: 400, y: 200, hostZoom: 1.25 }, rect), { left: 392, top: 208 });
});

test('le menu reste ancré au clic quand sa hauteur change près du bord', () => {
  const viewport = { innerWidth: 900, innerHeight: 600 };
  const anchor = { left: 810, top: 350 };
  const position = (height) => fitGuestMenu(anchor, 248, height, viewport, 8);
  assert.deepEqual(position(200), { left: 562, top: 350 });
  assert.deepEqual(position(400), { left: 562, top: 192 });
  assert.deepEqual(position(200), { left: 562, top: 350 });
});
