import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkExtension, createExtension, createExtensionWatcher, KINDS, slugOf } from '../electron/extension-kit.js';

const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-kit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const edit = (dir, change) => {
  const file = path.join(dir, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  change(m);
  fs.writeFileSync(file, JSON.stringify(m));
};

test('chaque modèle est accepté tel quel, sans avertissement', (t) => {
  const parent = tmp(t);
  for (const kind of KINDS) {
    const res = checkExtension(createExtension(parent, { name: `Été d’${kind} "A"`, kind }));
    assert.deepEqual([res.errors, res.warnings], [[], []], kind);
  }
});

test('un nom inutilisable ou un dossier existant est refusé', (t) => {
  const parent = tmp(t);
  assert.equal(slugOf('  Été & Co !'), 'ete-co');
  for (const name of ['', '../..', '123', 'a']) assert.throws(() => createExtension(parent, { name }), /nom/);
  const dir = createExtension(parent, { name: 'Une' });
  fs.writeFileSync(path.join(dir, 'content.js'), 'mon code');
  assert.throws(() => createExtension(parent, { name: 'Une' }), /existe déjà/);
  assert.equal(fs.readFileSync(path.join(dir, 'content.js'), 'utf8'), 'mon code');
});

test('les erreurs courantes sont nommées', (t) => {
  const parent = tmp(t);
  const errorsOf = (dir) => checkExtension(dir).errors.join('\n');
  assert.match(errorsOf(parent), /manifest\.json est absent/);

  const page = createExtension(parent, { name: 'page' });
  fs.writeFileSync(path.join(page, 'content.js'), 'const a = ;');
  assert.match(errorsOf(page), /content\.js:1/);
  fs.rmSync(path.join(page, 'content.js'));
  assert.match(errorsOf(page), /« content\.js » n’existe pas/);
  edit(page, (m) => {
    m.content_scripts[0].js = ['../dehors.js'];
    m.version = 'v1';
  });
  assert.match(errorsOf(page), /sort du dossier/);
  assert.match(errorsOf(page), /« version »/);
  fs.writeFileSync(path.join(page, 'manifest.json'), '{ "name": ');
  assert.match(errorsOf(page), /illisible/);

  const app = createExtension(parent, { name: 'app', kind: 'app' });
  fs.writeFileSync(path.join(app, 'app.html'), '<script>alert(1)</script><script src="https://cdn.test/x.js"></script>');
  assert.match(errorsOf(app), /script écrit dans la page/);
  assert.match(errorsOf(app), /script distant/);
  edit(app, (m) => {
    m.orbit.permissions = ['tout'];
    m.orbit.app.id = 'Pas Bon';
  });
  assert.match(errorsOf(app), /« tout » n’existe pas/);
  assert.match(errorsOf(app), /« orbit\.app » est refusé/);
});

test('une modification est signalée une fois, y compris dans un nouveau dossier', async (t) => {
  const dir = createExtension(tmp(t), { name: 'suivie' });
  let seen = 0;
  let wake = () => {};
  const watcher = createExtensionWatcher(
    (id) => {
      assert.equal(id, 'x');
      seen += 1;
      wake();
    },
    { delay: 60 },
  );
  t.after(() => watcher.set([]));
  const next = () => new Promise((resolve) => { wake = resolve; });
  const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
  watcher.set([{ id: 'x', path: dir }]);
  await pause(200); // macOS signale parfois la création qui précède
  seen = 0;

  let changed = next();
  for (let i = 0; i < 5; i += 1) fs.writeFileSync(path.join(dir, 'content.js'), `// ${i}`);
  await changed;
  await pause(200);
  assert.equal(seen, 1);

  changed = next();
  fs.mkdirSync(path.join(dir, 'lib'));
  await changed;
  changed = next();
  fs.writeFileSync(path.join(dir, 'lib', 'a.js'), '1');
  await changed;

  await pause(200);
  watcher.set([]);
  seen = 0;
  fs.writeFileSync(path.join(dir, 'content.js'), '// fin');
  await pause(200);
  assert.equal(seen, 0, 'plus suivie');
});
