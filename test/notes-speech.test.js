import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speakableText, speechChunks } from '../extension-apps/sticky-notes/speech.js';

test('Notes : le Markdown devient un texte à dire', () => {
  const md = '# Courses\n\n- [ ] **Pain** et _lait_\n- Voir [le site](https://exemple.test/x)\n\n```js\nconst x = 1;\nlet y = 2;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nVoir https://exemple.test aussi. <br>';
  const text = speakableText(md);
  assert.ok(text.startsWith('Courses'));
  assert.ok(text.includes('Pain et lait'));
  assert.ok(text.includes('Voir le site'));
  assert.ok(!/const x|let y|https?:|[#*`<>]|\[ \]/.test(text), text);
  assert.equal(speakableText('Avant\n```\nnon fermé\nencore'), 'Avant');
  assert.equal(speakableText(''), '');
  assert.equal(speakableText('Un texte simple.'), 'Un texte simple.');
});

test('Notes : une longue note est lue en morceaux, coupés proprement', () => {
  const long = Array.from({ length: 300 }, (_, i) => `Phrase numéro ${i} de la note.`).join(' ');
  const chunks = speechChunks(long, 1000);
  assert.ok(chunks.length > 5);
  for (const c of chunks) {
    assert.ok(c.length <= 1000);
    assert.ok(c.endsWith('.'), c.slice(-20));
  }
  assert.equal(chunks.join(' '), long);
  assert.deepEqual(speechChunks('court'), ['court']);
  assert.deepEqual(speechChunks('   '), []);
  assert.equal(speechChunks('x'.repeat(2500), 1000).length, 3);
});
