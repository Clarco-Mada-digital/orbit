import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  continueList,
  insertBlock,
  insertLink,
  outline,
  setHeading,
  suggestedName,
  toggleList,
  toggleTask,
  toggleWrap,
  writingStats,
} from '../src/lib/mdEdit.js';

// Applique une modification rendue par une commande, comme le fait l'éditeur.
const apply = (text, c) => text.slice(0, c.from) + c.insert + text.slice(c.to);

test('gras : entoure, puis libère au second appel', () => {
  const once = toggleWrap('un mot ici', 3, 6, '**');
  assert.equal(apply('un mot ici', once), 'un **mot** ici');
  const back = toggleWrap('un **mot** ici', once.selFrom, once.selTo, '**');
  assert.equal(apply('un **mot** ici', back), 'un mot ici');
});

test('gras sans sélection : prend le mot sous le curseur, ou pose les marques', () => {
  assert.equal(apply('bonjour monde', toggleWrap('bonjour monde', 2, 2, '**')), '**bonjour** monde');
  const empty = toggleWrap('a  b', 2, 2, '**', 'gras');
  assert.equal(apply('a  b', empty), 'a **gras** b');
  assert.equal(empty.selTo - empty.selFrom, 4);
});

test('titres : pose, change de niveau, retire', () => {
  assert.equal(apply('Titre', setHeading('Titre', 0, 0, 2)), '## Titre');
  assert.equal(apply('## Titre', setHeading('## Titre', 0, 0, 1)), '# Titre');
  assert.equal(apply('## Titre', setHeading('## Titre', 0, 0, 2)), 'Titre');
});

test('listes : numérotation, remplacement d’un type par un autre, bascule', () => {
  const text = 'a\nb\nc';
  assert.equal(apply(text, toggleList(text, 0, text.length, 'number')), '1. a\n2. b\n3. c');
  const bullets = '- a\n- b';
  assert.equal(apply(bullets, toggleList(bullets, 0, bullets.length, 'task')), '- [ ] a\n- [ ] b');
  assert.equal(apply(bullets, toggleList(bullets, 0, bullets.length, 'bullet')), 'a\nb');
});

test('tâche : cocher et décocher', () => {
  const t = '- [ ] pain';
  const done = apply(t, toggleTask(t, 5));
  assert.equal(done, '- [x] pain');
  assert.equal(apply(done, toggleTask(done, 5)), '- [ ] pain');
  assert.equal(toggleTask('pas une tâche', 2), null);
});

test('Entrée dans une liste : continue, renumérote, décoche, et sort sur un élément vide', () => {
  assert.equal(apply('- a', continueList('- a', 3)), '- a\n- ');
  assert.equal(apply('3. a', continueList('3. a', 4)), '3. a\n4. ');
  assert.equal(apply('- [x] a', continueList('- [x] a', 7)), '- [x] a\n- [ ] ');
  assert.equal(apply('- a\n- ', continueList('- a\n- ', 6)), '- a\n');
  assert.equal(continueList('texte', 5), null);
});

test('lien : la sélection devient le texte, une URL devient l’adresse', () => {
  assert.equal(apply('voir ici', insertLink('voir ici', 5, 8)), 'voir [ici](https://)');
  assert.equal(apply('https://a.fr', insertLink('https://a.fr', 0, 12)), '[texte](https://a.fr)');
});

test('bloc : isolé par des lignes vides pour être reconnu', () => {
  const c = insertBlock('paragraphe', 3, '---');
  assert.equal(apply('paragraphe', c), 'paragraphe\n\n---\n');
  assert.equal(apply('', insertBlock('', 0, '---')), '---\n');
});

test('plan : les titres, sauf ceux d’un bloc de code', () => {
  const doc = '# Un\ntexte\n```\n# pas un titre\n```\n## Deux';
  assert.deepEqual(outline(doc).map((h) => [h.level, h.title]), [[1, 'Un'], [2, 'Deux']]);
  assert.equal(doc.slice(outline(doc)[1].pos).startsWith('## Deux'), true);
});

test('statistiques et nom proposé', () => {
  const s = writingStats("L'été est là.\n\nDeuxième paragraphe");
  assert.equal(s.words, 5);
  assert.equal(s.paragraphs, 2);
  assert.equal(s.readingMinutes, 1);
  assert.equal(suggestedName('# Compte rendu : lundi\n\nx'), 'Compte rendu lundi.md');
  assert.equal(suggestedName('', 'text'), 'Sans titre.txt');
});
