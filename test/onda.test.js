import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classifySource,
  normalizeSettings,
  normalizeShow,
  occurrencesOf,
  upcoming,
  chainablePairs,
  matinaleShow,
  parseFeed,
  parseDuration,
  dateInText,
  pickEpisode,
  parsePlaylist,
  parseAnalysis,
  normalizeGain,
  skipTarget,
  retentionVictims,
  weatherSentence,
  matinaleIntro,
  ymd,
  isLocalAddress,
  parseOpml,
  buildOpml,
} from '../src/lib/onda.js';
import { ORBIT_TOOLS, validateToolCall, describeToolCall } from '../src/lib/orbitTools.js';
import { createOrbitToolExecutor } from '../src/lib/orbitToolExecutor.js';
import { ACTION_TYPES, validateAutomation } from '../src/lib/automations.js';
import { createOnda } from '../electron/onda.js';

const DAY = 86400000;

test('classifySource reconnaît podcast, direct, fichier et le reste', () => {
  assert.equal(classifySource('https://feeds.example.com/show'), 'rss');
  assert.equal(classifySource('https://example.com/podcast/feed/'), 'rss');
  assert.equal(classifySource('https://example.com/episode.mp3'), 'file');
  assert.equal(classifySource('https://radio.example.com/live.m3u'), 'stream');
  assert.equal(classifySource('https://example.com/hls/master.m3u8'), 'stream');
  assert.equal(classifySource('https://www.youtube.com/@chaine/videos'), 'media');
  assert.equal(classifySource('javascript:alert(1)'), null);
  assert.equal(classifySource('file:///etc/passwd'), null);
});

test('normalizeShow : valide, borne et refuse le reste', () => {
  const show = normalizeShow({ name: '  Le journal  ', source: { url: 'https://feeds.example.com/x' }, at: '7:05', days: [1, 1, 9, 2] }, () => 'sX');
  assert.equal(show.id, 'sX');
  assert.equal(show.name, 'Le journal');
  assert.equal(show.source.type, 'rss');
  assert.equal(show.at, '07:05');
  assert.deepEqual(show.days, [1, 2]);
  assert.equal(show.record, false);
  assert.equal(normalizeShow({ name: '', source: { url: 'https://a.b/c' } }), null);
  assert.equal(normalizeShow({ name: 'x', source: { url: 'ftp://a.b/c' } }), null);
  // Le magnétoscope n'a de sens que pour un direct.
  assert.equal(normalizeShow({ name: 'x', source: { url: 'https://a.b/p.mp3' }, record: true, days: [1] }).record, false);
  assert.equal(normalizeShow({ name: 'x', source: { url: 'https://a.b/live.pls' }, record: true, days: [1] }).record, true);
});

test('normalizeSettings : valeurs par défaut et bornes', () => {
  const s = normalizeSettings({ gapMinutes: 9999, filler: 'nope', retention: '3d', speed: 7, chains: { 'a>b': true, bad: 'x' } });
  assert.equal(s.gapMinutes <= 120, true);
  assert.equal(s.filler, 'ask');
  assert.equal(s.retention, '3d');
  assert.equal(s.speed <= 3, true);
  assert.deepEqual(s.chains, { 'a>b': true });
  assert.equal(s.matinale.enabled, false);
  assert.equal(normalizeSettings(null).notify, true);
});

test('occurrences : jours de semaine, date unique, émission en pause', () => {
  const monday = new Date(2026, 11, 7, 0, 0).getTime(); // lundi 7/12/2026
  const show = normalizeShow({ id: 's1', name: 'A', source: { url: 'https://feeds.example.com/a' }, at: '08:30', days: [1, 3] });
  const week = occurrencesOf(show, monday, monday + 7 * DAY);
  assert.equal(week.length, 2);
  assert.equal(new Date(week[0].at).getHours(), 8);
  assert.equal(week[0].key, 's1@2026-12-07T08:30');
  const once = normalizeShow({ id: 's2', name: 'B', source: { url: 'https://feeds.example.com/b' }, at: '10:00', date: '2026-12-09' });
  assert.equal(occurrencesOf(once, monday, monday + 7 * DAY).length, 1);
  assert.equal(occurrencesOf({ ...show, enabled: false }, monday, monday + 7 * DAY).length, 0);
  const all = upcoming([show, once], monday, monday + 7 * DAY);
  assert.deepEqual(all.map((o) => o.showId), ['s1', 's1', 's2']);
  assert.ok(all.every((o, i) => i === 0 || all[i - 1].at <= o.at));
});

