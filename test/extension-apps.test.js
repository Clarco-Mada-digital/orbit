import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAppManifest, hasPermission, safeFileName, safeRelPath, parseRange, normalizeStatus, normalizePrompt, audioExtFrom,
  parseAudioAnalysis, firstPlaylistUrl, appForFile, allowedChannel, IPC_PERMISSIONS, LEGACY_STORAGE, normalizeSearchItems,
  extensionIdFromUrl, newPermissions, APP_PERMISSIONS, PERMISSION_LABELS,
} from '../src/lib/extensionApps.js';
import { planExtensionUpdates } from '../src/lib/extensionCatalog.js';
import { validateAction, ACTION_TYPES } from '../src/lib/automations.js';
import { validateToolCall } from '../src/lib/orbitTools.js';

// Apps d'extension : le code est dans le ZIP, Orbit prête des outils
// génériques. Ce qui se décide ici est de la sécurité (chemins, permissions).

const manifest = (orbit) => ({ name: 'Demo', version: '1.0.0', orbit });

test('les pages d’extension sont identifiées par leur hôte chrome-extension', () => {
  assert.equal(extensionIdFromUrl('chrome-extension://first/app.html'), 'first');
  assert.equal(extensionIdFromUrl('chrome-extension://second/app.html'), 'second');
  for (const url of ['file:///first/app.html', 'https://first/app.html', 'about:blank', 'invalid']) {
    assert.equal(extensionIdFromUrl(url), null);
  }
});

test('manifeste : une app valide, ses permissions et contributions', () => {
  const app = parseAppManifest(manifest({
    app: { id: 'demo', page: 'app.html', background: true },
    permissions: ['net', 'files', 'root', 'net'],
    contributes: {
      commands: [{ id: 'go', title: 'Démo — go', palette: true, context: ['link', 'evil'] }, { id: '../x', title: 'mauvais' }],
      tools: [{ name: 'demo', description: 'd', parameters: { type: 'object', properties: {} } }, { name: 'Bad Name', description: 'd', parameters: { type: 'object' } }],
    },
  }));
  assert.equal(app.id, 'demo');
  assert.deepEqual(app.permissions, ['net', 'files']);
  assert.equal(app.commands.length, 1);
  assert.deepEqual(app.commands[0].context, ['link']);
  assert.equal(app.tools.length, 1);
  assert.equal(app.title, 'Demo');
  assert.ok(hasPermission(app, 'data'));
  assert.ok(hasPermission(app, 'app'));
  assert.ok(hasPermission(app, 'net'));
  assert.ok(!hasPermission(app, 'tts'));
});

test('manifeste : page ou identifiant douteux → pas d’app', () => {
  assert.equal(parseAppManifest(manifest({ app: { id: 'demo', page: '../../etc/passwd' } })), null);
  assert.equal(parseAppManifest(manifest({ app: { id: 'demo', page: 'https://evil.com/a.html' } })), null);
  assert.equal(parseAppManifest(manifest({ app: { id: 'Demo!', page: 'app.html' } })), null);
  assert.equal(parseAppManifest(manifest({ nativeApp: 'phone' })), null);
  assert.equal(parseAppManifest({}), null);
});

test('noms de fichiers et chemins relatifs sûrs', () => {
  assert.equal(safeFileName('e123'), 'e123');
  assert.equal(safeFileName('a.mp3'), 'a.mp3');
  for (const bad of ['', '..', '../x', 'a/b', '.cache', 'a b', 'x\\y']) assert.equal(safeFileName(bad), null, bad);
  assert.equal(safeRelPath('Jazz/morceau.mp3'), 'Jazz/morceau.mp3');
  assert.equal(safeRelPath('../secret'), null);
  assert.equal(safeRelPath('a/../../b'), null);
  assert.equal(safeRelPath(''), null);
});

