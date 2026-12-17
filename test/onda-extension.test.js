import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeShow, normalizeSettings, occurrencesOf, upcoming, timesOn, chainablePairs, parseFeed, dateInText, numberInText,
  applyFilters, pickItems, emptyMemory, watchDue, parseOpml, buildOpml, retentionVictims, classifyUrl, isLocalAddress,
  scheduleSummary, matinaleShow, normalizeGain, skipTarget, addDays, ymd,
} from '../electron/extensions/onda/lib.js';

// Onda vit dans son ZIP (electron/extensions/onda) ; sa logique pure se teste
// ici comme le reste d'Orbit.

const show = (over = {}) =>
  normalizeShow({ name: 'Journal', source: { kind: 'links', urls: ['https://www.youtube.com/@chaine'] }, schedule: { days: [1, 2, 3, 4, 5], times: ['08:00'] }, ...over }, () => 'sx');

test('émission : liens multiples, sources invalides écartées, plafond', () => {
  const s = show({ source: { kind: 'links', urls: ['https://a.com/x', 'javascript:alert(1)', 'https://a.com/x', 'https://b.com/y'] } });
  assert.deepEqual(s.source.urls, ['https://a.com/x', 'https://b.com/y']);
  const many = show({ source: { kind: 'links', urls: Array.from({ length: 30 }, (_, i) => `https://a.com/${i}`) } });
  assert.equal(many.source.urls.length, 12);
  // Un podcast n'a qu'une adresse.
  assert.equal(show({ source: { kind: 'rss', urls: ['https://a.com/f.xml', 'https://b.com/g.xml'] } }).source.urls.length, 1);
  // Un dossier sans dossier choisi n'est pas une émission.
  assert.equal(show({ source: { kind: 'folder' } }), null);
  assert.equal(show({ name: '' }), null);
});

test('émission : la forme d’Onda 1 (intégrée à Orbit) est reprise', () => {
  const s = normalizeShow({ name: 'Vieux', source: { type: 'rss', url: 'https://a.com/feed.xml' }, pick: 'today', days: [1], at: '7:30', autoplay: true });
  assert.equal(s.source.kind, 'rss');
  assert.equal(s.source.mode, 'date');
  assert.deepEqual(s.schedule.times, ['07:30']);
  assert.equal(s.start, 'auto');
});

test('horaire : plusieurs heures, heures selon le jour, dates précises, validité', () => {
  const mon = new Date(2026, 11, 7); // lundi
  const sat = new Date(2026, 11, 12);
  const multi = show({ schedule: { days: [1], times: ['18:00', '08:00'] } });
  assert.deepEqual(timesOn(multi, mon), ['08:00', '18:00']);
  const perDay = show({ schedule: { dayTimes: { 1: ['07:00'], 6: ['10:30', '09:00'] } } });
  assert.deepEqual(timesOn(perDay, mon), ['07:00']);
  assert.deepEqual(timesOn(perDay, sat), ['09:00', '10:30']);
  const dated = show({ schedule: { days: [], dates: ['2026-12-12'], times: ['20:00'] } });
  assert.deepEqual(timesOn(dated, sat), ['20:00']);
  assert.deepEqual(timesOn(dated, mon), []);
  const bounded = show({ schedule: { days: [1, 2, 3, 4, 5, 6, 0], times: ['08:00'], from: '2026-12-08', until: '2026-12-10' } });
  const occs = occurrencesOf(bounded, new Date(2026, 11, 6).getTime(), new Date(2026, 11, 14).getTime());
  assert.deepEqual(occs.map((o) => ymd(new Date(o.at))), ['2026-12-08', '2026-12-09', '2026-12-10']);
  assert.match(scheduleSummary(perDay), /Lun 7:00/);
});

test('passages : ordre, clés stables, enchaînements proches', () => {
  const a = show({ id: 'a', duration: 30, schedule: { days: [1], times: ['08:00'] } });
  const b = show({ id: 'b', schedule: { days: [1], times: ['08:40'] } });
  const from = new Date(2026, 11, 7).getTime();
  const occs = upcoming([b, a], from, from + 86400000);
  assert.deepEqual(occs.map((o) => o.showId), ['a', 'b']);
  assert.equal(occs[0].key, 'a@2026-12-07T08:00');
  assert.equal(chainablePairs(occs, 20).length, 1);
  assert.equal(chainablePairs(occs, 5).length, 0);
});

test('dates et numéros dans les titres', () => {
  assert.equal(dateInText('Journal du 04/12/2026'), '2026-12-04');
  assert.equal(dateInText('journal_2026-12-04.mp3'), '2026-12-04');
  assert.equal(dateInText('flash 04122026'), '2026-12-04');
  assert.equal(dateInText('Le 1er décembre 2026'), '2026-12-01');
  assert.equal(dateInText('December 4, 2026 edition'), '2026-12-04');
  assert.equal(dateInText('Édition du 4 déc. 2026'), '2026-12-04');
  assert.equal(dateInText('sans date'), null);
  assert.equal(numberInText('Épisode 12 : la suite'), 12);
  assert.equal(numberInText('Ep. 3'), 3);
  assert.equal(numberInText('S02E05'), 2005);
  assert.equal(numberInText('#42 — invité'), 42);
  assert.equal(numberInText('Le journal'), 0);
});

