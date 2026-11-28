import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LIMITS,
  conditionsAt,
  decorUsesWeather,
  layersForMode,
  layersForScene,
  parseDecor,
  particleCount,
  resolveColor,
  weatherScene,
} from '../src/lib/ambient.js';
import { exportTheme, parseTheme } from '../src/lib/customTheme.js';

// src/lib/ambient.js décide de ce qu'un thème peut décrire comme animation.
// On vérifie qu'une erreur dit quoi corriger, que les bornes tiennent quoi
// qu'écrive le thème, et que rien qui ressemble à du code ne passe.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('parseDecor : absent → pas de décor, sans erreur', () => {
  assert.deepEqual(parseDecor(undefined), { decor: null, errors: [], warnings: [] });
});

test('parseDecor : une couche de particules minimale reçoit ses valeurs par défaut', () => {
  const { decor, errors } = parseDecor({ layers: [{ type: 'particles', shape: 'snowflake' }] });
  assert.deepEqual(errors, []);
  const [layer] = decor.layers;
  assert.equal(layer.shape, 'snowflake');
  assert.equal(layer.angle, 90);
  assert.deepEqual(layer.colors, ['#ffffff']);
});

test('parseDecor : chaque refus nomme la clé fautive', () => {
  const { decor, errors } = parseDecor({
    layers: [{ type: 'particles', shape: 'dragon', density: 999, colors: ['rouge'] }, { type: 'laser' }],
  });
  assert.equal(decor, null);
  assert.ok(errors.some((e) => e.startsWith('decor.layers[0].shape')));
  assert.ok(errors.some((e) => e.startsWith('decor.layers[0].density')));
  assert.ok(errors.some((e) => e.startsWith('decor.layers[0].colors')));
  assert.ok(errors.some((e) => e.startsWith('decor.layers[1].type')));
});

test('parseDecor : un tracé SVG est accepté, du balisage ou du script non', () => {
  assert.deepEqual(parseDecor({ layers: [{ type: 'particles', path: 'M0 0 L10 10 Z' }] }).errors, []);
  for (const path of ['<script>alert(1)</script>', 'M0 0; background:url(x)', 'javascript:alert(1)']) {
    assert.ok(parseDecor({ layers: [{ type: 'particles', path }] }).errors.length, path);
  }
});

test('parseDecor : images seulement encodées et matricielles, jamais une URL ni du SVG', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  assert.deepEqual(
    parseDecor({ images: { flake: png }, layers: [{ type: 'particles', image: 'flake' }] }).errors,
    [],
  );
  for (const src of ['https://exemple.org/x.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html,<b>']) {
    assert.ok(parseDecor({ images: { x: src }, layers: [] }).errors.length, src);
  }
  // Image citée mais non déclarée
  assert.ok(parseDecor({ layers: [{ type: 'particles', image: 'absente' }] }).errors.length);
});

test('parseDecor : trop de couches est refusé', () => {
  const layers = Array.from({ length: LIMITS.layers + 1 }, () => ({ type: 'glow' }));
  assert.ok(parseDecor({ layers }).errors.some((e) => e.includes(`${LIMITS.layers} couches`)));
});

test('parseDecor : les éclairs ne peuvent pas être plus rapprochés que le minimum', () => {
  assert.ok(parseDecor({ layers: [{ type: 'lightning', every: [1, 3] }] }).errors.length);
  assert.ok(parseDecor({ layers: [{ type: 'lightning', flash: 0.9 }] }).errors.length);
});

test('parseDecor : scènes météo inconnues refusées, scène par défaut conseillée', () => {
  assert.ok(parseDecor({ weather: { canicule: [] } }).errors.length);
  const { warnings, errors } = parseDecor({ weather: { rain: [{ type: 'fog' }] } });
  assert.deepEqual(errors, []);
  assert.equal(warnings.length, 1);
});

test('layersForScene : nuit, puis scène, puis défaut, puis ciel dégagé', () => {
  const night = [{ type: 'stars' }];
  const rain = [{ type: 'fog' }];
  const clear = [{ type: 'glow' }];
  const decor = { weather: { 'clear-night': night, rain, clear } };
  assert.equal(layersForScene(decor, 'rain', false), rain);
  assert.equal(layersForScene(decor, 'storm', true), clear);
  assert.equal(layersForScene(decor, 'storm', false), night);
  // Décor fixe : la scène n'y change rien.
  assert.equal(layersForScene({ layers: rain }, 'clear', true), rain);
});

