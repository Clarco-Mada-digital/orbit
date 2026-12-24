import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { optionalImport, missingDepsReason } from './helpers/optional-dep.js';

const yauzl = await optionalImport('yauzl');
const skip = !yauzl && missingDepsReason('yauzl');
const { extractZip } = skip ? {} : await import('../electron/unzip.js');

// Archive fabriquée à la main : c'est le seul moyen d'y
// mettre un chemin ou un lien qu'un outil normal refuserait d'écrire.
function zip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name, data = '', mode = 0o100644, deflate = false } of entries) {
    const raw = Buffer.from(data);
    const body = deflate ? deflateRawSync(raw) : raw;
    const file = Buffer.from(name);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(file.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE((3 << 8) | 20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(deflate ? 8 : 0, 10);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(body.length, 20);
    dir.writeUInt32LE(raw.length, 24);
    dir.writeUInt16LE(file.length, 28);
    dir.writeUInt32LE((mode << 16) >>> 0, 38);
    dir.writeUInt32LE(offset, 42);
    locals.push(local, file, body);
    central.push(dir, file);
    offset += 30 + file.length + body.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}

async function extract(t, entries, options) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-unzip-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.writeFileSync(path.join(base, 'a.zip'), zip(entries));
  const out = path.join(base, 'out');
  return { base, out, done: extractZip(path.join(base, 'a.zip'), out, options) };
}

test('extrait fichiers et sous-dossiers', { skip, timeout: 20_000 }, async (t) => {
  const { out, done } = await extract(t, [
    { name: 'manifest.json', data: '{}' },
    { name: 'icons/', mode: 0o040755 },
    { name: 'icons/a b.txt', data: 'été' },
    { name: '..nom-valide.txt', data: 'ok' },
    { name: 'gros.txt', data: 'abc'.repeat(100_000), deflate: true },
  ]);
  await done;
  assert.equal(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'), '{}');
  assert.equal(fs.readFileSync(path.join(out, 'icons/a b.txt'), 'utf8'), 'été');
  assert.equal(fs.readFileSync(path.join(out, 'gros.txt'), 'utf8'), 'abc'.repeat(100_000));
  assert.ok(fs.existsSync(path.join(out, '..nom-valide.txt')));
});

test('refuse un chemin qui sort du dossier', { skip, timeout: 20_000 }, async (t) => {
  const { base, done } = await extract(t, [{ name: '../evade.txt', data: 'x' }]);
  await assert.rejects(done);
  assert.equal(fs.existsSync(path.join(base, 'evade.txt')), false);
});

test('refuse un lien symbolique', { skip, timeout: 20_000 }, async (t) => {
  const { done } = await extract(t, [{ name: 'lien', data: '/etc/passwd', mode: 0o120777 }]);
  await assert.rejects(done, /lien symbolique/);
});

test('refuse une archive trop volumineuse ou trop fournie', { skip, timeout: 20_000 }, async (t) => {
  const big = await extract(t, [{ name: 'a', data: 'x'.repeat(50) }], { maxBytes: 10 });
  await assert.rejects(big.done, /volumineux/);
  const bomb = await extract(t, [{ name: 'b', data: 'x'.repeat(5_000_000), deflate: true }], { maxBytes: 100_000 });
  await assert.rejects(bomb.done, /volumineux/);
  const many = await extract(t, [{ name: 'a' }, { name: 'b' }], { maxEntries: 1 });
  await assert.rejects(many.done, /trop de fichiers/);
});