const items = [
  { key: 'k1', title: 'Le journal du 2026-12-03', published: Date.UTC(2026, 11, 3, 8) },
  { key: 'k2', title: 'Le journal du 2026-12-04', published: Date.UTC(2026, 11, 4, 8) },
  { key: 'k3', title: 'Bande-annonce', published: Date.UTC(2026, 11, 4, 9) },
];
const src = (over = {}) => show({ source: { kind: 'links', urls: ['https://a.com'], ...over } }).source;

test('choix : par date, avec décalage (rediffusion)', () => {
  assert.equal(pickItems(items, src({ mode: 'date' }), emptyMemory(), '2026-12-04').picks[0].key, 'k2');
  assert.equal(pickItems(items, src({ mode: 'date', dateOffset: -1 }), emptyMemory(), '2026-12-04').picks[0].key, 'k1');
  // Pas encore publié, premier essai : on attend (pas de repli).
  const early = pickItems(items, src({ mode: 'date', missing: 'newest' }), emptyMemory(), '2026-12-05', { final: false });
  assert.equal(early.picks.length, 0);
  // À l'heure : la solution de repli s'applique.
  const late = pickItems(items, src({ mode: 'date', missing: 'newest' }), emptyMemory(), '2026-12-05', { final: true });
  assert.equal(late.picks[0].key, 'k3');
  assert.equal(late.reason, 'fallback');
});

test('choix : le nouveau, puis rien de nouveau', () => {
  const s = src({ mode: 'new' });
  const a = pickItems(items, s, emptyMemory(), '2026-12-04');
  assert.equal(a.picks[0].key, 'k3');
  const b = pickItems(items, s, a.memory, '2026-12-05');
  assert.equal(b.picks[0].key, 'k2');
  const c = pickItems(items, s, pickItems(items, s, b.memory, 'x').memory, 'y');
  assert.equal(c.picks.length, 0);
});

test('choix : dans l’ordre (numéros), avec ou sans boucle, plusieurs à la fois', () => {
  const eps = [{ key: 'e3', title: 'Épisode 3' }, { key: 'e1', title: 'Épisode 1' }, { key: 'e2', title: 'Épisode 2' }];
  const s = src({ mode: 'sequence', count: 2 });
  const a = pickItems(eps, s, emptyMemory(), 'd1');
  assert.deepEqual(a.picks.map((p) => p.key), ['e1', 'e2']);
  const b = pickItems(eps, s, a.memory, 'd2');
  assert.deepEqual(b.picks.map((p) => p.key), ['e3', 'e1']);
  const noLoop = src({ mode: 'sequence', loop: false });
  const end = pickItems(eps, noLoop, { played: [], cursor: 3, last: null }, 'd3');
  assert.equal(end.picks.length, 0);
});

test('choix : au hasard sans répétition, puis on recommence', () => {
  const eps = [{ key: 'a', title: 'A' }, { key: 'b', title: 'B' }, { key: 'c', title: 'C' }];
  const s = src({ mode: 'random' });
  let mem = emptyMemory();
  const seen = new Set();
  for (let i = 0; i < 3; i += 1) {
    const r = pickItems(eps, s, mem, `d${i}`, { rand: () => 0.5 });
    seen.add(r.picks[0].key);
    mem = r.memory;
  }
  assert.equal(seen.size, 3);
  const again = pickItems(eps, s, mem, 'd4', { rand: () => 0 });
  assert.equal(again.picks.length, 1);
  assert.notEqual(again.picks[0].key, mem.last.keys[0]);
});

test('choix : rythme « le même toute la journée » et « N passages »', () => {
  const s = src({ mode: 'new', advance: 'daily' });
  const a = pickItems(items, s, emptyMemory(), '2026-12-04');
  const b = pickItems(items, s, a.memory, '2026-12-04');
  assert.equal(b.picks[0].key, a.picks[0].key);
  assert.equal(b.reason, 'kept');
  const c = pickItems(items, s, b.memory, '2026-12-05');
  assert.notEqual(c.picks[0].key, a.picks[0].key);

  const every = src({ mode: 'new', advance: 'every', advanceEvery: 2 });
  const x = pickItems(items, every, emptyMemory(), 'd1');
  const y = pickItems(items, every, x.memory, 'd2');
  const z = pickItems(items, every, y.memory, 'd3');
  assert.equal(y.picks[0].key, x.picks[0].key);
  assert.notEqual(z.picks[0].key, x.picks[0].key);
});

test('choix : toujours le même, plus ancien, alphabétique, lien de secours', () => {
  assert.equal(pickItems(items, src({ mode: 'fixed', fixedKey: 'k1' }), emptyMemory(), 'd').picks[0].key, 'k1');
  assert.equal(pickItems(items, src({ mode: 'oldest' }), emptyMemory(), 'd').picks[0].key, 'k1');
  assert.equal(pickItems(items, src({ mode: 'alpha' }), emptyMemory(), 'd').picks[0].key, 'k3');
  const fb = pickItems([], src({ mode: 'new', missing: 'fallback', fallbackUrl: 'https://a.com/secours.mp3' }), emptyMemory(), 'd');
  assert.equal(fb.picks[0].url, 'https://a.com/secours.mp3');
  assert.equal(fb.picks[0].via, 'direct');
});

