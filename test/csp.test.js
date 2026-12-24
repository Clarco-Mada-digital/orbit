import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CSP } from '../scripts/csp.js';

const directive = (name) => CSP.split('; ').find((d) => d.startsWith(`${name} `)).split(' ').slice(1);

test('aucun script en ligne ni distant dans l’interface', () => {
  const sources = directive('script-src');
  for (const bad of ["'unsafe-inline'", "'unsafe-eval'", '*', 'https:', 'http:', 'data:']) {
    assert.ok(!sources.includes(bad), bad);
  }
});

test('les services appelés par l’interface sont autorisés', () => {
  const allowed = directive('connect-src');
  for (const file of ['weather.js', 'convert.js']) {
    const source = fs.readFileSync(new URL(`../src/lib/${file}`, import.meta.url), 'utf8');
    for (const origin of source.match(/https:\/\/[a-z0-9.-]+/g)) assert.ok(allowed.includes(origin), origin);
  }
});

test('les pages d’entrée ne demandent rien à un tiers', () => {
  for (const page of ['index.html', 'panel.html']) {
    assert.doesNotMatch(fs.readFileSync(new URL(`../${page}`, import.meta.url), 'utf8'), /https?:\/\//);
  }
});