test('chainablePairs : deux émissions proches, pas la même deux fois', () => {
  const t0 = new Date(2026, 11, 7, 8, 0).getTime();
  const occs = [
    { showId: 'a', at: t0, key: 'a1', duration: 30 },
    { showId: 'b', at: t0 + 40 * 60000, key: 'b1', duration: 30 },
    { showId: 'c', at: t0 + 3 * 3600000, key: 'c1', duration: 30 },
  ];
  const pairs = chainablePairs(occs, 20);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].chainKey, 'a>b');
  assert.equal(pairs[0].gapMs, 10 * 60000);
  // Durée réelle de l'épisode : il finit plus tard, l'écart se réduit.
  assert.equal(chainablePairs(occs, 20, { a1: 45 }).length, 0);
  assert.equal(chainablePairs(occs, 0).length, 0);
});

test('Ma matinale : émission virtuelle seulement si activée', () => {
  assert.equal(matinaleShow(normalizeSettings({})), null);
  const m = matinaleShow(normalizeSettings({ matinale: { enabled: true, at: '07:00', days: [1, 2, 3, 4, 5] } }));
  assert.equal(m.id, 'matinale');
  assert.equal(m.at, '07:00');
});

const RSS = `<?xml version="1.0"?><rss><channel><title>Mon &amp; podcast</title>
<item><title>Épisode du 3 décembre 2026</title><guid>g1</guid><pubDate>Thu, 03 Dec 2026 06:00:00 GMT</pubDate>
<enclosure url="https://cdn.example.com/e1.mp3" type="audio/mpeg"/><itunes:duration>12:30</itunes:duration></item>
<item><title><![CDATA[Journal 04/12/2026]]></title><guid>g2</guid><pubDate>Fri, 04 Dec 2026 06:00:00 GMT</pubDate>
<enclosure url="https://cdn.example.com/e2.mp3" type="audio/mpeg"/><itunes:duration>1800</itunes:duration></item>
<item><title>Sans audio</title><guid>g3</guid></item>
</channel></rss>`;

test('parseFeed : titre, épisodes avec audio, du plus récent au plus ancien', () => {
  const feed = parseFeed(RSS);
  assert.equal(feed.title, 'Mon & podcast');
  assert.equal(feed.items.length, 2);
  assert.equal(feed.items[0].guid, 'g2');
  assert.equal(feed.items[0].audio, 'https://cdn.example.com/e2.mp3');
  assert.equal(feed.items[0].duration, 1800);
  assert.equal(feed.items[1].duration, 750);
  assert.equal(parseDuration('1:02:03'), 3723);
  assert.equal(parseDuration('n/a'), 0);
});

test('pickEpisode : le plus récent, celui du jour, seulement un nouveau', () => {
  const { items } = parseFeed(RSS);
  assert.equal(pickEpisode(items, 'latest', '2026-12-04').guid, 'g2');
  assert.equal(pickEpisode(items, 'today', '2026-12-03').guid, 'g1');
  assert.equal(pickEpisode(items, 'today', '2026-12-05'), null);
  assert.equal(pickEpisode(items, 'new', '2026-12-04', ['g2']).guid, 'g1');
  assert.equal(pickEpisode(items, 'new', '2026-12-04', ['g1', 'g2']), null);
  assert.equal(dateInText('Journal 04/12/2026'), '2026-12-04');
  assert.equal(dateInText('Le 3 décembre 2026'), '2026-12-03');
  assert.equal(dateInText('2026-12-01 édition'), '2026-12-01');
});

test('parsePlaylist : .m3u et .pls', () => {
  assert.equal(parsePlaylist('#EXTM3U\n#EXTINF:-1,Radio\nhttps://s.example.com/live.mp3\n'), 'https://s.example.com/live.mp3');
  assert.equal(parsePlaylist('[playlist]\nFile1=https://s.example.com/a.aac\nTitle1=A'), 'https://s.example.com/a.aac');
  assert.equal(parsePlaylist('rien'), null);
});

test('analyse ffmpeg : durée, volume, silences ; gain et saut', () => {
  const stderr = [
    '  Duration: 00:10:00.50, start: 0.000000, bitrate: 128 kb/s',
    '[silencedetect @ 0x1] silence_start: 12.5',
    '[silencedetect @ 0x1] silence_end: 16 | silence_duration: 3.5',
    '[silencedetect @ 0x1] silence_start: 30',
    '[silencedetect @ 0x1] silence_end: 30.5 | silence_duration: 0.5',
    '[Parsed_volumedetect_1 @ 0x2] mean_volume: -14.0 dB',
  ].join('\n');
  const a = parseAnalysis(stderr);
  assert.equal(Math.round(a.duration), 601);
  assert.equal(a.meanDb, -14);
  assert.deepEqual(a.silences, [[12.5, 16]]);
  assert.ok(normalizeGain(-14) < 1 && normalizeGain(-14) > 0.4);
  assert.equal(normalizeGain(-30), 1);
  assert.equal(normalizeGain(null), 1);
  assert.equal(skipTarget(a.silences, 13), 15.75);
  assert.equal(skipTarget(a.silences, 5), null);
});