test('filtres : mots, exclusions, âge, durée', () => {
  const now = Date.UTC(2026, 11, 4, 12);
  assert.deepEqual(applyFilters(items, { exclude: 'bande-annonce' }, now).map((i) => i.key), ['k1', 'k2']);
  assert.deepEqual(applyFilters(items, { include: 'JOURNAL' }, now).map((i) => i.key), ['k1', 'k2']);
  assert.deepEqual(applyFilters(items, { maxAgeDays: 1 }, now).map((i) => i.key), ['k2', 'k3']);
  assert.deepEqual(applyFilters([{ key: 'a', title: 'x', duration: 60 }, { key: 'b', title: 'y', duration: 1800 }], { minMinutes: 10 }).map((i) => i.key), ['b']);
});

test('surveillance : rythme, jours, plage horaire, une par jour', () => {
  const w = { enabled: true, everyMinutes: 60, days: [], from: '', until: '', onePerDay: false };
  const now = new Date(2026, 11, 7, 10, 0).getTime();
  assert.equal(watchDue(w, 0, now), true);
  assert.equal(watchDue(w, now - 30 * 60000, now), false);
  assert.equal(watchDue(w, now - 61 * 60000, now), true);
  assert.equal(watchDue({ ...w, days: [2] }, 0, now), false);
  assert.equal(watchDue({ ...w, from: '11:00' }, 0, now), false);
  assert.equal(watchDue({ ...w, onePerDay: true }, 0, now, 180, true), false);
  assert.equal(watchDue({ ...w, enabled: false }, 0, now), false);
});

test('flux RSS, OPML, adresses', () => {
  const feed = parseFeed(`<rss><channel><title>Mon podcast</title>
    <item><title>Ep 1</title><guid>g1</guid><pubDate>Mon, 01 Dec 2026 08:00:00 GMT</pubDate><enclosure url="https://a.com/1.mp3"/><itunes:duration>12:30</itunes:duration></item>
    <item><title>Ep 2</title><guid>g2</guid><pubDate>Tue, 02 Dec 2026 08:00:00 GMT</pubDate><enclosure url="https://a.com/2.mp3"/></item>
  </channel></rss>`);
  assert.equal(feed.title, 'Mon podcast');
  assert.deepEqual(feed.items.map((i) => i.key), ['g2', 'g1']);
  assert.equal(feed.items[1].duration, 750);
  const shows = [show({ name: 'P', source: { kind: 'rss', urls: ['https://a.com/f.xml'] } })];
  assert.deepEqual(parseOpml(buildOpml(shows)), [{ title: 'P', url: 'https://a.com/f.xml' }]);
  assert.equal(classifyUrl('https://www.youtube.com/@x'), 'media');
  assert.equal(classifyUrl('https://a.com/live.m3u8'), 'stream');
  assert.equal(classifyUrl('https://a.com/feed.xml'), 'rss');
  assert.equal(classifyUrl('https://a.com/x.mp3'), 'file');
  assert.equal(isLocalAddress('http://192.168.1.10/a.mp3'), true);
  assert.equal(isLocalAddress('https://example.com'), false);
});

test('conservation : écoutés, épinglés, plafond de place', () => {
  const now = Date.now();
  const eps = [
    { id: 'a', status: 'ready', listenedAt: now - 2 * 3600000, addedAt: now - 86400000, size: 10 },
    { id: 'b', status: 'ready', listenedAt: now - 2 * 3600000, pinned: true, size: 10 },
    { id: 'c', status: 'ready', addedAt: now, size: 3 * 1048576 * 1000 },
  ];
  const settings = normalizeSettings({ retention: 'listened', maxDiskMb: 1000 });
  const victims = retentionVictims(eps, settings, now, []);
  assert.ok(victims.includes('a'));
  assert.ok(!victims.includes('b'));
  assert.ok(victims.includes('c'));
  assert.ok(!retentionVictims(eps, settings, now, ['c']).includes('c'));
});

test('réglages, matinale, lecture', () => {
  const s = normalizeSettings({ checkAt: '', matinale: { enabled: true, days: [1], at: '6:45' } });
  assert.equal(s.checkAt, '');
  assert.equal(normalizeSettings({}).checkAt, '20:00');
  assert.equal(matinaleShow(s).schedule.times[0], '06:45');
  assert.equal(normalizeGain(-10) < 1, true);
  assert.equal(skipTarget([[10, 20]], 12), 19.75);
  assert.equal(addDays('2026-12-01', -1), '2026-11-30');
});

test('le manifeste d’Onda déclare une app valide pour Orbit', async () => {
  const fs = await import('node:fs');
  const { parseAppManifest } = await import('../src/lib/extensionApps.js');
  const manifest = JSON.parse(fs.readFileSync(new URL('../electron/extensions/onda/manifest.json', import.meta.url), 'utf8'));
  const app = parseAppManifest(manifest);
  assert.equal(app.id, 'onda');
  assert.equal(app.page, 'app.html');
  assert.ok(app.background);
  assert.ok(app.commands.some((c) => c.id === 'later' && c.context.includes('link')));
  assert.ok(app.commands.some((c) => c.id === 'matinale' && c.automation));
  assert.equal(app.tools[0].name, 'onda');
  // Pas de nativeApp : le code est dans le ZIP, plus dans Orbit.
  assert.equal(manifest.orbit.nativeApp, undefined);
});

