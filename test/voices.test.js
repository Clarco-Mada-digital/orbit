import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  parsePiperIndex, parseMmsMulti, parseRepo, searchModels, rankModels, mmsTokenize, parseTokens, splitForSpeech,
  parseVoiceRef, voiceRef, pickVoiceFor, langCode, modelIdOf, MMS_MULTI_REPO, withoutCopies,
} from '../src/lib/voiceCatalog.js';
import { frontendIdentityJson, phonemize, numberWords, normalizeText, NothingToPronounce } from '../src/lib/mgText.js';

// Voix découvertes sur Hugging Face : on teste sur des extraits réels des
// réponses de l'API (formes de juin–décembre 2026).
const SHA = '58a8b9408e89ae616f72cdef2df05ebce43aa58d';
const lfs = (sha256, size) => ({ blobId: 'a'.repeat(40), size, lfs: { sha256, size } });
const small = (size) => ({ blobId: 'b'.repeat(40), size });

test('catalogue Piper officiel : voix, locuteurs, extrait, empreintes', () => {
  const base = 'fr/fr_FR/siwis/medium/fr_FR-siwis-medium';
  const multi = 'af/af_ZA/google/medium/af_ZA-google-medium';
  const meta = {
    sha: SHA,
    siblings: [
      { rfilename: `${base}.onnx`, ...lfs('c'.repeat(64), 63_000_000) },
      { rfilename: `${base}.onnx.json`, ...small(4_000) },
      { rfilename: 'fr/fr_FR/siwis/medium/samples/speaker_0.mp3', ...small(30_000) },
      { rfilename: `${multi}.onnx`, ...lfs('d'.repeat(64), 76_768_179) },
      { rfilename: `${multi}.onnx.json`, ...small(5_000) },
      // Pas d'empreinte SHA-256 sur les poids : refusée.
      { rfilename: 'en/en_US/x/low/en_US-x-low.onnx', blobId: 'e'.repeat(40), size: 20_000_000 },
      { rfilename: 'en/en_US/x/low/en_US-x-low.onnx.json', ...small(1000) },
    ],
  };
  const index = {
    'fr_FR-siwis-medium': { name: 'siwis', quality: 'medium', num_speakers: 1, language: { code: 'fr_FR', name_native: 'Français', name_english: 'French', country_english: 'France' }, files: { [`${base}.onnx`]: {} } },
    'af_ZA-google-medium': { name: 'google', quality: 'medium', num_speakers: 2, speaker_id_map: { afr_7214: 0, afr_8148: 1 }, language: { code: 'af_ZA' }, files: { [`${multi}.onnx`]: {} } },
    'en_US-x-low': { name: 'x', quality: 'low', num_speakers: 1, language: { code: 'en_US' }, files: { 'en/en_US/x/low/en_US-x-low.onnx': {} } },
  };
  const list = parsePiperIndex(meta, index);
  assert.deepEqual(list.map((m) => m.id).sort(), ['af_ZA-google-medium', 'fr_FR-siwis-medium']);
  const fr = list.find((m) => m.id === 'fr_FR-siwis-medium');
  assert.equal(fr.lang, 'fr');
  assert.equal(fr.official, true);
  assert.equal(fr.nonCommercial, false);
  assert.equal(fr.sample, 'fr/fr_FR/siwis/medium/samples/speaker_0.mp3');
  assert.deepEqual(fr.files.map((f) => f.as), ['fr_FR-siwis-medium.onnx', 'fr_FR-siwis-medium.onnx.json']);
  assert.equal(fr.size, 63_004_000);
  assert.deepEqual(list.find((m) => m.id === 'af_ZA-google-medium').speakerNames, ['afr_7214', 'afr_8148']);
  assert.deepEqual(parsePiperIndex({ sha: 'nope', siblings: [] }, index), []);
});

test('MMS multilingue : une voix par langue, noms et pays, non commercial', () => {
  const meta = {
    sha: SHA,
    siblings: [
      { rfilename: 'mlg/model.onnx', ...lfs('1'.repeat(64), 114_010_884) },
      { rfilename: 'mlg/tokens.txt', ...small(273) },
      { rfilename: 'mlg/sample.wav', ...small(115_756) },
      { rfilename: 'azj-script_latin/model.onnx', ...lfs('2'.repeat(64), 114_000_000) },
      { rfilename: 'azj-script_latin/tokens.txt', ...small(300) },
      { rfilename: 'xyz/model.onnx', ...lfs('3'.repeat(64), 100) }, // sans tokens.txt
    ],
  };
  const names = [{ 'Iso Code': 'mlg', 'Language Name': 'Malagasy', Country: 'Madagascar' }, { 'Iso Code': 'azj', 'Language Name': 'Azerbaijani, North' }];
  const list = parseMmsMulti(meta, names);
  assert.equal(list.length, 2);
  const mg = list.find((m) => m.locale === 'mlg');
  assert.equal(mg.lang, 'mg');
  assert.equal(mg.langName, 'Malagasy');
  assert.equal(mg.country, 'Madagascar');
  assert.equal(mg.format, 'sherpa');
  assert.equal(mg.nonCommercial, true);
  assert.equal(mg.sample, 'mlg/sample.wav');
  assert.equal(mg.id, modelIdOf(MMS_MULTI_REPO, 'mlg/model.onnx'));
  assert.equal(list.find((m) => m.locale.startsWith('azj')).langName, 'Azerbaijani, North (script latin)');
});

