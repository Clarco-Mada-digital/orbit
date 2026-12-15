// Voix au format Piper 1.5 lues par le moteur autonome (2023.11) : réglages
// adaptés dans « <voix>.compat.json », partagé avec Ondaria.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compatibleConfig } from '../electron/piper-compat.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-piper-compat-'));

test('format 1.0 : le fichier d’origine sert tel quel', () => {
  const cfg = path.join(dir, 'a.onnx.json');
  fs.writeFileSync(cfg, JSON.stringify({ phoneme_id_map: { a: [1], b: [2] } }));
  assert.equal(compatibleConfig(cfg), cfg);
  assert.equal(fs.existsSync(path.join(dir, 'a.compat.json')), false);
});

test('format 1.5 : groupes de voyelles retirés, numéros des autres sons gardés', () => {
  const cfg = path.join(dir, 'b.onnx.json');
  fs.writeFileSync(cfg, JSON.stringify({ phoneme_id_map: { a: [1], aɪ: [9], ɛ: [3] }, vowel_clusters: { aɪ: 'x' } }));
  const out = compatibleConfig(cfg);
  assert.equal(out, path.join(dir, 'b.compat.json'));
  const json = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(json.phoneme_id_map, { a: [1], ɛ: [3] });
  assert.equal('vowel_clusters' in json, false);
  // déjà fabriqué et à jour : réutilisé
  assert.equal(compatibleConfig(cfg), out);
});

test('réglages illisibles : on rend le fichier d’origine', () => {
  const cfg = path.join(dir, 'c.onnx.json');
  fs.writeFileSync(cfg, '{pas du json');
  assert.equal(compatibleConfig(cfg), cfg);
});