test('catégories : musique et jingles sans horaire, émissions toujours programmées', async () => {
  const { CATEGORIES } = await import('../electron/extensions/onda/lib.js');
  assert.deepEqual(CATEGORIES, ['show', 'music', 'jingle', 'other']);
  const music = normalizeShow({ name: 'Lofi', category: 'music', source: { kind: 'links', urls: ['https://www.youtube.com/playlist?list=x'] } });
  assert.equal(music.category, 'music');
  assert.equal(music.scheduled, false);
  assert.deepEqual(occurrencesOf(music, Date.now(), Date.now() + 7 * 86400000), []);
  assert.match(scheduleSummary(music), /Entre deux émissions/);
  // Une émission sans jours n'est pas valide ; une musique programmée non plus.
  assert.equal(normalizeShow({ name: 'X', category: 'show', source: { kind: 'links', urls: ['https://a.com'] }, schedule: { days: [] } }), null);
  assert.equal(normalizeShow({ name: 'X', category: 'music', scheduled: true, source: { kind: 'links', urls: ['https://a.com'] }, schedule: { days: [] } }), null);
  const timed = normalizeShow({ name: 'Midi musique', category: 'music', scheduled: true, source: { kind: 'links', urls: ['https://a.com'] }, schedule: { days: [1], times: ['12:00'] } });
  assert.equal(timesOn(timed, new Date(2026, 11, 7)).length, 1);
  // Une ancienne émission (sans catégorie) reste une émission.
  assert.equal(show().category, 'show');
  // Onda 2.0 : « Mon dossier de musique » → « Mes sources Musique ».
  assert.equal(normalizeSettings({ filler: 'folder' }).filler, 'music');
});

test('par date : priorité titre / publication, une date mal lue n’écarte rien', async () => {
  const { dateScore } = await import('../electron/extensions/onda/lib.js');
  const today = '2026-12-05';
  const pub = Date.UTC(2026, 11, 5, 9);
  const items = [
    { key: 'a', title: 'Journal (score 3/4)', published: pub }, // titre mal lu, publié aujourd'hui
    { key: 'b', title: 'Journal du 05/12', published: Date.UTC(2026, 11, 4, 20) }, // titre du jour, publié la veille
    { key: 'c', title: 'Sans date', published: 0 },
  ];
  // Titre d'abord : b (titre) passe avant a (publication), mais a n'est pas écarté.
  assert.deepEqual(pickItems(items, src({ mode: 'date', count: 2 }), emptyMemory(), today).picks.map((p) => p.key), ['b', 'a']);
  // Publication d'abord : a passe en premier.
  assert.equal(pickItems(items, src({ mode: 'date', dateFrom: 'published-first' }), emptyMemory(), today).picks[0].key, 'a');
  // Seulement le titre / seulement la publication.
  assert.deepEqual(pickItems(items, src({ mode: 'date', dateFrom: 'title', count: 3 }), emptyMemory(), today).picks.map((p) => p.key), ['b']);
  assert.deepEqual(pickItems(items, src({ mode: 'date', dateFrom: 'published', count: 3 }), emptyMemory(), today).picks.map((p) => p.key), ['a']);
  assert.equal(dateScore(items[2], today), 0);
  assert.equal(show({ source: { kind: 'links', urls: ['https://a.com'], dateFrom: 'nimporte' } }).source.dateFrom, 'title-first');
});

test('dates sans année dans les titres', () => {
  const y = new Date().getFullYear();
  assert.equal(dateInText('Le journal du 5 déc. à 7h'), `${y}-12-05`);
  assert.equal(dateInText('Flash 05/12 matin'), `${y}-12-05`);
  assert.equal(dateInText('Version 2.5 du logiciel'), null);
  assert.equal(dateInText('Il est 12:30'), null);
});

test('YouTube : flux RSS d’une chaîne ou d’une playlist, dates par vidéo', async () => {
  const { youtubeVideoId, youtubeFeedUrl, youtubeFeedFromHtml, parseYoutubeFeed, isYoutube } = await import('../electron/extensions/onda/lib.js');
  assert.equal(youtubeVideoId('https://www.youtube.com/watch?v=wGr6uM0e998&t=3'), 'wGr6uM0e998');
  assert.equal(youtubeVideoId('https://www.youtube.com/shorts/wGr6uM0e998'), 'wGr6uM0e998');
  assert.equal(youtubeFeedUrl('https://www.youtube.com/playlist?list=PLabcdefghij'), 'https://www.youtube.com/feeds/videos.xml?playlist_id=PLabcdefghij');
  assert.equal(youtubeFeedUrl('https://www.youtube.com/@franceinfo'), null);
  assert.equal(
    youtubeFeedFromHtml('<link rel="alternate" type="application/rss+xml" title="RSS" href="https://www.youtube.com/feeds/videos.xml?channel_id=UCO6K_kkdP-lnSCiO3tPx7WA">'),
    'https://www.youtube.com/feeds/videos.xml?channel_id=UCO6K_kkdP-lnSCiO3tPx7WA',
  );
  const feed = parseYoutubeFeed('<feed><entry><yt:videoId>wGr6uM0e998</yt:videoId><title>Flash</title><published>2026-12-04T22:01:08+00:00</published></entry></feed>');
  assert.deepEqual(feed, [{ id: 'wGr6uM0e998', published: Date.parse('2026-12-04T22:01:08+00:00'), title: 'Flash' }]);
  assert.ok(isYoutube('https://m.youtube.com/@x'));
  assert.ok(!isYoutube('https://example.com/youtube.com'));
});

test('titres malgaches : mois et numéros d’épisode', () => {
  assert.equal(dateInText('Inverse.mg 05 Desambra 2026 (Famintinana fizarana faha-10)'), '2026-12-05');
  assert.equal(dateInText('Vaovao 1 Janoary 2027'), '2027-01-01');
  assert.equal(numberInText('Famintinana fizarana faha-10'), 10);
  assert.equal(numberInText('Fizarana 3'), 3);
});