test('layersForMode : une couche réservée au sombre disparaît en clair', () => {
  const layers = [{ type: 'glow', modes: ['dark'] }, { type: 'fog' }];
  assert.equal(layersForMode(layers, 'light').length, 1);
  assert.equal(layersForMode(layers, 'dark').length, 2);
});

test('weatherScene : codes WMO regroupés', () => {
  assert.equal(weatherScene(0), 'clear');
  assert.equal(weatherScene(2), 'partly');
  assert.equal(weatherScene(3), 'cloudy');
  assert.equal(weatherScene(45), 'fog');
  assert.equal(weatherScene(53), 'drizzle');
  assert.equal(weatherScene(81), 'rain');
  assert.equal(weatherScene(73), 'snow');
  assert.equal(weatherScene(95), 'storm');
  assert.equal(weatherScene(undefined), 'clear');
});

test('conditionsAt : prend l’heure en cours de la prévision, pas le relevé du matin', () => {
  // Relevé fait à 8 h (pluie), lu à 15 h 20 : il fait beau à 15 h.
  const data = {
    utcOffset: 3600,
    current: { weather_code: 61, is_day: 1 },
    hourly: {
      time: ['2026-11-28T14:00', '2026-11-28T15:00', '2026-11-28T16:00'],
      weather_code: [61, 0, 3],
      is_day: [1, 1, 0],
    },
  };
  const now = Date.parse('2026-11-28T14:20:00Z'); // 15 h 20 à UTC+1
  assert.deepEqual(conditionsAt(data, now), { scene: 'clear', isDay: true, source: 'hourly' });
});

test('conditionsAt : prévision dépassée ou absente → relevé courant, puis défaut', () => {
  const old = {
    utcOffset: 0,
    current: { weather_code: 95, is_day: 0 },
    hourly: { time: ['2026-11-20T10:00'], weather_code: [0], is_day: [1] },
  };
  assert.deepEqual(conditionsAt(old, Date.parse('2026-11-28T10:00:00Z')), {
    scene: 'storm',
    isDay: false,
    source: 'current',
  });
  assert.equal(conditionsAt(null).source, 'default');
  assert.equal(conditionsAt(null).scene, 'clear');
});

test('particleCount : borné par couche et par budget restant', () => {
  assert.equal(particleCount(4000, 3000, 30), LIMITS.particlesPerLayer);
  assert.equal(particleCount(1366, 768, 30, 12), 12);
  assert.ok(particleCount(10, 10, 0.05) >= 1);
});

test('resolveColor : hexadécimal avec opacité, et jetons du thème', () => {
  assert.equal(resolveColor('#ff000080', null), 'rgba(255, 0, 0, 0.502)');
  assert.equal(resolveColor('accent', { accent: '1 2 3' }, 0.5), 'rgba(1, 2, 3, 0.5)');
});

test('un thème animé survit à l’export puis au réimport', () => {
  const source = fs.readFileSync(path.join(ROOT, 'themes-dist', 'meteo.json'), 'utf8');
  const first = parseTheme(source);
  assert.ok(first.ok, first.errors.join('\n'));
  assert.ok(decorUsesWeather(first.theme.decor));
  const again = parseTheme(exportTheme(first.theme.id, [first.theme]));
  assert.ok(again.ok, again.errors.join('\n'));
  assert.deepEqual(again.theme.decor, first.theme.decor);
});

test('un décor refusé empêche l’import, avec le message du décor', () => {
  const res = parseTheme(
    JSON.stringify({
      orbitTheme: 1,
      id: 'essai',
      name: 'Essai',
      dark: JSON.parse(fs.readFileSync(path.join(ROOT, 'themes-dist', 'ocean.json'), 'utf8')).dark,
      decor: { layers: [{ type: 'particles', shape: 'dragon' }] },
    }),
  );
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.startsWith('decor.layers[0].shape')));
});
