import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessTextLang } from '../electron/voice-pick.js';

test('langue d’un texte : français, anglais, malgache… ou « on ne sait pas »', () => {
  assert.equal(guessTextLang('Bonjour, il est sept heures et voici la météo dans votre ville.'), 'fr');
  assert.equal(guessTextLang('Hello, this is the weather for your city and it will rain.'), 'en');
  assert.equal(guessTextLang('Manao ahoana ianareo, androany dia hisy orana ary tsy dia mafana.'), 'mg');
  assert.equal(guessTextLang('Salama tompoko, efa tonga ny fotoana hanombohana ny fandaharana.'), 'mg');
  assert.equal(guessTextLang('Hola, el tiempo para hoy es muy bueno y está soleado.'), 'es');
  // Trop court, ou rien de reconnu : '' (la voix d'Orbit lit).
  assert.equal(guessTextLang('Ok'), '');
  assert.equal(guessTextLang('Antananarivo Toamasina Fianarantsoa'), '');
  assert.equal(guessTextLang(''), '');
  // Choix limité à certaines langues.
  assert.equal(guessTextLang('Hola, el tiempo para hoy es muy bueno y está soleado.', ['fr', 'en']), '');
  assert.equal(guessTextLang('Le chat est dans la maison et il dort.', ['fr-FR', 'mg']), 'fr');
});