test('filtres : apostrophes typographiques et accents équivalents', () => {
  const items = [{ key: 'a', title: "Mofon'aina 5 desambra 2026" }, { key: 'b', title: 'Inverse fizaràna Zoma' }];
  assert.deepEqual(applyFilters(items, { include: 'Mofon’aina' }).map((i) => i.key), ['a']);
  assert.deepEqual(applyFilters(items, { include: 'fizarana' }).map((i) => i.key), ['b']);
});


test('émission : la vidéo est facultative et désactivée par défaut', () => {
  const base = { name: 'Journal', source: { kind: 'links', urls: ['https://example.com'] }, schedule: { days: [1], times: ['08:00'] } };
  assert.equal(normalizeShow(base).video, false);
  assert.equal(normalizeShow({ ...base, video: true }).video, true);
  assert.equal(normalizeShow({ ...base, video: 'true' }).video, false);
});

// ── Remplaçant et antenne (Onda 2.6) ────────────────────────────────────────
import {
  normalizeAntenna, windowAllows, activeRotation, rotationSlots, announceDue, announceSlot, spokenTime, announceText,
  rotationSummary, windowSummary,
} from '../electron/extensions/onda/lib.js';

test('remplaçant : une autre émission, gardée par la règle', () => {
  const s = show({ source: { kind: 'links', urls: ['https://a.com/x'], missing: 'show', fallbackShowId: 's123' } });
  assert.equal(s.source.missing, 'show');
  assert.equal(s.source.fallbackShowId, 's123');
  assert.equal(show({ source: { kind: 'links', urls: ['https://a.com/x'], fallbackShowId: '../x' } }).source.fallbackShowId, '');
  // pickItems seul ne remplace pas : c'est le moteur qui prend l'autre émission.
  const res = pickItems([], { ...s.source, mode: 'date' }, emptyMemory(), '2026-12-09', { final: true });
  assert.deepEqual(res.picks, []);
});

test('antenne : réglages normalisés, rotations et étapes plafonnées', () => {
  const a = normalizeAntenna({
    auto: true,
    rotations: [
      { id: 'r1', name: 'Jour', steps: [{ kind: 'music', count: 99 }, { kind: 'time', count: 5, sourceId: 'x' }, { kind: 'pub' }], from: '6:00', until: '18:00' },
      { id: 'r1', name: 'doublon', steps: [] },
    ],
    announce: { enabled: true, every: 7, mode: 'over', text: '' },
  });
  assert.equal(a.auto, true);
  assert.equal(a.rotations.length, 1);
  assert.deepEqual(a.rotations[0].steps, [{ kind: 'music', count: 10, sourceId: '' }, { kind: 'time', count: 1, sourceId: '' }]);
  assert.equal(a.rotations[0].from, '06:00');
  assert.equal(a.announce.every, 60);
  assert.equal(a.announce.mode, 'over');
  assert.equal(a.announce.text, 'Il est {heure}.');
  assert.equal(normalizeSettings({}).antenna.rotations.length, 0);
});

test('antenne : plages (jours, heures, passage de minuit)', () => {
  const at = (h, m = 0, day = 9) => new Date(2026, 11, day, h, m); // 9 déc. 2026 : mercredi
  assert.equal(windowAllows({ days: [], from: '', until: '' }, at(3)), true);
  assert.equal(windowAllows({ from: '06:00', until: '18:00' }, at(17, 59)), true);
  assert.equal(windowAllows({ from: '06:00', until: '18:00' }, at(18)), false);
  assert.equal(windowAllows({ from: '22:00', until: '02:00' }, at(23)), true);
  assert.equal(windowAllows({ from: '22:00', until: '02:00' }, at(1, 30)), true);
  assert.equal(windowAllows({ from: '22:00', until: '02:00' }, at(12)), false);
  assert.equal(windowAllows({ days: [0, 6] }, at(12)), false);
  assert.equal(windowAllows({ days: [3] }, at(12)), true);
});

test('antenne : la rotation la plus précise l’emporte', () => {
  const a = normalizeAntenna({
    rotations: [
      { id: 'all', steps: [{ kind: 'music' }] },
      { id: 'soir', steps: [{ kind: 'music' }], from: '18:00', until: '23:00' },
      { id: 'vide', steps: [], from: '00:00', until: '23:59' },
    ],
  });
  assert.equal(activeRotation(a, new Date(2026, 11, 9, 20)).id, 'soir');
  assert.equal(activeRotation(a, new Date(2026, 11, 9, 9)).id, 'all');
  assert.equal(activeRotation(normalizeAntenna({ rotations: [{ id: 'x', steps: [{ kind: 'music' }], from: '18:00', until: '19:00' }] }), new Date(2026, 11, 9, 9)), null);
  assert.deepEqual(rotationSlots(a.rotations[0]).length, 1);
  const r = normalizeAntenna({ rotations: [{ id: 'z', steps: [{ kind: 'music', count: 3 }, { kind: 'jingle', sourceId: 'sj' }, { kind: 'time' }] }] }).rotations[0];
  assert.deepEqual(rotationSlots(r).map((x) => x.kind), ['music', 'music', 'music', 'jingle', 'time']);
  assert.equal(rotationSummary(r, (id) => (id === 'sj' ? 'Mes jingles' : '')), 'Musique ×3 · Mes jingles · L’heure');
  assert.equal(windowSummary({ days: [], from: '', until: '' }), 'Toujours');
  assert.equal(windowSummary({ days: [1, 2, 3, 4, 5], from: '06:00', until: '' }), 'Lun Mar Mer Jeu Ven · 06:00–24:00');
});