test('dépôts communautaires : MMS Hugging Face, Piper, MG-Voca ; candidats de recherche', () => {
  const mms = parseRepo({
    id: 'elloza/mms-tts-mlg-onnx', sha: SHA, tags: ['onnx', 'vits'],
    siblings: [
      { rfilename: 'onnx/model.onnx', ...lfs('4'.repeat(64), 114_220_325) },
      { rfilename: 'onnx/model_quantized.onnx', ...lfs('5'.repeat(64), 38_318_071) },
      { rfilename: 'vocab.json', ...small(329) }, { rfilename: 'tokenizer_config.json', ...small(680) }, { rfilename: 'config.json', ...small(1724) },
    ],
  });
  assert.equal(mms.length, 1);
  assert.equal(mms[0].engine, 'mms');
  assert.equal(mms[0].format, 'hf');
  assert.equal(mms[0].lang, 'mg');
  assert.equal(mms[0].files[0].path, 'onnx/model.onnx', 'la version complète (plus rapide à lire) d’abord');
  assert.equal(mms[0].candidate, false);

  const mg = parseRepo({
    id: 'darioooooo0o/malagasy-tts-mgvoca', sha: SHA, tags: ['license:apache-2.0'],
    siblings: [{ rfilename: 'onnx/mgvoca.onnx', ...lfs('6'.repeat(64), 21_356_577) }, { rfilename: 'onnx/mgvoca.json', ...small(740) }, { rfilename: 'audio/01_F.wav', ...small(1) }],
  });
  assert.equal(mg[0].id, 'mgvoca');
  assert.equal(mg[0].speakers, 2);
  assert.equal(mg[0].nonCommercial, false);
  assert.equal(mg[0].sample, 'audio/01_F.wav');

  // Résultat de recherche : fichiers sans taille → candidat, vérifié au téléchargement.
  const cand = parseRepo({ id: 'someone/piper-voices-mg', sha: SHA, siblings: [{ rfilename: 'mg_MG-rova-medium.onnx' }, { rfilename: 'mg_MG-rova-medium.onnx.json' }, { rfilename: '../evil.onnx' }] });
  assert.equal(cand.length, 1);
  assert.equal(cand[0].engine, 'piper');
  assert.equal(cand[0].candidate, true);
  assert.equal(cand[0].lang, 'mg');
  // Dépôts privés, protégés, ou d'identifiant douteux : ignorés.
  assert.deepEqual(parseRepo({ id: 'a/b', sha: SHA, gated: 'auto', siblings: [{ rfilename: 'mg_MG-x-low.onnx' }, { rfilename: 'mg_MG-x-low.onnx.json' }] }), []);
  assert.deepEqual(parseRepo({ id: 'pas un dépôt', sha: SHA, siblings: [] }), []);
});

test('recherche : mots dans le nom, la langue, le pays ; filtres ; tri', () => {
  const items = [
    { id: 'a', engine: 'mms', lang: 'mg', name: 'MMS mlg', langName: 'Malagasy', country: 'Madagascar', nonCommercial: true },
    { id: 'b', engine: 'piper', lang: 'fr', name: 'tom', langName: 'French', country: 'France', official: true, quality: 'medium' },
    { id: 'c', engine: 'mgvoca', lang: 'mg', name: 'MG-Voca', langName: 'Malagasy', country: 'Madagascar', official: true },
  ];
  assert.deepEqual(searchModels(items, { query: 'madagascar' }).map((m) => m.id), ['a', 'c']);
  assert.deepEqual(searchModels(items, { query: 'malgache', names: { mg: 'malgache' } }).map((m) => m.id), ['a', 'c']);
  assert.deepEqual(searchModels(items, { query: 'Français', names: { fr: 'français' } }).map((m) => m.id), ['b']);
  assert.deepEqual(searchModels(items, { lang: 'mg', commercial: true }).map((m) => m.id), ['c']);
  assert.deepEqual(searchModels(items, { engine: 'piper' }).map((m) => m.id), ['b']);
  assert.deepEqual(rankModels(items, ['mg', 'fr']).map((m) => m.id), ['c', 'a', 'b']);
});

