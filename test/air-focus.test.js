import { test } from 'node:test';
import assert from 'node:assert/strict';

// `lib.js` est le script chargé dans la page avant `content.js` : il s'expose
// sur `globalThis`, sans `export`. On le charge tel quel pour vérifier le code
// réellement livré dans l'extension.
await import('../electron/extensions/air-focus/lib.js');
const LIB = globalThis.AirFocus;

test('lib.js : s’expose sur globalThis avec les données attendues', () => {
  assert.ok(LIB, 'AirFocus doit être défini');
  assert.equal(typeof LIB.normalizeConfig, 'function');
  assert.equal(LIB.CATEGORY_ORDER.length, 4);
  assert.equal(LIB.BOOSTS.length, 21);
  assert.equal(LIB.AMBIENCES.length, 8);
  assert.equal(LIB.MUSIC_TRACKS.length, 4);
});

test('BOOSTS : ids uniques, familles et fréquences cohérentes', () => {
  const ids = new Set();
  for (const boost of LIB.BOOSTS) {
    assert.ok(!ids.has(boost.id), `id en double : ${boost.id}`);
    ids.add(boost.id);
    const band = LIB.BANDS[boost.band];
    assert.ok(band, `famille inconnue pour ${boost.id}`);
    assert.ok(
      boost.hz >= band.range[0] && boost.hz <= band.range[1],
      `${boost.id} : ${boost.hz} Hz hors de ${band.wave} (${band.range.join('–')})`,
    );
    assert.ok(boost.name && boost.desc, `${boost.id} : nom et description requis`);
    assert.ok(LIB.AMBIENCES.some((item) => item.id === boost.ambient), `${boost.id} : ambiance inconnue`);
    assert.ok(LIB.MUSIC_TRACKS.some((item) => item.id === boost.music), `${boost.id} : musique inconnue`);
  }
});

test('BOOSTS : les presets d’Opera Air gardent leurs fréquences', () => {
  const expected = {
    'dream-recall': 4,
    'deep-relaxation': 5,
    creativity: 6,
    'winter-night': 6,
    'emotional-navigation': 7,
    'focused-calm': 8,
    'energized-focus': 12,
    'cognitive-enhancement-38': 38,
    'optimal-brain': 40,
  };
  for (const [id, hz] of Object.entries(expected)) {
    assert.equal(LIB.boostById(id).hz, hz, `${id} doit rester à ${hz} Hz`);
  }
});

test('normalizeConfig : borne tout, répare les valeurs absurdes', () => {
  const config = LIB.normalizeConfig({
    reminderEnabled: 'oui',
    reminderMinutes: 12,
    voice: 'non',
    masterVolume: 4,
    levels: { binaural: -2, ambient: 'beaucoup', music: 3 },
    lastBoost: 'inexistant',
    lastAmbient: 'lave',
    lastMusic: 'rock',
    customHz: 900,
  });
  assert.equal(config.reminderEnabled, true);
  assert.equal(config.reminderMinutes, 60);
  assert.equal(config.voice, true);
  assert.equal(config.masterVolume, 1);
  assert.equal(config.levels.binaural, 0);
  assert.equal(config.levels.ambient, 0);
  assert.equal(config.levels.music, 1);
  assert.equal(config.lastBoost, LIB.DEFAULTS.lastBoost);
  assert.equal(config.lastAmbient, LIB.DEFAULTS.lastAmbient);
  assert.equal(config.lastMusic, LIB.DEFAULTS.lastMusic);
  assert.equal(config.customHz, 40);
  assert.deepEqual(LIB.normalizeConfig(null), LIB.normalizeConfig({}));
});

test('normalizeConfig : les valeurs par défaut ne tombent pas à zéro', () => {
  const config = LIB.normalizeConfig(null);
  assert.equal(config.masterVolume, LIB.DEFAULTS.masterVolume);
  assert.equal(config.levels.binaural, LIB.DEFAULTS.levels.binaural);
  assert.equal(config.levels.ambient, LIB.DEFAULTS.levels.ambient);
  assert.equal(config.levels.music, LIB.DEFAULTS.levels.music);
  assert.ok(config.masterVolume > 0, 'le son ne doit pas être muet par défaut');
  assert.equal(config.customHz, LIB.DEFAULTS.customHz);
});