test('antenne : annonce de l’heure (créneau, retard toléré, une seule fois)', () => {
  const an = { enabled: true, every: 30, from: '', until: '' };
  const t = (h, m) => new Date(2026, 11, 9, h, m).getTime();
  assert.equal(announceSlot(t(14, 47), 30), t(14, 30));
  assert.equal(announceSlot(t(14, 47), 60), t(14, 0));
  assert.equal(announceDue(an, 0, t(14, 33)), t(14, 30));
  // Déjà dite, ou trop tard (au-delà de 10 min) : rien.
  assert.equal(announceDue(an, t(14, 30), t(14, 33)), null);
  assert.equal(announceDue(an, 0, t(14, 41)), null);
  assert.equal(announceDue({ ...an, enabled: false }, 0, t(14, 31)), null);
  // Hors de la plage d'annonce.
  assert.equal(announceDue({ ...an, from: '07:00', until: '20:00' }, 0, t(21, 1)), null);
});

test('antenne : l’heure dite par la voix', () => {
  const d = (h, m) => new Date(2026, 11, 9, h, m);
  assert.equal(spokenTime(d(14, 0)), '14 heures');
  assert.equal(spokenTime(d(14, 30)), '14 heures 30');
  assert.equal(spokenTime(d(1, 5)), '1 heure 5');
  assert.equal(spokenTime(d(12, 0)), 'midi');
  assert.equal(spokenTime(d(0, 30)), 'minuit et demie');
  assert.equal(announceText('Il est {heure}.', d(9, 0)), 'Il est 9 heures.');
  assert.equal(announceText('{nom}, il est {heure}.', d(9, 15), ''), 'il est 9 heures 15.');
  assert.equal(announceText('{nom}, il est {heure}.', d(9, 15), 'Léa'), 'Léa, il est 9 heures 15.');
  assert.equal(announceText('Nous sommes {jour}.', d(9, 0)), 'Nous sommes mercredi 9 décembre.');
});

test('studio voix : source « Voix », signature, encodage WAV', async () => {
  const L = await import('../electron/extensions/onda/lib.js');
  const v = L.normalizeVoiceSpec({ text: ' {station}. ', bed: 'rock', fxStart: 'ding', pre: 99, post: -3, bedLevel: 150 });
  assert.deepEqual([v.text, v.bed, v.fxStart, v.pre, v.post, v.bedLevel, v.duck], ['{station}.', '', 'ding', 8, 0, 100, 30]);
  assert.equal(L.normalizeVoiceSpec({ text: '' }), null);
  for (const t of L.VOICE_TEMPLATES) assert.ok(L.normalizeVoiceSpec(t), t.name);
  // Une voix est un jingle (ou « autre »), jamais une émission ; sans texte, rien.
  const s = L.normalizeShow({ name: 'Id', category: 'show', source: { kind: 'voice', voice: { text: 'Tu écoutes {station}.' } } });
  assert.equal(s.category, 'jingle');
  assert.equal(s.scheduled, false);
  assert.equal(s.source.voice.text, 'Tu écoutes {station}.');
  assert.equal(L.normalizeShow({ name: 'Msg', category: 'other', source: { kind: 'voice', voice: { text: 'x' } } }).category, 'other');
  assert.equal(L.normalizeShow({ name: 'Vide', category: 'jingle', source: { kind: 'voice', voice: { text: '' } } }), null);
  // Signature : refaite si le texte, le nom de l'antenne ou (variables du jour) la date changent.
  const ctx = { day: '2026-12-09', station: 'Onda', userName: '' };
  assert.equal(L.voiceSignature(v, ctx), L.voiceSignature(v, { ...ctx, day: '2026-12-10' }));
  assert.notEqual(L.voiceSignature(v, ctx), L.voiceSignature(v, { ...ctx, station: 'Radio Léa' }));
  const daily = L.normalizeVoiceSpec({ text: 'Nous sommes {jour}.' });
  assert.equal(L.voiceIsDaily(daily), true);
  assert.notEqual(L.voiceSignature(daily, ctx), L.voiceSignature(daily, { ...ctx, day: '2026-12-10' }));
  assert.equal(L.announceText('Tu écoutes {station}.', new Date(), '', 'Radio Léa'), 'Tu écoutes Radio Léa.');
  assert.equal(L.normalizeAntenna({ station: 'Radio Léa' }).station, 'Radio Léa');
  assert.equal(L.normalizeAntenna({}).station, 'Onda');
  // WAV 16 bits stéréo : en-tête et échantillons.
  const wav = L.encodeWav([new Float32Array([0, 1, -1]), new Float32Array([0.5, 0, 2])], 44100);
  const dv = new DataView(wav.buffer);
  assert.equal(wav.length, 44 + 3 * 2 * 2);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(dv.getUint16(22, true), 2);
  assert.equal(dv.getUint32(24, true), 44100);
  assert.equal(dv.getInt16(44 + 4 * 1, true), 32767);
  assert.equal(dv.getInt16(44 + 4 * 2, true), -32768);
  assert.equal(dv.getInt16(44 + 4 * 2 + 2, true), 32767); // saturé à 1
});