test('requêtes partielles (Range)', () => {
  assert.deepEqual(parseRange('bytes=0-99', 1000), { start: 0, end: 99 });
  assert.deepEqual(parseRange('bytes=900-', 1000), { start: 900, end: 999 });
  assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999 });
  assert.equal(parseRange('bytes=2000-', 1000), 'invalid');
  assert.equal(parseRange('', 1000), null);
});

test('mini-lecteur et cartes : nettoyés avant affichage', () => {
  const st = normalizeStatus({ title: 'Épisode\n1', playing: true, actions: [{ id: 'toggle', icon: 'pause' }, { id: 'x y', label: 'bad' }, { id: 'n', icon: 'nope' }] });
  assert.equal(st.title, 'Épisode 1');
  assert.deepEqual(st.actions.map((a) => a.id), ['toggle']);
  assert.equal(normalizeStatus({ title: '' }), null);
  const p = normalizePrompt({ id: 'p1', title: 'C’est l’heure', actions: [{ id: 'listen', label: 'Écouter', primary: true }], timeout: 99999 });
  assert.equal(p.timeout, 3600);
  assert.equal(normalizePrompt({ id: 'a:b', title: 'x' }), null);
});

test('audio : extension, analyse ffmpeg, listes de lecture', () => {
  assert.equal(audioExtFrom('https://a.com/x.MP3?x=1'), 'mp3');
  assert.equal(audioExtFrom('https://a.com/x', 'audio/mp4'), 'm4a');
  const a = parseAudioAnalysis('Duration: 00:01:30.00\n[silencedetect] silence_start: 10\n[silencedetect] silence_end: 15\nmean_volume: -18.5 dB');
  assert.equal(a.duration, 90);
  assert.equal(a.meanDb, -18.5);
  assert.deepEqual(a.silences, [[10, 15]]);
  assert.equal(firstPlaylistUrl('[playlist]\nFile1=https://radio.example/live\n'), 'https://radio.example/live');
});

test('mise à jour automatique : seulement les extensions installées, plus récentes, compatibles', () => {
  const catalog = [
    { file: 'onda.zip', name: 'Onda', version: '2.0.0', minOrbitVersion: '1.25.0' },
    { file: 'notes.zip', name: 'Notes', version: '1.0.0' },
    { file: 'new.zip', name: 'Nouvelle', version: '1.0.0' },
    { file: 'future.zip', name: 'Future', version: '9.0.0', minOrbitVersion: '9.0.0' },
  ];
  const installed = [{ name: 'Onda', version: '1.0.0' }, { name: 'Notes', version: '1.0.0' }, { name: 'Future', version: '1.0.0' }];
  assert.deepEqual(planExtensionUpdates(catalog, installed, '1.25.0').map((e) => e.name), ['Onda']);
  // Orbit trop ancien : on attend sa mise à jour.
  assert.deepEqual(planExtensionUpdates(catalog, installed, '1.24.0'), []);
  // Une app qui joue : on repasse plus tard.
  assert.deepEqual(planExtensionUpdates(catalog, installed, '1.25.0', ['Onda']), []);
});

test('automatisations : commande d’app', () => {
  assert.equal(validateAction({ type: 'appCommand', appId: 'onda', command: 'matinale' }), null);
  assert.equal(validateAction({ type: 'appCommand', appId: '', command: 'x' }), 'auto.err.appCommand');
  assert.ok(ACTION_TYPES.includes('appCommand'));
  assert.ok(!ACTION_TYPES.some((t) => t.startsWith('onda')));
});

test('assistant : outils génériques des apps d’extension', () => {
  assert.ok(validateToolCall('list_extension_apps', {}).ok);
  assert.ok(validateToolCall('extension_app', { app: 'onda', tool: 'onda', args: { action: 'list' } }).ok);
  assert.ok(!validateToolCall('extension_app', { tool: 'onda' }).ok);
  assert.ok(!validateToolCall('onda', { action: 'list' }).ok);
});