test('conservation : après écoute, âge, place ; jamais l’épinglé ni l’attendu', () => {
  const now = Date.now();
  const mb = 1024 * 1024;
  const eps = [
    { id: 'listened', status: 'ready', addedAt: now - DAY, listenedAt: now - 2 * 3600000, size: mb },
    { id: 'fresh', status: 'ready', addedAt: now - 3600000, size: mb },
    { id: 'pinned', status: 'ready', addedAt: now - 60 * DAY, listenedAt: now - 30 * DAY, pinned: true, size: mb },
    { id: 'old', status: 'ready', addedAt: now - 10 * DAY, size: mb },
    { id: 'expected', status: 'ready', addedAt: now - 10 * DAY, size: mb },
  ];
  const s = normalizeSettings({ retention: '7d', maxDiskMb: 10000 });
  assert.deepEqual(retentionVictims(eps, s, now, ['expected']).sort(), ['old']);
  const afterListen = normalizeSettings({ retention: 'listened', maxDiskMb: 10000 });
  assert.deepEqual(retentionVictims(eps, afterListen, now, ['expected']).sort(), ['listened']);
  // Disque plein (1 Mo max) : on supprime les plus anciens jusqu'à passer dessous.
  const tiny = normalizeSettings({ retention: '30d', maxDiskMb: 500 });
  const big = eps.map((e) => ({ ...e, size: 200 * mb }));
  const victims = retentionVictims(big, tiny, now, ['expected']);
  assert.ok(!victims.includes('pinned') && !victims.includes('expected'));
  assert.ok(victims.length >= 1);
});

test('Ma matinale : phrase météo et introduction', () => {
  const json = { daily: { weather_code: [61], temperature_2m_min: [14.4], temperature_2m_max: [22.6], precipitation_probability_max: [70] } };
  const w = weatherSentence(json, 'Antananarivo');
  assert.match(w, /Antananarivo/);
  assert.match(w, /de 14 à 23 degrés/);
  assert.match(w, /parapluie/);
  assert.equal(weatherSentence({}, 'X'), '');
  const intro = matinaleIntro(new Date(2026, 11, 7, 7, 0).getTime(), w, ['Le journal', 'La chronique']);
  assert.match(intro, /^Bonjour\. Nous sommes lundi 7 décembre/);
  assert.match(intro, /Le journal, puis La chronique/);
  assert.equal(ymd(new Date(2026, 0, 5)), '2026-01-05');
});

test('outil assistant onda : schéma, description, exécution', async () => {
  assert.ok(ORBIT_TOOLS.find((t) => t.name === 'onda'));
  assert.equal(validateToolCall('onda', { action: 'list' }).ok, true);
  assert.equal(validateToolCall('onda', { action: 'dance' }).ok, false);
  assert.equal(describeToolCall('onda', { action: 'schedule', name: 'A', at: '08:00' }, {}).key, 'tools.describe.onda_schedule');
  const calls = [];
  const exec = createOrbitToolExecutor({
    getState: () => ({ apps: [], profiles: [] }),
    onda: {
      call: async (action, payload) => {
        calls.push([action, payload]);
        if (action === 'saveShow') return { ok: true, show: { name: payload.show.name, at: payload.show.at, source: { type: 'rss' } } };
        if (action === 'addLink') return { ok: true };
        return { reason: 'disabled' };
      },
      play: async () => ({ ok: true, title: 'A' }),
    },
  });
  assert.equal((await exec.call('onda', { action: 'schedule', name: 'A', url: 'https://feeds.example.com/a', at: '08:00' })).ok, true);
  assert.equal(calls[0][1].show.days.length, 7);
  assert.equal((await exec.call('onda', { action: 'schedule', name: 'A' })).ok, false);
  assert.equal((await exec.call('onda', { action: 'listen_later', url: 'https://youtu.be/x' })).ok, true);
  assert.equal((await exec.call('onda', { action: 'list' })).ok, false);
  assert.equal((await exec.call('onda', { action: 'play', name: 'A' })).ok, true);
  assert.equal((await exec.call('onda', { action: 'listen_later', url: 'http://192.168.1.1/admin' })).ok, false);
  assert.equal((await exec.call('onda', { action: 'schedule', name: 'X', url: 'http://localhost:8000/live', at: '08:00' })).ok, false);
  const none = createOrbitToolExecutor({ getState: () => ({ apps: [], profiles: [] }) });
  assert.equal((await none.call('onda', { action: 'list' })).ok, false);
});

