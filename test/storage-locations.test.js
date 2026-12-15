// Emplacements de stockage (electron/storage-locations.js) : dossiers
// TEMPORAIRES uniquement — la machine de développement n'est jamais touchée.
// L'enjeu : un dossier partagé (voix Piper d'un autre programme) s'utilise tel
// quel, un déplacement ne perd rien, et un doublon n'est jamais gardé deux fois.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  initStorage,
  storageDir,
  defaultDir,
  isCustom,
  setLocation,
  resetLocation,
  listLocations,
  folderSize,
  checkTarget,
  extensionLocationId,
  forgetLocation,
} from '../electron/storage-locations.js';

function sandbox() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-storage-'));
  const userData = path.join(base, 'userData');
  fs.mkdirSync(userData);
  initStorage(userData);
  return { base, userData };
}

const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

test('par défaut, chaque emplacement vit sous les données d’Orbit', () => {
  const { userData } = sandbox();
  assert.equal(storageDir('piper-voices'), path.join(userData, 'piper', 'voices'));
  assert.equal(storageDir('assistant'), path.join(userData, 'orbit-assistant'));
  assert.equal(storageDir(extensionLocationId('onda')), path.join(userData, 'extension-data', 'onda'));
  assert.equal(isCustom('piper-voices'), false);
});

test('« tel quel » : on pointe sur le dossier d’un autre programme sans rien déplacer', async () => {
  const { base, userData } = sandbox();
  write(path.join(userData, 'piper', 'voices', 'a.onnx'), 'AAAA');
  const shared = path.join(base, 'Ondaria', 'voix');
  write(path.join(shared, 'b.onnx'), 'BBBB');
  const res = await setLocation('piper-voices', shared, { move: false });
  assert.equal(res.success, true);
  assert.equal(res.moved, 0);
  assert.equal(storageDir('piper-voices'), shared);
  // Les anciens fichiers restent où ils étaient.
  assert.ok(fs.existsSync(path.join(userData, 'piper', 'voices', 'a.onnx')));
});

test('« déplacer » : les fichiers vont au nouveau dossier, les doublons ne sont pas recopiés', async () => {
  const { base, userData } = sandbox();
  const old = path.join(userData, 'piper', 'voices');
  write(path.join(old, 'siwis.onnx'), 'SAME-CONTENT');
  write(path.join(old, 'tom.onnx'), 'TOM');
  write(path.join(old, 'conflit.onnx'), 'VERSION-A');
  const shared = path.join(base, 'voix');
  write(path.join(shared, 'siwis.onnx'), 'SAME-CONTENT'); // même nom, même taille
  write(path.join(shared, 'conflit.onnx'), 'VERSION-BBB'); // même nom, autre taille

  const res = await setLocation('piper-voices', shared, { move: true });
  assert.equal(res.success, true);
  assert.equal(res.moved, 1); // tom
  assert.equal(res.deduplicated, 1); // siwis
  assert.equal(res.savedBytes, 'SAME-CONTENT'.length);
  assert.deepEqual(res.conflicts, ['conflit.onnx']);
  // Rien n'est écrasé : la version d'arrivée est intacte, celle de départ reste.
  assert.equal(fs.readFileSync(path.join(shared, 'conflit.onnx'), 'utf8'), 'VERSION-BBB');
  assert.equal(fs.readFileSync(path.join(old, 'conflit.onnx'), 'utf8'), 'VERSION-A');
  assert.equal(fs.readFileSync(path.join(shared, 'tom.onnx'), 'utf8'), 'TOM');
  assert.ok(!fs.existsSync(path.join(old, 'siwis.onnx')));
  assert.equal(storageDir('piper-voices'), shared);
});

test('le choix est retenu d’un lancement à l’autre, et « par défaut » ramène les fichiers', async () => {
  const { base, userData } = sandbox();
  const shared = path.join(base, 'modeles');
  write(path.join(userData, 'orbit-assistant', 'm', 'model.onnx'), 'MODEL');
  await setLocation('assistant', shared, { move: true });
  initStorage(userData); // « redémarrage »
  assert.equal(storageDir('assistant'), shared);
  assert.ok(fs.existsSync(path.join(shared, 'm', 'model.onnx')));

  const back = await resetLocation('assistant');
  assert.equal(back.success, true);
  assert.equal(isCustom('assistant'), false);
  assert.ok(fs.existsSync(path.join(defaultDir('assistant'), 'm', 'model.onnx')));
});

test('dossiers refusés : racine, imbriqué, identique, emplacement non déplaçable', async () => {
  const { userData } = sandbox();
  assert.equal(checkTarget('piper-voices', path.parse(userData).root).error, 'root');
  assert.equal(checkTarget('piper-voices', path.join(userData, 'piper', 'voices', 'sous')).error, 'nested');
  assert.equal(checkTarget('piper-voices', path.join(userData, 'piper')).error, 'nested');
  assert.equal(checkTarget('piper-voices', defaultDir('piper-voices')).error, 'same');
  assert.equal(checkTarget('piper-voices', 'relatif/voix').error, 'not-absolute');
  assert.equal((await setLocation('sessions', path.join(userData, '..', 'ailleurs'))).error, 'not-movable');
  assert.equal((await setLocation('inconnu', '/tmp/x')).error, 'unknown-location');
});

test('extension désinstallée : son emplacement choisi est oublié', async () => {
  const { base } = sandbox();
  const id = extensionLocationId('onda');
  await setLocation(id, path.join(base, 'onda-ailleurs'), { move: false });
  assert.equal(isCustom(id), true);
  forgetLocation(id);
  assert.equal(isCustom(id), false);
});

test('listLocations et folderSize', async () => {
  const { userData } = sandbox();
  write(path.join(userData, 'piper', 'voices', 'v.onnx'), '12345');
  write(path.join(userData, 'piper', 'voices', 'v.onnx.json'), '{}');
  const list = listLocations({ extensionIds: ['onda', '../pirate'] });
  const voices = list.find((l) => l.id === 'piper-voices');
  assert.equal(voices.exists, true);
  assert.equal(voices.movable, true);
  assert.ok(list.some((l) => l.id === 'extension:onda'));
  assert.ok(!list.some((l) => l.id.includes('pirate')));
  const size = await folderSize(storageDir('piper-voices'));
  assert.deepEqual(size, { bytes: 7, files: 2, partial: false });
});

test('un lien symbolique vers le même dossier est refusé (sinon chaque fichier passerait pour son doublon)', async () => {
  const { base, userData } = sandbox();
  const shared = path.join(base, 'voix-partagees');
  write(path.join(shared, 'v.onnx'), '12345');
  const res = await setLocation('piper-voices', shared, { move: false });
  assert.equal(res.success, true);
  // l'ancien emplacement devient un lien vers le dossier partagé
  fs.mkdirSync(path.join(userData, 'piper'), { recursive: true });
  fs.symlinkSync(shared, path.join(userData, 'piper', 'voices'));
  assert.equal(checkTarget('piper-voices', defaultDir('piper-voices')).error, 'same');
  assert.equal((await resetLocation('piper-voices')).error, 'same');
  assert.equal(fs.readFileSync(path.join(shared, 'v.onnx'), 'utf8'), '12345');
});