// ── Calendrier : déplacer, retirer, durée ────────────────────────────────────
import { moveOccurrence, moveScopes, skipOccurrence, snapDuration, layoutLanes, stampOf } from '../electron/extensions/onda/lib.js';

const at = (y, m, d, hh, mm = 0) => new Date(y, m - 1, d, hh, mm).getTime();

test('calendrier : déplacer un seul passage laisse la règle intacte', () => {
  const s = show(); // Lun–Ven 08:00
  const moved = moveOccurrence(s, at(2026, 12, 8, 8), at(2026, 12, 9, 14, 30), 'one');
  assert.deepEqual(moved.schedule.days, [1, 2, 3, 4, 5]);
  assert.deepEqual(moved.schedule.skip, ['2026-12-08T08:00']);
  assert.deepEqual(moved.schedule.once, ['2026-12-09T14:30']);
  assert.deepEqual(timesOn(moved, new Date(2026, 11, 8)), []);
  assert.deepEqual(timesOn(moved, new Date(2026, 11, 9)), ['08:00', '14:30']);
  assert.deepEqual(timesOn(moved, new Date(2026, 11, 15)), ['08:00']);
  // L'original n'est pas touché (annulation possible).
  assert.equal(s.schedule.skip.length, 0);
});

test('calendrier : un passage ponctuel se redéplace, et revient sur la règle sans trace', () => {
  const s = show();
  const once = moveOccurrence(s, at(2026, 12, 8, 8), at(2026, 12, 8, 10), 'one');
  assert.deepEqual(moveScopes(once, at(2026, 12, 8, 10)), ['one']);
  const again = moveOccurrence(once, at(2026, 12, 8, 10), at(2026, 12, 8, 11), 'one');
  assert.deepEqual(again.schedule.once, ['2026-12-08T11:00']);
  const back = moveOccurrence(again, at(2026, 12, 8, 11), at(2026, 12, 8, 8), 'one');
  assert.deepEqual(back.schedule.once, []);
  assert.deepEqual(back.schedule.skip, []);
  assert.deepEqual(timesOn(back, new Date(2026, 11, 8)), ['08:00']);
});

test('calendrier : chaque mardi, ou toutes les heures pareilles', () => {
  const s = show();
  assert.deepEqual(moveScopes(s, at(2026, 12, 8, 8), at(2026, 12, 8, 9)), ['one', 'weekday', 'all']);
  assert.deepEqual(moveScopes(s, at(2026, 12, 8, 8), at(2026, 12, 9, 9)), ['one', 'weekday']);
  const tue = moveOccurrence(s, at(2026, 12, 8, 8), at(2026, 12, 8, 9), 'weekday');
  assert.deepEqual(timesOn(tue, new Date(2026, 11, 15)), ['09:00']);
  assert.deepEqual(timesOn(tue, new Date(2026, 11, 14)), ['08:00']);
  const toSat = moveOccurrence(s, at(2026, 12, 8, 8), at(2026, 12, 12, 10), 'weekday');
  assert.deepEqual(timesOn(toSat, new Date(2026, 11, 15)), []);
  assert.deepEqual(timesOn(toSat, new Date(2026, 11, 19)), ['10:00']);
  assert.deepEqual(toSat.schedule.days, [1, 3, 4, 5, 6]);
  const all = moveOccurrence(s, at(2026, 12, 8, 8), at(2026, 12, 8, 7, 45), 'all');
  assert.deepEqual(all.schedule.times, ['07:45']);
  assert.deepEqual(timesOn(all, new Date(2026, 11, 11)), ['07:45']);
});

test('calendrier : retirer un passage, une émission faite seulement de passages ponctuels', () => {
  const s = show();
  const off = skipOccurrence(s, at(2026, 12, 10, 8));
  assert.deepEqual(timesOn(off, new Date(2026, 11, 10)), []);
  assert.match(scheduleSummary(off), /1 passage retiré/);
  const onlyOnce = normalizeShow({ name: 'Spécial', source: { kind: 'links', urls: ['https://a.com/x'] }, schedule: { once: ['2026-12-24T20:00', 'n’importe quoi'] } });
  assert.deepEqual(onlyOnce.schedule.once, ['2026-12-24T20:00']);
  assert.deepEqual(occurrencesOf(onlyOnce, at(2026, 12, 20, 0), at(2026, 12, 31, 0)).map((o) => stampOf(o.at)), ['2026-12-24T20:00']);
  assert.equal(skipOccurrence(onlyOnce, at(2026, 12, 24, 20)), null);
});

test('calendrier : durée arrondie, colonnes des passages qui se chevauchent', () => {
  assert.equal(snapDuration(33), 35);
  assert.equal(snapDuration(1), 5);
  assert.equal(snapDuration(9999), 600);
  const lanes = layoutLanes([
    { id: 'a', start: 0, end: 60 },
    { id: 'b', start: 30, end: 90 },
    { id: 'c', start: 60, end: 120 },
    { id: 'd', start: 200, end: 230 },
  ]);
  const by = Object.fromEntries(lanes.map((x) => [x.id, x]));
  assert.equal(by.a.lane, 0);
  assert.equal(by.b.lane, 1);
  assert.equal(by.c.lane, 0);
  assert.equal(by.a.lanes, 2);
  assert.equal(by.d.lanes, 1);
});