test('automatisations : actions Onda valides', () => {
  assert.ok(ACTION_TYPES.includes('ondaMatinale') && ACTION_TYPES.includes('ondaStop'));
  assert.deepEqual(validateAutomation({ name: 'Réveil', trigger: 'time', at: '07:00', actions: [{ type: 'ondaMatinale' }] }), []);
});

test('moteur : émissions, réglages et file « écouter plus tard », sans réseau', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onda-'));
  const events = [];
  const fetched = [];
  const onda = createOnda({
    dir,
    net: {
      fetch: async (url) => {
        fetched.push(url);
        throw new Error('hors ligne');
      },
    },
    downloader: { downloadMedia: () => {}, listMediaEntries: async () => [], ffmpegLocation: () => null, fetchMediaTitle: async () => '' },
    notify: () => {},
    sendUi: (ev) => events.push(ev),
  });
  onda.start();
  try {
    const saved = await onda.call('saveShow', { show: { name: 'Direct', source: { url: 'https://radio.example.com/live.m3u' }, at: '23:59', days: [0, 1, 2, 3, 4, 5, 6], duration: 60 } });
    assert.equal(saved.ok, true);
    assert.equal(saved.show.source.type, 'stream');
    const bad = await onda.call('saveShow', { show: { name: '' } });
    assert.equal(bad.ok, false);
    const st = await onda.call('state');
    assert.equal(st.shows.length, 1);
    assert.ok(st.upcoming.some((o) => o.showId === saved.show.id));
    assert.equal((await onda.call('addLink', { url: 'https://radio.example.com/live.pls' })).reason, 'stream');
    assert.equal((await onda.call('addLink', { url: 'ftp://x' })).reason, 'invalid-url');
    const set = await onda.call('saveSettings', { settings: { retention: '1d', gapMinutes: 5 } });
    assert.equal(set.settings.retention, '1d');
    assert.equal((await onda.call('chain', { chainKey: 'a>b', value: true })).ok, true);
    assert.equal((await onda.call('chain', { chainKey: '../x', value: true })).ok, false);
    assert.equal((await onda.call('nope')).reason, 'unknown-action');
    assert.equal(onda.mediaPath('episode', 'inconnu'), null);
    assert.equal(onda.mediaPath('../../etc', 'passwd'), null);
    const imported = await onda.call('importOpml', { xml: '<opml><outline xmlUrl="https://feeds.example.com/p"/><outline xmlUrl="https://feeds.example.com/p"/></opml>' });
    assert.deepEqual([imported.found, imported.added], [1, 1]);
    assert.equal((await onda.call('importOpml', { xml: '<opml><outline xmlUrl="https://feeds.example.com/p"/></opml>' })).added, 0);
    const paused = (await onda.call('state')).shows.find((x) => x.source.url === 'https://feeds.example.com/p');
    assert.equal(paused.enabled, false);
    assert.match((await onda.call('exportOpml')).xml, /feeds\.example\.com\/p/);
    assert.ok(events.some((e) => e.type === 'changed'));
  } finally {
    onda.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('isLocalAddress : réseau local reconnu, Internet non', () => {
  for (const u of ['http://localhost/x', 'http://127.0.0.1:8000', 'http://10.0.0.2/', 'http://192.168.1.10/', 'http://172.20.1.1/', 'http://[::1]/', 'http://nas.local/']) {
    assert.equal(isLocalAddress(u), true, u);
  }
  for (const u of ['https://feeds.example.com/x', 'http://172.32.0.1/', 'https://8.8.8.8/']) assert.equal(isLocalAddress(u), false, u);
});

test('OPML : import (adresses sûres, sans doublon) et export échappé', () => {
  const xml = `<opml><body><outline text="Tech">
    <outline type="rss" text="A &amp; B" xmlUrl="https://f.example.com/a"/>
    <outline type="rss" title='Deux' xmlUrl='https://f.example.com/b'/>
    <outline type="rss" text="dup" xmlUrl="https://f.example.com/a"/>
    <outline type="rss" text="piège" xmlUrl="javascript:alert(1)"/>
  </outline></body></opml>`;
  assert.deepEqual(parseOpml(xml), [{ title: 'A & B', url: 'https://f.example.com/a' }, { title: 'Deux', url: 'https://f.example.com/b' }]);
  const out = buildOpml([{ name: 'A"<B', source: { type: 'rss', url: 'https://f.example.com/a?x=1&y=2' } }, { name: 'Radio', source: { type: 'stream', url: 'https://r.example.com/live' } }]);
  assert.match(out, /text="A&quot;&lt;B"/);
  assert.match(out, /x=1&amp;y=2/);
  assert.doesNotMatch(out, /Radio/);
  assert.deepEqual(parseOpml(out), [{ title: 'A"<B', url: 'https://f.example.com/a?x=1&y=2' }]);
});