test('breathAt : phases, progressions et cycles', () => {
  const coherence = LIB.BREATH_PATTERNS.coherence;
  assert.equal(LIB.breathAt(0, coherence).phase, 'in');
  assert.equal(LIB.breathAt(4999, coherence).phase, 'in');
  assert.equal(LIB.breathAt(5000, coherence).phase, 'out');
  assert.equal(LIB.breathAt(9999, coherence).phase, 'out');
  const nextCycle = LIB.breathAt(10000, coherence);
  assert.equal(nextCycle.phase, 'in');
  assert.equal(nextCycle.cycle, 2);
  assert.equal(LIB.breathAt(-40, coherence).phase, 'in');

  const box = LIB.BREATH_PATTERNS.box;
  assert.equal(LIB.breathAt(1000, box).phase, 'in');
  assert.equal(LIB.breathAt(4500, box).phase, 'hold');
  assert.equal(LIB.breathAt(8500, box).phase, 'out');
  assert.equal(LIB.breathAt(12500, box).phase, 'rest');
  assert.equal(LIB.breathAt(16900, box).cycle, 2);
});

test('programmes : durées positives et étapes complètes', () => {
  for (const program of LIB.PROGRAMS) {
    assert.ok(program.name && program.desc, `${program.id} : présentation manquante`);
    assert.ok(program.steps.length > 0, `${program.id} : aucune étape`);
    for (const step of program.steps) {
      assert.ok(step.label && step.text, `${program.id} : étape incomplète`);
      assert.ok(step.seconds > 0, `${program.id} : durée d’étape invalide`);
    }
  }
  assert.equal(LIB.programSeconds(LIB.PROGRAMS.find((item) => item.id === 'neck')), 220);
  assert.ok(LIB.formatMinutes(LIB.programSeconds(LIB.PROGRAMS[0])).includes('min'));
});

test('jauge : trois barres qui se vident', () => {
  assert.equal(LIB.batteryLevel(0, 60), 3);
  assert.equal(LIB.batteryLevel(19 * 60, 60), 3);
  assert.equal(LIB.batteryLevel(20 * 60, 60), 2);
  assert.equal(LIB.batteryLevel(40 * 60, 60), 1);
  assert.equal(LIB.batteryLevel(59 * 60, 60), 1);
  assert.equal(LIB.batteryLevel(60 * 60, 60), 0);
  assert.equal(LIB.batteryLevel(999 * 60, 60), 0);
  assert.equal(LIB.batteryLevel(5, 0), 3, 'intervalle absurde → 1 min au moins');
  assert.equal(LIB.shouldRemind(3599, 60), false);
  assert.equal(LIB.shouldRemind(3600, 60), true);
});

test('dates et statistiques : jour, série, semaine', () => {
  assert.match(LIB.dayKey(new Date(2026, 10, 29, 12)), /^2026-11-29$/);
  assert.equal(LIB.shiftDayKey('2026-03-01', -1), '2026-02-28');
  assert.equal(LIB.shiftDayKey('2026-12-31', 1), '2027-01-01');

  const today = '2026-11-29';
  const stats = LIB.emptyStats();
  LIB.recordFocus(stats, 120, today);
  LIB.recordFocus(stats, 60, LIB.shiftDayKey(today, -1));
  LIB.recordFocus(stats, 30, today);
  LIB.recordBoost(stats, today);
  LIB.recordBreak(stats, today);

  const summary = LIB.statsSummary(stats, today);
  assert.equal(summary.todaySeconds, 150);
  assert.equal(summary.weekSeconds, 210);
  assert.equal(summary.totalSeconds, 210);
  assert.equal(summary.boosts, 1);
  assert.equal(summary.breaks, 1);
  assert.equal(summary.streak, 2, 'aujourd’hui et hier');
  assert.equal(summary.last7.length, 7);
  assert.equal(summary.last7[6].key, today);
  assert.equal(summary.last7[6].seconds, 150);
});

test('statistiques : entrées invalides neutralisées, mutations ignorées', () => {
  const stats = LIB.normalizeStats({
    focusSeconds: -8,
    boosts: '3',
    breaks: 2.7,
    days: { '2026-11-29': { focusSeconds: 60 }, pasUneDate: { focusSeconds: 5 } },
  });
  assert.equal(stats.focusSeconds, 0);
  assert.equal(stats.boosts, 3);
  assert.equal(stats.breaks, 2);
  assert.deepEqual(Object.keys(stats.days), ['2026-11-29']);
  const empty = LIB.normalizeStats(null);
  assert.deepEqual(empty, LIB.emptyStats());
  LIB.recordFocus(empty, 0, '2026-11-29');
  assert.equal(empty.focusSeconds, 0);
});