test('MMS : un blanc entre chaque caractère, et l’espace est un jeton', () => {
  const vocab = parseTokens('a 0\nA 0\n| 1\nn 2\nm 8\n  29\no 5\n');
  assert.equal(vocab.get(' '), 29, 'la ligne « ␠29 » ne doit pas être rognée');
  assert.equal(vocab.get('|'), 1);
  assert.deepEqual(mmsTokenize('No Ma', vocab), [0, 2, 0, 5, 0, 29, 0, 8, 0, 0, 0]);
  assert.deepEqual(mmsTokenize('Nom', vocab, { addBlank: false }), [2, 5, 8]);
  // Apostrophes typographiques ramenées à « ' ».
  assert.deepEqual(mmsTokenize('n’', new Map([['n', 2], ["'", 17]]), { addBlank: false }), [2, 17]);
});

test('découpage pour la voix : phrases, puis virgules et espaces', () => {
  assert.deepEqual(splitForSpeech('Bonjour. Ça va ? Oui !'), ['Bonjour.', 'Ça va ?', 'Oui !']);
  const long = splitForSpeech(`${'mot '.repeat(80)}fin.`, 100);
  assert.ok(long.length > 2 && long.every((c) => c.length <= 101));
});

test('référence de voix, langue, choix selon la langue du texte', () => {
  assert.deepEqual(parseVoiceRef('af_ZA-google-medium#3'), { model: 'af_ZA-google-medium', speaker: 3 });
  assert.deepEqual(parseVoiceRef('mgvoca'), { model: 'mgvoca', speaker: null });
  assert.equal(parseVoiceRef('../x'), null);
  assert.equal(voiceRef('mgvoca', 1), 'mgvoca#1');
  assert.equal(langCode('mlg-script_latin'), 'mg');
  assert.equal(langCode('fr_FR-tom-medium'), 'fr');
  assert.equal(langCode('abi'), 'abi');
  const installed = [{ ref: 'fr_FR-tom-medium', lang: 'fr' }, { ref: 'mgvoca', lang: 'mg' }];
  assert.equal(pickVoiceFor('mg', 'fr_FR-tom-medium', installed), 'mgvoca');
  assert.equal(pickVoiceFor('en-US', 'fr_FR-tom-medium', installed), 'fr_FR-tom-medium');
  assert.equal(pickVoiceFor('', 'mgvoca', installed), 'mgvoca');
});

// ── MG-Voca : même résultat que le mg_text.py d'origine ──────────────────────
test('MG-Voca : empreinte identique à celle attendue par le modèle', () => {
  const fp = crypto.createHash('sha256').update(frontendIdentityJson()).digest('hex');
  assert.equal(fp, 'a248f563f8b0002e2f955d34c86e0e3d5b223011d95475f86a5b79901b3c0a5a');
});

test('MG-Voca : nombres en malgache, unités d’abord', () => {
  assert.equal(numberWords(21), 'iraika amby roapolo');
  assert.equal(numberWords(11), "iraika ambin'ny folo");
  assert.equal(numberWords(1999), 'sivy amby sivifolo sy sivinjato sy arivo');
  assert.equal(numberWords(123456789), 'sivy amby valopolo sy fitonjato sy enina arivo sy dimy alina sy efatra hetsy sy telo amby roapolo amby zato tapitrisa');
});