test('fichiers ouverts dans Orbit : aiguillés vers l’app qui les déclare', () => {
  const api = parseAppManifest(manifest({ app: { id: 'api', page: 'app/index.html' }, contributes: { files: [{ extensions: ['http', 'REST'], kind: 'http' }] } }));
  const db = parseAppManifest(manifest({ app: { id: 'database', page: 'app/index.html' }, contributes: { files: [{ extensions: ['sql'], kind: 'sql' }, { extensions: ['sqlite3'], kind: 'sqlite', text: false }] } }));
  assert.equal(appForFile([api, db], '/x/a.http').app.id, 'api');
  assert.equal(appForFile([api, db], '/x/a.rest').kind, 'http');
  assert.equal(appForFile([api, db], '/x/init.sql').app.id, 'database');
  assert.equal(appForFile([api, db], '/x/b.sqlite3').text, false);
  assert.equal(appForFile([api, db], '/x/readme.md'), null);
  assert.equal(appForFile([], '/x/a.http'), null);
});

test('canaux d’Orbit : seulement ceux que la permission ouvre, nommément', () => {
  const notes = { permissions: ['notes'] };
  assert.ok(allowedChannel(notes, 'notes:call'));
  assert.ok(!allowedChannel(notes, 'db:query'));
  assert.ok(!allowedChannel(notes, 'vault:list'));
  assert.ok(!allowedChannel({ permissions: [] }, 'notes:call'));
  // Aucune permission n'ouvre les canaux sensibles d'Orbit.
  const all = Object.values(IPC_PERMISSIONS).flatMap((p) => [...p.invoke, ...p.events]);
  for (const ch of all) assert.ok(!/^(vault|keepass|credentials|backup|extensions|settings|secure|security):/.test(ch), ch);
  assert.deepEqual(Object.keys(LEGACY_STORAGE).sort(), ['airfocus', 'api', 'database']);
  assert.equal(normalizeSearchItems([{ id: 'n1', title: 'Courses' }, { id: 'bad id!', title: 'x' }, { id: 'n2' }]).length, 1);
});

test('surface flottante : permission explicite, zones raisonnables', async () => {
  const { hitsAllowed } = await import('../src/lib/extensionApps.js');
  const without = parseAppManifest(manifest({ app: { id: 'demo', page: 'a.html', overlay: 'o.html' }, permissions: [] }));
  assert.equal(without.overlay, null);
  const onlyOverlay = parseAppManifest(manifest({ app: { id: 'demo', overlay: 'o.html' }, permissions: [] }));
  assert.equal(onlyOverlay, null);
  const ok = parseAppManifest(manifest({ app: { id: 'demo', overlay: 'o.html' }, permissions: ['overlay'] }));
  assert.equal(ok.overlay, 'o.html');
  assert.equal(ok.launch, 'command');
  assert.ok(hitsAllowed([{ x: 0, y: 0, w: 300, h: 400 }], 1600, 900));
  assert.ok(!hitsAllowed([{ x: 0, y: 0, w: 1600, h: 900 }], 1600, 900));
});

test('extension renommée : reconnue sous son ancien nom (Sticky Notes → Notes)', async () => {
  const { bundledInstallState, sameExtension, normalizeCatalogEntry } = await import('../src/lib/extensionCatalog.js');
  const notes = normalizeCatalogEntry({ file: 'sticky-notes.zip', name: 'Notes', formerNames: ['Sticky Notes', 'Notes', ''], version: '2.0.1', size: 10, sha256: 'a'.repeat(64) });
  assert.deepEqual(notes.formerNames, ['Sticky Notes']);
  // Ancienne installation : mise à jour proposée (et automatique), pas une 2e copie.
  assert.deepEqual(bundledInstallState(notes, [{ name: 'Sticky Notes', version: '1.2.0' }]), { state: 'update', installedVersion: '1.2.0' });
  assert.ok(sameExtension({ name: 'Sticky Notes', id: 'x' }, { name: 'Notes', formerNames: ['Sticky Notes'], id: 'y' }));
  assert.ok(!sameExtension({ name: 'Onda' }, { name: 'Notes', formerNames: ['Sticky Notes'] }));
  assert.equal(planExtensionUpdates([notes], [{ name: 'Sticky Notes', version: '1.2.0' }], '1.25.0').length, 1);
});

