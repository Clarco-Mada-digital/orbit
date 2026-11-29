import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createNotesLibrary, fold, safeName } from '../electron/notes-library.js';

// Bibliothèque de notes : de vrais fichiers sous une racine, et un pont IPC
// qui ne doit JAMAIS pouvoir lire ou écrire ailleurs.

const fresh = () => createNotesLibrary(fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-notes-')));

test('créer, lire, lister : le titre vient du premier titre markdown', () => {
  const lib = fresh();
  const made = lib.create({ title: 'Courses' });
  assert.equal(made.ok, true);
  assert.equal(made.id, 'Courses.md');
  lib.write(made.id, '# Liste du samedi\n\n- pain\n- lait');
  const { notes } = lib.list();
  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, 'Liste du samedi');
  assert.match(notes[0].excerpt, /pain/);
  assert.equal(lib.read(made.id).text.includes('lait'), true);
});

test('deux notes du même nom ne s’écrasent pas', () => {
  const lib = fresh();
  assert.equal(lib.create({ title: 'Idée' }).id, 'Idée.md');
  assert.equal(lib.create({ title: 'Idée' }).id, 'Idée 2.md');
});

test('dossiers, déplacement et épinglage suivent le renommage', () => {
  const lib = fresh();
  lib.createFolder('Travail');
  const { id } = lib.create({ title: 'Réunion', folder: 'Travail' });
  assert.equal(id, 'Travail/Réunion.md');
  lib.setPinned(id, true);
  const moved = lib.rename(id, { name: 'Réunion lundi', folder: '' });
  assert.equal(moved.id, 'Réunion lundi.md');
  const { notes, folders } = lib.list();
  assert.deepEqual(folders, ['Travail']);
  assert.equal(notes[0].pinned, true);
});

test('corbeille : supprimer, retrouver, restaurer au même endroit', () => {
  const lib = fresh();
  lib.createFolder('Perso');
  const { id } = lib.create({ title: 'Secret', folder: 'Perso' });
  assert.equal(lib.remove(id).ok, true);
  assert.equal(lib.list().notes.length, 0);
  const [item] = lib.listTrash();
  assert.equal(item.original, 'Perso/Secret.md');
  assert.equal(lib.restore(item.trashId).id, 'Perso/Secret.md');
  assert.equal(lib.listTrash().length, 0);
});

test('un dossier plein ne se supprime pas', () => {
  const lib = fresh();
  lib.createFolder('A');
  lib.create({ title: 'x', folder: 'A' });
  assert.equal(lib.removeFolder('A').ok, false);
});

test('aucun chemin ne sort de la bibliothèque, aucun autre type de fichier', () => {
  const lib = fresh();
  for (const id of ['../evil.md', '../../etc/passwd', '/etc/passwd', 'a/../../b.md', 'script.js', '.corbeille/x.md', '.orbit-notes.json']) {
    assert.equal(lib.write(id, 'x').ok, false, id);
    assert.equal(lib.read(id).ok, false, id);
  }
  assert.equal(lib.restore('../../x').ok, false);
  assert.equal(lib.purge('../x').ok, false);
  assert.equal(lib.create({ folder: '../dehors' }).ok, false);
});

test('recherche insensible à la casse et aux accents, avec extrait', () => {
  const lib = fresh();
  const { id } = lib.create({ title: 'Compte rendu' });
  lib.write(id, '# Compte rendu\n\nLa réunion de lundi est déplacée à mardi.');
  const [hit] = lib.search('REUNION');
  assert.equal(hit.id, id);
  assert.match(hit.snippet, /réunion de lundi/);
  assert.deepEqual(lib.search('   '), []);
});

test('safeName : noms valables sur tous les systèmes', () => {
  assert.equal(safeName('a/b:c*?'), 'a b c');
  assert.equal(safeName('...caché'), 'caché');
  assert.equal(safeName('CON'), 'CON (note)');
  assert.equal(fold('Éléphant'), 'elephant');
});

test('une note vide se supprime, une note écrite jamais', () => {
  const lib = fresh();
  const empty = lib.create({ title: 'Sans titre', text: '# ' });
  assert.equal(lib.discardIfEmpty(empty.id).ok, true);
  assert.equal(lib.list().notes.length, 0);
  const full = lib.create({ title: 'Sans titre' });
  lib.write(full.id, '# Titre\n\ndu texte');
  assert.equal(lib.discardIfEmpty(full.id).ok, false);
  assert.equal(lib.list().notes.length, 1);
});
