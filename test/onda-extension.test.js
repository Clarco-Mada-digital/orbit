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
