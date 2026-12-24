import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LANGUAGETOOL_SHA256, PIPER_SHA256, assertChecksum } from '../electron/engine-checksums.js';

const read = (file) => fs.readFileSync(new URL(`../electron/${file}`, import.meta.url), 'utf8');

test('chaque archive proposée a son empreinte', () => {
  const names = read('piper.js').match(/piper_[a-z]+_(?:\$\{arch\}|\w+)\.(?:tar\.gz|zip)/g)
    .flatMap((n) => (n.includes('${arch}') ? ['aarch64', 'x86_64'].map((a) => n.replace('${arch}', a)) : [n]));
  assert.ok(names.length >= 5);
  for (const name of names) assert.match(PIPER_SHA256[name] || '', /^[0-9a-f]{64}$/, name);
  const version = /LANGUAGETOOL_VERSION = '([^']+)'/.exec(read('grammar.js'))[1];
  assert.match(LANGUAGETOOL_SHA256[version] || '', /^[0-9a-f]{64}$/);
});

test('une empreinte inconnue ou différente est refusée', () => {
  assert.doesNotThrow(() => assertChecksum('a', 'x', 'x'));
  assert.throws(() => assertChecksum('a', 'x', 'y'), /incorrecte/);
  assert.throws(() => assertChecksum('a', undefined, 'y'), /Aucune empreinte/);
});