test('MG-Voca : jetons et accents toniques identiques au Python', () => {
  const a = phonemize("Manao ahoana daholo! Ireto ny vaovao farany eto Madagasikara.");
  assert.deepEqual(a.ids, [1, 25, 38, 26, 38, 42, 3, 38, 21, 42, 38, 26, 38, 3, 18, 38, 21, 42, 24, 42, 8, 40, 29, 39, 31, 42, 3, 26, 41, 3, 32, 38, 42, 32, 38, 42, 3, 19, 38, 29, 38, 26, 41, 3, 39, 31, 42, 3, 25, 38, 18, 38, 20, 38, 30, 40, 23, 38, 29, 38, 6, 2]);
  assert.deepEqual(a.stress, [0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
  assert.equal(normalizeText("Ny 18/11/2026 tamin'ny 14:30, nandoa Ar 25 000 i Atoa Rakoto."), "Ny valo ambin'ny folo Novambra enina amby roapolo sy roa arivo tamin'ny efatra ambin'ny folo ora sy telopolo minitra, nandoa dimy arivo sy roa alina ariary i Andriamatoa Rakoto.");
  const b = phonemize("Ny 18/11/2026 tamin'ny 14:30, nandoa Ar 25 000 i Atoa Rakoto.");
  assert.deepEqual(b.ids, [1, 26, 41, 3, 32, 38, 24, 42, 3, 38, 25, 17, 40, 26, 26, 41, 3, 19, 42, 24, 42, 3, 26, 42, 32, 38, 25, 17, 29, 38, 3, 39, 26, 40, 26, 38, 3, 38, 25, 17, 41, 3, 29, 42, 38, 28, 42, 24, 42, 3, 30, 41, 3, 29, 42, 38, 3, 38, 29, 40, 32, 42, 3, 31, 38, 25, 40, 26, 26, 41, 3, 39, 19, 38, 31, 29, 38, 3, 38, 25, 17, 40, 26, 26, 41, 3, 19, 42, 24, 42, 3, 42, 29, 38, 3, 30, 41, 3, 31, 39, 24, 42, 28, 42, 24, 42, 3, 25, 40, 26, 40, 31, 29, 38, 5, 26, 38, 26, 18, 42, 38, 3, 18, 40, 25, 41, 3, 38, 29, 40, 32, 42, 3, 30, 41, 3, 29, 42, 38, 3, 38, 24, 40, 26, 38, 3, 38, 29, 40, 38, 29, 41, 3, 40, 3, 38, 26, 18, 29, 40, 38, 25, 38, 31, 42, 38, 3, 29, 38, 23, 42, 31, 42, 6, 2]);
  assert.deepEqual(b.stress, [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
  assert.throws(() => phonemize('… !'), NothingToPronounce);
});

test('catalogue : les copies communautaires d’une voix officielle sont écartées', () => {
  const list = withoutCopies([
    { id: 'fr_FR-mls-medium', engine: 'piper', official: true },
    { id: 'hf-1', key: 'fr_FR-mls-medium', engine: 'piper' },
    { id: 'hf-2', key: 'mg_MG-rova-medium', engine: 'piper' },
    { id: 'hf-3', engine: 'mms' },
  ]);
  assert.deepEqual(list.map((m) => m.id), ['fr_FR-mls-medium', 'hf-2', 'hf-3']);
});

test('changer de voix vite : système, voix téléchargées (locuteurs), ElevenLabs', async () => {
  const { voiceChoices, applyVoiceChoice } = await import('../src/lib/voiceCatalog.js');
  const voices = [
    { id: 'fr_FR-tom-medium', engine: 'piper', name: 'tom', lang: 'fr', speakers: 1 },
    { id: 'mgvoca', engine: 'mgvoca', name: 'MG-Voca', lang: 'mg', speakers: 2, speakerNames: ['Vehivavy (femme)', 'Lehilahy (homme)'] },
    { id: 'en_US-libritts-high', engine: 'piper', name: 'libritts', lang: 'en', speakers: 904 },
  ];
  const eleven = { configured: true, voices: [{ id: 'abc', name: 'Rachel' }] };
  const list = voiceChoices({ voices, eleven }, { engine: 'local', voiceId: 'en_US-libritts-high#12', elevenVoiceId: 'abc' });
  assert.deepEqual(list.map((c) => c.id), ['system', 'local:fr_FR-tom-medium', 'local:mgvoca#0', 'local:mgvoca#1', 'local:en_US-libritts-high#12', 'elevenlabs']);
  assert.deepEqual(list.filter((c) => c.active).map((c) => c.id), ['local:en_US-libritts-high#12']);
  assert.equal(list[3].speaker, 'Lehilahy (homme)');
  assert.equal(list.at(-1).name, 'Rachel');
  // Ancien réglage « piper » + identifiant : reconnu comme voix active.
  assert.equal(voiceChoices({ voices }, { engine: 'piper', voiceId: 'fr_FR-tom-medium' }).find((c) => c.active).id, 'local:fr_FR-tom-medium');
  assert.equal(voiceChoices({ voices }, {}).find((c) => c.active).id, 'system');
  // Sans voix ElevenLabs choisie : pas de ligne ElevenLabs.
  assert.equal(voiceChoices({ voices, eleven }, {}).some((c) => c.id === 'elevenlabs'), false);
  const cfg = { engine: 'system', voiceId: '', rate: 1.2, pages: true };
  assert.deepEqual(applyVoiceChoice(cfg, list[3]), { ...cfg, engine: 'local', voiceId: 'mgvoca#1' });
  assert.deepEqual(applyVoiceChoice({ ...cfg, engine: 'local', voiceId: 'mgvoca' }, list[0]), { ...cfg, engine: 'system', voiceId: 'mgvoca' });
});