test('fichiers écrits par une app : audio seulement, nom sûr ; PCM → WAV', async () => {
  const { writableName } = await import('../src/lib/extensionApps.js');
  const { pcmToWav } = await import('../electron/tts.js');
  assert.equal(writableName('jingle-1', 'wav'), 'jingle-1.wav');
  assert.equal(writableName('jingle', 'WAV'), 'jingle.wav');
  assert.equal(writableName('x', 'exe'), null);
  assert.equal(writableName('../x', 'wav'), null);
  assert.equal(writableName('a.b', 'wav'), null);
  assert.equal(writableName('', 'mp3'), null);
  const pcm = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]);
  const wav = pcmToWav(pcm, 22050);
  assert.equal(wav.length, 52);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 22050);
  assert.equal(wav.readUInt32LE(40), 8);
  assert.equal(wav.readUInt32LE(4), 44);
});

test('voix demandée par une app : langue réduite, identifiant de voix contrôlé', async () => {
  const { voiceChoice } = await import('../src/lib/extensionApps.js');
  assert.deepEqual(voiceChoice({ lang: 'fr' }), { lang: 'fr', voice: '' });
  assert.deepEqual(voiceChoice({ lang: 'en-US' }), { lang: 'en', voice: '' });
  assert.deepEqual(voiceChoice({ lang: 'mlg' }), { lang: 'mlg', voice: '' });
  assert.deepEqual(voiceChoice({ voice: 'fr_FR-upmc-medium' }), { lang: '', voice: 'fr_FR-upmc-medium' });
  assert.equal(voiceChoice({ voice: 'en_US-libritts_r-medium#12' }).voice, 'en_US-libritts_r-medium#12');
  // Chemins, injections, valeurs absurdes : ignorés (voix des réglages).
  for (const bad of ['../piper/x', '/etc/passwd', 'a b', '', '#3', 'x#99999', { a: 1 }]) assert.equal(voiceChoice({ voice: bad }).voice, '', String(bad));
  for (const bad of ['français', 'f', 'fr;rm', 'x'.repeat(50), 42]) assert.equal(voiceChoice({ lang: bad }).lang, '', String(bad));
  assert.deepEqual(voiceChoice(), { lang: '', voice: '' });
  assert.equal(voiceChoice({ lang: 'auto' }).lang, 'auto');
  assert.equal(voiceChoice({ lang: 'AUTO' }).lang, 'auto');
});

test('apps : permission valide, et seule une commande « external » est appelable', () => {
  const parsed = parseAppManifest(manifest({
    app: { id: 'demo', page: 'a.html' },
    permissions: ['apps', 'inconnue'],
    contributes: { commands: [{ id: 'play', title: 'Jouer', external: true }, { id: 'prive', title: 'Privée' }] },
  }));
  assert.deepEqual(parsed.permissions, ['apps']);
  assert.equal(parsed.commands.find((c) => c.id === 'play').external, true);
  assert.equal(parsed.commands.find((c) => c.id === 'prive').external, false);
});

test('accès : chaque permission est expliquée, seules les nouvelles sont demandées', () => {
  assert.deepEqual(Object.keys(PERMISSION_LABELS).sort(), [...APP_PERMISSIONS].sort());
  const manifest = (...permissions) => ({ orbit: { permissions } });
  assert.deepEqual(newPermissions(manifest('net', 'tts', 'net', 'inconnue')), ['net', 'tts']);
  assert.deepEqual(newPermissions(manifest('net', 'phone'), manifest('net')), ['phone']);
  assert.deepEqual(newPermissions(manifest('net'), manifest('net', 'tts')), []);
  assert.deepEqual(newPermissions({ name: 'sans app' }), []);
});
