import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const pkg = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'));

// electron-builder complète par « **/* » une liste `files` faite seulement
// d'exclusions : au niveau d'une plateforme, elle embarquait tout le dépôt,
// profil de développement (cookies, sessions) compris.
test('aucune plateforme ne redéfinit `files`', () => {
  for (const platform of ['linux', 'win', 'mac']) assert.equal(pkg.build[platform].files, undefined, platform);
  assert.ok(pkg.build.files.some((f) => !f.startsWith('!')));
});

// `${platform}` est la machine qui compile, pas la cible (voir before-pack.cjs).
test('les binaires ONNX gardés sont ceux du système visé', () => {
  assert.equal(pkg.build.beforePack, './scripts/before-pack.cjs');
  assert.ok(pkg.build.files.some((f) => f.includes('${env.ORBIT_TARGET}')));
  assert.ok(!pkg.build.files.some((f) => f.includes('${platform}')));
});

// Un paquet importé par electron/ mais rangé en devDependencies marche en
// développement et plante une fois l'app installée.
test('les paquets importés par le processus principal sont livrés', () => {
  const files = fs.readdirSync(new URL('electron/', root), { recursive: true })
    .map(String)
    .filter((f) => /\.(js|cjs)$/.test(f) && !f.startsWith('extensions'));
  for (const file of files) {
    const source = fs.readFileSync(new URL(`electron/${file}`, root), 'utf8');
    for (const [, name] of source.matchAll(/(?:\bfrom |\bimport\(|\brequire\(|^import )['"]((?:@[\w-]+\/)?[\w.-]+)/gm)) {
      if (pkg.devDependencies[name] && name !== 'electron') assert.fail(`${file} importe ${name}, absent du paquet`);
    }
  }
});