test('favoris : ajout, retrait, nettoyage des entrées invalides', () => {
  const start = LIB.normalizeFavorites(['focused-calm', 'focused-calm', 'inconnu', 42, 'deep-work']);
  assert.deepEqual(start, ['focused-calm', 'deep-work']);
  const added = LIB.toggleFavorite(['focused-calm'], 'alpha-flow');
  assert.deepEqual(added, ['focused-calm', 'alpha-flow']);
  const removed = LIB.toggleFavorite(added, 'focused-calm');
  assert.deepEqual(removed, ['alpha-flow']);
  assert.deepEqual(LIB.toggleFavorite([], 'nope'), []);
  assert.deepEqual(LIB.normalizeFavorites(null), []);
  assert.notEqual(added, start, 'toggleFavorite renvoie une nouvelle liste');
});

test('récents : le dernier Boost passe en tête, sans doublon', () => {
  let recent = [];
  for (const id of ['focused-calm', 'deep-work', 'focused-calm']) recent = LIB.pushRecent(recent, id);
  assert.deepEqual(recent, ['focused-calm', 'deep-work']);
  for (let i = 0; i < 10; i += 1) recent = LIB.pushRecent(recent, LIB.BOOSTS[i].id);
  assert.equal(recent.length, LIB.MAX_RECENT);
  assert.equal(recent[0], LIB.BOOSTS[9].id);
  assert.equal(new Set(recent).size, recent.length);
});

test('normalizeConfig : favoris et récents conservés et assainis', () => {
  const config = LIB.normalizeConfig({
    favorites: ['insight', 'insight', 'flash', 'optimal-brain'],
    recent: ['deep-work', null, 'deep-work'],
  });
  assert.deepEqual(config.favorites, ['insight', 'optimal-brain']);
  assert.deepEqual(config.recent, ['deep-work']);
  const fresh = LIB.normalizeConfig(null);
  assert.deepEqual(fresh.favorites, []);
  assert.deepEqual(fresh.recent, []);
});

test('formatage lisible', () => {
  assert.equal(LIB.formatClock(0), '0:00');
  assert.equal(LIB.formatClock(65), '1:05');
  assert.equal(LIB.formatClock(3600), '60:00');
  assert.equal(LIB.formatClock(-3), '0:00');
  assert.equal(LIB.formatMinutes(30), 'moins d’1 min');
  assert.equal(LIB.formatMinutes(120), '2 min');
  assert.equal(LIB.formatMinutes(3600), '1 h');
  assert.equal(LIB.formatMinutes(5400), '1 h 30');
});

test('battements : mode casque par défaut, enceintes accepté, le reste ignoré', () => {
  assert.equal(LIB.normalizeConfig(null).beatMode, 'binaural');
  assert.equal(LIB.normalizeConfig({ beatMode: 'speakers' }).beatMode, 'speakers');
  assert.equal(LIB.normalizeConfig({ beatMode: 'laser' }).beatMode, 'binaural');
  // Porteuse accordée sur la tonique, octave 3 : La → 220 Hz, Do → ~130,8 Hz.
  assert.equal(Math.round(LIB.carrierHz(9)), 220);
  assert.equal(Math.round(LIB.carrierHz(0)), 131);
});

test('composition : segments reproductibles, différents, dans la tonalité', () => {
  for (const track of ['lofi', 'piano', 'ambient']) {
    const a = LIB.composeSegment(track, { key: 2, energy: 2, rng: LIB.makeRng(7) });
    const b = LIB.composeSegment(track, { key: 2, energy: 2, rng: LIB.makeRng(7) });
    const c = LIB.composeSegment(track, { key: 2, energy: 2, rng: LIB.makeRng(8) });
    assert.deepEqual(a, b, `${track} : même graine, même segment`);
    assert.notDeepEqual(a.events, c.events, `${track} : autre graine, autre segment`);
    assert.ok(a.seconds > 15 && a.seconds < 45, `${track} : ${a.seconds} s`);
    for (const ev of a.events) {
      assert.ok(ev.at >= 0 && ev.at < a.seconds && ev.dur > 0, `${track} : ${JSON.stringify(ev)}`);
      assert.ok(ev.vel > 0 && ev.vel <= 1);
      if (ev.midi !== undefined) assert.ok(ev.midi >= 24 && ev.midi <= 96, `${track} : midi ${ev.midi}`);
    }
  }
});