test('voix d’Onda : français par défaut, voix d’Orbit ou voix précise au choix', async () => {
  const L = await import('../electron/extensions/onda/lib.js');
  // Avant Onda 2.9 (rien d'enregistré) : une voix française, quelle que soit celle d'Orbit.
  assert.deepEqual(L.normalizeSettings({}).voice, { voice: '', lang: 'fr' });
  assert.deepEqual(L.voiceParams(L.normalizeSettings({}).voice), { lang: 'fr' });
  // « Voix choisie dans Orbit » : aucun paramètre, Orbit décide.
  assert.deepEqual(L.voiceParams({ voice: '', lang: '' }), {});
  assert.deepEqual(L.voiceParams({ voice: 'mg_MG-x#2', lang: 'mg' }), { voice: 'mg_MG-x#2', lang: 'mg' });
  assert.deepEqual(L.normalizeVoicePref({ voice: '../x', lang: 'Français' }), { voice: '', lang: '' });
  const voices = [
    { id: 'fr_FR-upmc-medium', name: 'upmc', lang: 'fr', country: 'France', quality: 'medium' },
    { id: 'mms-mlg', name: 'MMS mlg', lang: 'mg' },
    { bad: true },
  ];
  const choices = L.voiceChoices(voices, (l) => l.toUpperCase());
  assert.deepEqual(choices.map((c) => c.value), ['orbit', 'lang:fr', 'lang:mg', 'voice:fr_FR-upmc-medium', 'voice:mms-mlg']);
  assert.deepEqual(choices.find((c) => c.value === 'voice:mms-mlg').pref, { voice: 'mms-mlg', lang: 'mg' });
  // Sans voix installée, le français reste proposé (voix du système).
  assert.deepEqual(L.voiceChoices([]).map((c) => c.value), ['orbit', 'lang:fr']);
  for (const c of choices) assert.equal(L.voiceChoiceValue(c.pref), c.value);
  // Jingles fabriqués : refaits si la voix change ; inchangés avec la voix d'Orbit.
  const v = L.normalizeVoiceSpec({ text: 'Tu écoutes {station}.' });
  const ctx = { day: '2026-12-09', station: 'Onda', userName: '' };
  assert.equal(L.voiceSignature(v, ctx), L.voiceSignature(v, { ...ctx, voice: 'orbit' }));
  assert.notEqual(L.voiceSignature(v, { ...ctx, voice: 'lang:fr' }), L.voiceSignature(v, { ...ctx, voice: 'lang:mg' }));
});

test('voix d’Onda : une voix par usage, par jingle, et le locuteur', async () => {
  const L = await import('../electron/extensions/onda/lib.js');
  const s = L.normalizeSettings({ voice: { lang: 'fr' }, voiceFor: { announce: { voice: 'mms-mlg', lang: 'mg' }, jingle: 'x', bad: {} } });
  assert.deepEqual(s.voiceFor, { matinale: null, announce: { voice: 'mms-mlg', lang: 'mg' }, jingle: null });
  // Usage sans voix propre : la voix d'Onda ; la voix d'un jingle passe avant tout.
  assert.deepEqual(L.voiceFor(s, 'matinale'), { voice: '', lang: 'fr' });
  assert.deepEqual(L.voiceFor(s, 'announce'), { voice: 'mms-mlg', lang: 'mg' });
  assert.deepEqual(L.voiceFor(s, 'jingle', { voice: 'fr_FR-upmc-medium#1', lang: 'fr' }), { voice: 'fr_FR-upmc-medium#1', lang: 'fr' });
  assert.deepEqual(L.voiceFor(L.normalizeSettings({}), 'jingle'), { voice: '', lang: 'fr' });
  // Locuteurs : noms d'Orbit, sinon « Locuteur n » ; rien pour une voix à un seul.
  assert.deepEqual(L.splitVoiceId('fr_FR-upmc-medium#1'), { model: 'fr_FR-upmc-medium', speaker: 1 });
  assert.deepEqual(L.splitVoiceId('mms-mlg'), { model: 'mms-mlg', speaker: null });
  assert.deepEqual(L.speakerOptions({ speakers: 2, speakerNames: ['jessica', 'pierre'] }).map((o) => o.label), ['Jessica', 'Pierre']);
  assert.deepEqual(L.speakerOptions({ speakers: 3 }).map((o) => o.label), ['Locuteur 1', 'Locuteur 2', 'Locuteur 3']);
  assert.equal(L.speakerOptions({ speakers: 904 }).length, 256);
  assert.deepEqual(L.speakerOptions({ speakers: 1 }), []);
  assert.equal(L.voiceChoiceValue({ voice: 'fr_FR-upmc-medium#1' }), 'voice:fr_FR-upmc-medium');
  // Jingle : sa voix dans la spec ; la changer (ou changer de locuteur) refait le fichier.
  const spec = L.normalizeVoiceSpec({ text: 'Tu écoutes {station}.', voice: { voice: 'fr_FR-upmc-medium#1', lang: 'fr' } });
  assert.deepEqual(spec.voice, { voice: 'fr_FR-upmc-medium#1', lang: 'fr' });
  assert.equal(L.normalizeVoiceSpec({ text: 'x' }).voice, null);
  const ctx = { day: '', station: 'Onda', userName: '', voice: 'lang:fr' };
  assert.notEqual(L.voiceSignature(spec, ctx), L.voiceSignature({ ...spec, voice: { voice: 'fr_FR-upmc-medium', lang: 'fr' } }, ctx));
  assert.equal(L.voiceSignature(spec, ctx), L.voiceSignature(spec, { ...ctx, voice: 'lang:mg' }));
});