test('composition : pas de batterie en thêta, batterie en bêta', () => {
  const drums = (energy) => LIB.composeSegment('lofi', { key: 0, energy, rng: LIB.makeRng(3) })
    .events.filter((ev) => ['kick', 'snare', 'hat'].includes(ev.inst)).length;
  assert.equal(LIB.bandEnergy('theta'), 0);
  assert.equal(drums(0), 0);
  assert.ok(drums(LIB.bandEnergy('beta')) > 0);
});

test('accords : conduite des voix sans seconde mineure', () => {
  const v = LIB.voiceChord(2, 'm9', 55, 77, null);
  assert.equal(v.length, 5);
  for (let i = 1; i < v.length; i++) assert.notEqual(v[i] - v[i - 1], 1);
  const next = LIB.voiceChord(7, 'dom9', 55, 77, v);
  const center = (arr) => arr.reduce((s, n) => s + n, 0) / arr.length;
  assert.ok(Math.abs(center(next) - center(v)) <= 4, 'les voix restent proches');
});

test('mini-lecteur : position déplacée gardée, bornée, ou absente', () => {
  assert.equal(LIB.normalizeConfig({}).miniPos, null);
  assert.deepEqual(LIB.normalizeConfig({ miniPos: { right: 120.4, bottom: 300 } }).miniPos, { right: 120, bottom: 300 });
  assert.deepEqual(LIB.normalizeConfig({ miniPos: { right: -5, bottom: 99999 } }).miniPos, { right: 0, bottom: 10000 });
  assert.equal(LIB.normalizeConfig({ miniPos: { right: 'x', bottom: 3 } }).miniPos, null);
});

test('surface Air Focus : le mixage agit sur le lecteur en cours (même objet de réglages)', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../electron/extensions/air-focus/orbit-host.js', import.meta.url), 'utf8');
  // Le lecteur garde une référence à `cfg` : la remplacer rendait le mixage sans effet.
  assert.doesNotMatch(src, /(?<!const )\bcfg\s*=\s*sanitize\(/);
  assert.match(src, /const cfg = sanitize\(null\)/);
});

test('voix des pauses guidées : français par défaut, voix d’Orbit ou voix précise', () => {
  assert.equal(LIB.normalizeConfig({}).voicePick, 'lang:fr');
  assert.equal(LIB.normalizeConfig({ voicePick: 'orbit' }).voicePick, 'orbit');
  assert.equal(LIB.normalizeConfig({ voicePick: 'voice:../x' }).voicePick, 'lang:fr');
  assert.equal(LIB.normalizeConfig({ voicePick: '<img>' }).voicePick, 'lang:fr');
  assert.deepEqual(LIB.voiceParams('orbit'), {});
  assert.deepEqual(LIB.voiceParams('lang:mg'), { lang: 'mg' });
  // Voix précise : sa langue en secours (si elle a été désinstallée).
  assert.deepEqual(LIB.voiceParams('voice:mms-mlg', [{ id: 'mms-mlg', lang: 'mg' }]), { voice: 'mms-mlg', lang: 'mg' });
  assert.deepEqual(LIB.voiceParams('voice:inconnue', []), { voice: 'inconnue', lang: 'fr' });
  const picks = LIB.voicePicks([{ id: 'en_US-amy-low', name: 'amy', lang: 'en' }, { id: 'bad id', lang: 'fr' }, null]);
  assert.deepEqual(picks.map((p) => p.value), ['orbit', 'lang:fr', 'lang:en', 'voice:en_US-amy-low']);
});

test('voix des pauses guidées : locuteur d’une voix à plusieurs', () => {
  assert.equal(LIB.normalizeConfig({ voicePick: 'voice:fr_FR-upmc-medium#1' }).voicePick, 'voice:fr_FR-upmc-medium#1');
  assert.deepEqual(LIB.voiceParams('voice:fr_FR-upmc-medium#1', [{ id: 'fr_FR-upmc-medium', lang: 'fr' }]), { voice: 'fr_FR-upmc-medium#1', lang: 'fr' });
  assert.deepEqual(LIB.speakerOptions({ speakers: 2, speakerNames: ['jessica', 'pierre'] }).map((o) => o.label), ['Jessica', 'Pierre']);
  assert.deepEqual(LIB.speakerOptions({ speakers: 2 }).map((o) => o.label), ['Locuteur 1', 'Locuteur 2']);
  assert.deepEqual(LIB.speakerOptions({ speakers: 1 }), []);
  assert.deepEqual(LIB.speakerOptions(null), []);
});
