// ---------------------------------------------------------------------------
// Téléphone — pont natif (adb + scrcpy) pour l'app « Téléphone » d'Orbit.
//
// POURQUOI CE MODULE
//
// Orbit n'a aucune raison de dépendre du scrcpy de la distribution : beaucoup
// de systèmes livrent encore une 1.25, qui ne connaît ni `--list-apps` ni les
// écrans virtuels. On installe donc NOTRE moteur (et son `adb`, livré dans la
// même archive officielle) dans les données de l'application, et on peut le
// mettre à jour depuis l'interface.
//
// Découpage :
//   • `src/lib/phone.js` — logique pure (parsers, réglages, argumentaires) ;
//   • `phone-icons.cjs`  — extraction des icônes depuis les APK (adapté d'Aura) ;
//   • ici                — le matériel : processus adb/scrcpy, réseau, disque.
//
// Sécurité : rien ne passe par un shell côté hôte (`execFile` + tableau
// d'arguments). Du côté de l'appareil, les valeurs interpolées dans un
// `adb shell` sont validées ou échappées (paquets, adresses, texte).
// ---------------------------------------------------------------------------

import { parseBluetoothConnection, parseWifiConnection } from '../src/lib/phoneConnections.js';
import { app, BrowserWindow, nativeImage, screen } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import https from 'node:https';
import { execFile, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  parseAdbDevices,
  wirelessDevice,
  parseForegroundPackage,
  parseScrcpyApps,
  parseScrcpyVersion,
  compareVersions,
  scrcpyCapabilities,
  deviceAddressValid,
  parseMdnsServices,
  qrPairingPayload,
  parseWlanIp,
  rememberWirelessDevice,
  mdnsBaseName,
  MDNS_PAIRING,
  MDNS_CONNECT,
  MDNS_LEGACY,
  phoneFsPathValid,
  shQuote,
  parsePhoneListing,
  PHONE_FS_ROOT,
  packageValid,
  encodeInputText,
  buildMirrorArgs,
  normalizePhoneSettings,
  parseAndroidNotifications,
  describeCallNotification,
  contactLookupCommand,
  parseContactLookup,
  parseIncomingCallNumber,
  notificationSnoozeCommand,
  callLogCommand,
  parseCallLog,
  dialCommand,
  sanitizePhoneNumber,
  phoneRemoteRelativePath,
  PHONE_PUSH_DIR,
  MAX_PUSH_FILES,
  MAX_PUSH_BYTES,
  calendarQueryCommand,
  parseCalendarEvents,
  MEDIA_SESSION_COMMAND,
  parseMediaSession,
  mediaKeyCommand,
  STORAGE_COMMAND,
  parseStorage,
  ringVolumeCommand,
  parseRingVolume,
  RINGER_MODE_COMMAND,
  parseRingerMode,
  ZEN_MODE_COMMAND,
  parseZenMode,
  dndCommand,
  pngSize,
  scaledSize,
} from '../src/lib/phone.js';

// Le processus principal n'importe pas `src/lib/phone.js` (le module natif est
// chargé à la demande) : il passe par le runtime du téléphone.
export { describeCallNotification, describeCallState } from '../src/lib/phone.js';

const require = createRequire(import.meta.url);
const { IconStore } = require('./phone-icons.cjs');

const SCRCPY_REPO = 'Genymobile/scrcpy';
const RELEASE_API = `https://api.github.com/repos/${SCRCPY_REPO}/releases/latest`;
const WINDOWS = process.platform === 'win32';
const EXE = WINDOWS ? '.exe' : '';

// Archive officielle par couple système/architecture. scrcpy ne publie rien
// pour Linux ARM : l'interface doit le dire au lieu de proposer un bouton mort.
const ASSETS = {
  'linux-x64': { re: /^scrcpy-linux-x86_64-v([\d.]+)\.tar\.gz$/i, kind: 'tar' },
  'win32-x64': { re: /^scrcpy-win64-v([\d.]+)\.zip$/i, kind: 'zip' },
  'win32-ia32': { re: /^scrcpy-win32-v([\d.]+)\.zip$/i, kind: 'zip' },
  'darwin-arm64': { re: /^scrcpy-macos-aarch64-v([\d.]+)\.tar\.gz$/i, kind: 'tar' },
  'darwin-x64': { re: /^scrcpy-macos-x86_64-v([\d.]+)\.tar\.gz$/i, kind: 'tar' },
};

export function engineTargetKey() {
  const key = `${process.platform}-${process.arch}`;
  return ASSETS[key] ? key : null;
}

// --- Dossiers ---------------------------------------------------------------

function phoneRoot() {
  return path.join(app.getPath('userData'), 'phone');
}
function engineRoot() {
  return path.join(phoneRoot(), 'engine');
}
function iconsRoot() {
  return path.join(phoneRoot(), 'icons');
}
function settingsFile() {
  return path.join(phoneRoot(), 'settings.json');
}
function appsCacheFile(serial) {
  return path.join(phoneRoot(), `apps-${sanitize(serial)}.json`);
}
function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function sanitize(value) {
  return String(value || 'default').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'default';
}

// --- Réglages ---------------------------------------------------------------

let settingsCache = null;

export function getSettings() {
  if (settingsCache) return settingsCache;
  try {
    settingsCache = normalizePhoneSettings(JSON.parse(fs.readFileSync(settingsFile(), 'utf8')));
  } catch {
    settingsCache = normalizePhoneSettings({});
  }
  return settingsCache;
}

export function setSettings(patch) {
  const next = normalizePhoneSettings({ ...getSettings(), ...(patch || {}) });
  settingsCache = next;
  try {
    ensureDir(phoneRoot());
    const tmp = `${settingsFile()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, settingsFile());
  } catch {
    /* le réglage vit en mémoire : l'écriture est un confort, pas un préalable */
  }
  return next;
}

// --- Exécution --------------------------------------------------------------

// Environnement rendu propre au fils : une AppImage préfixe `LD_LIBRARY_PATH`
// et `PATH` avec ses propres dossiers, et un scrcpy hérité peut alors charger
// les bibliothèques d'Electron au lieu des siennes — puis mourir sans rien
// afficher. On retire donc les chemins de l'AppImage.
function childEnv() {
  const env = { ...process.env };
  const appdir = env.APPDIR;
  if (!appdir) return env;
  for (const key of ['LD_LIBRARY_PATH', 'PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR', 'LD_PRELOAD', 'GTK_PATH', 'GDK_PIXBUF_MODULE_FILE']) {
    const value = env[key];
    if (!value) continue;
    const kept = value.split(path.delimiter).filter((part) => part && !part.startsWith(appdir));
    if (kept.length) env[key] = kept.join(path.delimiter);
    else delete env[key];
  }
  delete env.APPDIR;
  delete env.APPIMAGE;
  return env;
}

function run(bin, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      {
        maxBuffer: 64 * 1024 * 1024,
        timeout: opts.timeout === 0 ? 0 : opts.timeout || 30000,
        encoding: opts.encoding || 'utf8',
        env: childEnv(),
      },
      (err, stdout, stderr) =>
        resolve({
          ok: !err,
          code: err ? err.code : 0,
          stdout: stdout || '',
          stderr: (stderr && stderr.toString()) || '',
        })
    );
  });
}

// Relais vers les apps d'extension (posé par main.js) : leurs pages sont des
// <webview>, pas des fenêtres.
let broadcastHook = null;
export function setBroadcastHook(fn) {
  broadcastHook = typeof fn === 'function' ? fn : null;
}

function broadcast(channel, payload) {
  try {
    broadcastHook?.(channel, payload);
  } catch {
    /* app absente */
  }
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send(channel, payload);
    } catch {
      /* fenêtre en cours de fermeture */
    }
  }
}

// --- Moteur (scrcpy + adb) --------------------------------------------------

let engineCache; // { path, version, source } | null | undefined
let latestRelease; // { version, assets } | undefined
let latestAt = 0;

export function resetEngineCache() {
  engineCache = undefined;
}

function engineCandidates() {
  const root = engineRoot();
  const list = [];
  const chosen = getSettings().enginePath;
  if (chosen) list.push(chosen);
  list.push(path.join(root, `scrcpy${EXE}`));
  try {
    for (const entry of fs.readdirSync(root)) {
      const dir = path.join(root, entry);
      if (fs.statSync(dir).isDirectory()) list.push(path.join(dir, `scrcpy${EXE}`));
    }
  } catch {
    /* pas encore installé */
  }
  list.push(`scrcpy${EXE}`);
  return list.filter(Boolean);
}

function findNamed(root, name) {
  const stack = [{ dir: root, depth: 0 }];
  while (stack.length) {
    const { dir, depth } = stack.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 4) {
        stack.push({ dir: full, depth: depth + 1 });
      } else if (entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()) {
        return full;
      }
    }
  }
  return null;
}

export async function resolveEngine() {
  if (engineCache !== undefined) return engineCache;
  const rejected = [];
  for (const candidate of engineCandidates()) {
    const out = await run(candidate, ['--version'], { timeout: 8000 });
    const version = parseScrcpyVersion(out.stdout.trim() || out.stderr);
    if (!version) continue;
    if (version.major >= 2) {
      const source = candidate === `scrcpy${EXE}` ? 'system' : 'orbit';
      engineCache = { path: candidate, version, source };
      return engineCache;
    }
    rejected.push({ path: candidate, version });
  }
  engineCache = null;
  if (rejected.length) {
    engineCache = { path: rejected[0].path, version: rejected[0].version, source: 'system', outdated: true };
    return engineCache;
  }
  return null;
}

export function adbPath() {
  const chosen = getSettings().enginePath;
  if (chosen) {
    const sibling = path.join(path.dirname(chosen), `adb${EXE}`);
    if (fs.existsSync(sibling)) return sibling;
  }
  for (const candidate of engineCandidates()) {
    const sibling = path.join(path.dirname(candidate), `adb${EXE}`);
    if (fs.existsSync(sibling)) return sibling;
  }
  return `adb${EXE}`;
}

async function fetchJson(url) {
  const body = await httpGet(url, 20000);
  return JSON.parse(body.toString('utf8'));
}

function httpGet(url, timeoutMs, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 6) return reject(new Error('trop de redirections'));
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'Orbit-Phone', Accept: 'application/vnd.github+json' } },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          resolve(httpGet(res.headers.location, timeoutMs, redirects + 1));
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`le serveur a répondu ${res.statusCode}`));
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error('délai réseau dépassé')));
    req.on('error', reject);
  });
}

async function latestScrcpyRelease() {
  const now = Date.now();
  if (latestRelease && now - latestAt < 6 * 60 * 60 * 1000) return latestRelease;
  const data = await fetchJson(RELEASE_API);
  const version = String(data.tag_name || '').replace(/^v/, '');
  if (!version) throw new Error('version introuvable dans la réponse GitHub');
  const assets = (data.assets || []).map((a) => ({
    name: a.name,
    url: a.browser_download_url,
    size: a.size,
  }));
  latestRelease = { version, assets };
  latestAt = now;
  return latestRelease;
}

function pickAsset(release) {
  const key = engineTargetKey();
  if (!key) throw new Error(`aucune archive officielle de scrcpy pour ${process.platform}/${process.arch}`);
  const spec = ASSETS[key];
  const asset = release.assets.find((a) => spec.re.test(a.name));
  if (!asset) throw new Error(`l'archive ${key} est absente de la version ${release.version}`);
  return { asset, spec };
}

async function downloadAsset(asset, dest, onProgress) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    const hash = crypto.createHash('sha256');
    let received = 0;
    const follow = (url, redirects = 0) => {
      if (redirects > 6) return reject(new Error('trop de redirections'));
      https
        .get(url, { headers: { 'User-Agent': 'Orbit-Phone' } }, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            follow(res.headers.location, redirects + 1);
            return;
          }
          if (res.statusCode !== 200) {
            res.resume();
            reject(new Error(`le serveur a répondu ${res.statusCode}`));
            return;
          }
          const total = Number(res.headers['content-length']) || asset.size || 0;
          res.on('data', (chunk) => {
            received += chunk.length;
            hash.update(chunk);
            if (onProgress) onProgress({ received, total });
          });
          res.pipe(file);
          res.on('error', reject);
        })
        .on('error', reject);
    };
    file.on('finish', () => file.close(() => resolve(hash.digest('hex'))));
    file.on('error', reject);
    follow(asset.url);
  });
}

// L'empreinte publiée par scrcpy (`SHA256SUMS.txt`) est comparée à celle du
// fichier reçu : un téléchargement altéré est effacé plutôt qu'exécuté.
async function expectedSha(release, assetName) {
  const sums = release.assets.find((a) => /SHA256SUMS\.txt$/i.test(a.name));
  if (!sums) return null;
  const text = (await httpGet(sums.url, 15000)).toString('utf8');
  for (const line of text.split('\n')) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (m && m[2].trim() === assetName) return m[1].toLowerCase();
  }
  return null;
}

async function extractArchive(archivePath, destDir, kind) {
  ensureDir(destDir);
  if (kind === 'tar') {
    const res = await run('tar', ['-xf', archivePath, '-C', destDir], { timeout: 120000 });
    if (!res.ok) throw new Error(`extraction échouée : ${res.stderr || res.stdout}`);
    return;
  }
  // ZIP : `tar` de Windows 10+ (bsdtar) sait les lire. PowerShell prend le
  // relais sur une machine plus ancienne.
  const first = await run('tar', ['-xf', archivePath, '-C', destDir], { timeout: 120000 });
  if (first.ok) return;
  if (!WINDOWS) throw new Error(`extraction ZIP échouée : ${first.stderr || first.stdout}`);
  const ps = await run(
    'powershell',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
    ],
    { timeout: 120000 }
  );
  if (!ps.ok) throw new Error(`extraction ZIP échouée : ${ps.stderr || ps.stdout}`);
}

export async function installEngine() {
  const release = await latestScrcpyRelease();
  const { asset, spec } = pickAsset(release);
  const dir = path.join(engineRoot(), release.version);
  ensureDir(dir);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-scrcpy-'));
  const archive = path.join(work, asset.name);
  broadcast('phone:engine-progress', { phase: 'download', received: 0, total: asset.size });
  try {
    const sha = await downloadAsset(asset, archive, (p) =>
      broadcast('phone:engine-progress', { phase: 'download', ...p })
    );
    const expected = await expectedSha(release, asset.name).catch(() => null);
    if (expected && expected !== sha) {
      throw new Error("l'empreinte du téléchargement ne correspond pas à celle publiée");
    }
    broadcast('phone:engine-progress', { phase: 'extract' });
    await extractArchive(archive, dir, spec.kind);
    const binary = findNamed(dir, `scrcpy${EXE}`);
    if (!binary) throw new Error('scrcpy est introuvable dans l\'archive extraite');
    if (!WINDOWS) {
      try {
        fs.chmodSync(binary, 0o755);
      } catch {
        /* droits déjà bons */
      }
    }
    setSettings({ enginePath: binary });
    resetEngineCache();
    broadcast('phone:engine-progress', { phase: 'done', version: release.version });
    return { success: true, version: release.version, path: binary };
  } finally {
    try {
      fs.rmSync(work, { recursive: true, force: true });
    } catch {
      /* dossier temporaire déjà parti */
    }
  }
}

export async function engineStatus({ checkUpdate = false } = {}) {
  const found = await resolveEngine();
  // Pas de réseau par défaut : `phone:status` est appelé à chaque ouverture de
  // l'app et doit répondre même hors ligne. Seul l'onglet Réglages demande
  // explicitement une vérification.
  let latest = latestRelease?.version || null;
  if (checkUpdate) {
    try {
      latest = (await latestScrcpyRelease()).version;
    } catch {
      latest = latestRelease?.version || null;
    }
  }
  return {
    found: found ? { path: found.path, version: found.version.release, source: found.source, outdated: !!found.outdated } : null,
    latest,
    updateAvailable: !!(found && latest && compareVersions(latest, found.version.release) > 0),
    targetAvailable: !!engineTargetKey(),
    supportedPlatform: `${process.platform}/${process.arch}`,
    directory: engineRoot(),
  };
}

// --- ADB --------------------------------------------------------------------

async function adb(serial, args, opts) {
  const full = serial ? ['-s', serial, ...args] : args;
  return run(adbPath(), full, opts);
}

export async function adbStartServer() {
  return run(adbPath(), ['start-server'], { timeout: 20000 });
}

// `adb shell` reçoit UNE chaîne de commande : elle est construite à partir de
// valeurs validées/échappées en amont, jamais concaténée librement.
async function deviceShell(serial, command, opts) {
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(String(serial || ''))) {
    return { ok: false, code: -1, stdout: '', stderr: 'numéro de série invalide' };
  }
  return adb(serial, ['shell', command], opts);
}

export async function listDevices() {
  await adbStartServer();
  let out = await adb(null, ['devices'], { timeout: 20000 });
  let devices = parseAdbDevices(out.stdout);
  // Aucun téléphone prêt, ou le téléphone choisi (sans fil) a disparu — Wi-Fi
  // coupé, veille : on tente les téléphones déjà associés sans fil.
  const wanted = getSettings().serial;
  const wantedLost = wanted && /:\d+$|_adb-tls-connect/.test(wanted) && !devices.some((d) => d.serial === wanted && d.state === 'device');
  if ((wantedLost || !devices.some((d) => d.state === 'device')) && (await reconnectWireless())) {
    out = await adb(null, ['devices'], { timeout: 20000 });
    devices = parseAdbDevices(out.stdout);
  }
  const enriched = await Promise.all(
    devices.map(async (d) => {
      if (d.state !== 'device') return d;
      const info = await deviceInfo(d.serial).catch(() => null);
      return { ...d, ...(info || {}) };
    })
  );
  return enriched;
}

// Lecture à la demande des seules connexions visibles dans l’extension.
// La liste Bluetooth reste ici. Seuls les noms des appareils actifs sortent.
export async function deviceConnections(serial) {
  const [wifi, bluetooth] = await Promise.all([
    deviceShell(serial, 'cmd wifi status | head -n 10', { timeout: 5000 }),
    deviceShell(serial, `if [ "$(settings get global bluetooth_on)" = 0 ]; then echo 'enabled: false'; else dumpsys bluetooth_manager | grep -Ei '^[[:space:]]*(enabled:|m?ConnectionState:|Connection state:|m?ActiveDevice|Active Device|mConnectedDevice|Connected device|([0-9A-FX*]{2}:){5}[0-9A-FX*]{2} +\\[)' | head -n 250; fi`, { timeout: 8000 }),
  ]);
  return {
    wifi: parseWifiConnection(wifi.ok ? wifi.stdout : ''),
    bluetooth: parseBluetoothConnection(bluetooth.ok ? bluetooth.stdout : ''),
  };
}

export async function deviceInfo(serial) {
  const [model, android, battery, wifi, bluetooth, ringer, zen] = await Promise.all([
    deviceShell(serial, 'getprop ro.product.model', { timeout: 8000 }),
    deviceShell(serial, 'getprop ro.build.version.release', { timeout: 8000 }),
    deviceShell(serial, 'dumpsys battery', { timeout: 8000 }),
    deviceShell(serial, 'settings get global wifi_on', { timeout: 8000 }),
    deviceShell(serial, 'settings get global bluetooth_on', { timeout: 8000 }),
    deviceShell(serial, RINGER_MODE_COMMAND, { timeout: 8000 }),
    deviceShell(serial, ZEN_MODE_COMMAND, { timeout: 8000 }),
  ]);
  const level = /^\s*level:\s*(\d+)/m.exec(battery.stdout);
  const status = /^\s*status:\s*(\d+)/m.exec(battery.stdout);
  const charging = status ? status[1] === '2' || status[1] === '5' : false;
  const radioState = (result) => {
    const value = result.ok ? result.stdout.trim() : '';
    return value === '1' ? true : value === '0' ? false : null;
  };
  return {
    serial,
    model: model.stdout.trim() || serial,
    android: android.stdout.trim(),
    battery: level ? Number(level[1]) : null,
    charging,
    wifiEnabled: radioState(wifi),
    bluetoothEnabled: radioState(bluetooth),
    // `null` quand l'appareil ne répond pas : l'interface affiche alors un
    // état inconnu plutôt qu'un « sonnerie » inventé.
    ringerMode: ringer.ok ? parseRingerMode(ringer.stdout) : null,
    doNotDisturb: zen.ok ? parseZenMode(zen.stdout) : null,
  };
}

// --- Sonnerie et Ne pas déranger --------------------------------------------

// Dernier volume de sonnerie connu, par appareil : revenir de « vibreur » à
// « sonnerie » doit rendre SON volume, pas une valeur arbitraire.
const ringVolumeBefore = new Map();

async function readRingVolume(serial) {
  const out = await deviceShell(serial, ringVolumeCommand({ get: true }), { timeout: 10000 });
  // La commande écrit ses traces sur les deux flux selon la version d'Android.
  return parseRingVolume(`${out.stdout}\n${out.stderr}`);
}

export async function setRingerMode({ serial, mode } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil' };
  if (!['normal', 'vibrate'].includes(mode)) {
    return { success: false, error: 'mode de sonnerie inconnu' };
  }
  const volume = await readRingVolume(serial);
  if (mode === 'vibrate') {
    if (volume && volume.index > 0) ringVolumeBefore.set(serial, volume.index);
    const out = await deviceShell(serial, ringVolumeCommand({ set: 0 }), { timeout: 10000 });
    if (!out.ok) return { success: false, error: 'Android a refusé de couper la sonnerie.' };
  } else {
    const max = volume?.max || 15;
    // À défaut de valeur mémorisée, un volume audible sans faire sursauter.
    const restored = Math.min(max, ringVolumeBefore.get(serial) || Math.round(max * 0.6) || 1);
    const out = await deviceShell(serial, ringVolumeCommand({ set: restored }), { timeout: 10000 });
    if (!out.ok) return { success: false, error: 'Android a refusé de rétablir la sonnerie.' };
  }
  // On RELIT le mode appliqué au lieu de croire la commande : c'est ce qui
  // distingue un téléphone qui a obéi d'un téléphone qui a ignoré l'ordre
  // (certains constructeurs refusent le vibreur quand « vibrer en sonnant »
  // est désactivé — l'appareil part alors en silencieux).
  const after = await deviceShell(serial, RINGER_MODE_COMMAND, { timeout: 8000 });
  const applied = after.ok ? parseRingerMode(after.stdout) : null;
  if (applied && mode === 'vibrate' && applied === 'normal') {
    return { success: false, error: 'Le téléphone a gardé la sonnerie.', ringerMode: applied };
  }
  return { success: true, ringerMode: applied };
}

export async function setDoNotDisturb({ serial, enabled } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil' };
  if (typeof enabled !== 'boolean') return { success: false, error: 'commande invalide' };
  const out = await deviceShell(serial, dndCommand(enabled), { timeout: 10000 });
  if (!out.ok) {
    return { success: false, error: 'Android a refusé de changer le mode Ne pas déranger.' };
  }
  const after = await deviceShell(serial, ZEN_MODE_COMMAND, { timeout: 8000 });
  return { success: true, doNotDisturb: after.ok ? parseZenMode(after.stdout) : null };
}

export async function setDeviceRadio({ serial, radio, enabled } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil' };
  if (!['wifi', 'bluetooth'].includes(radio) || typeof enabled !== 'boolean') {
    return { success: false, error: 'commande de connectivité invalide' };
  }
  const command =
    radio === 'wifi'
      ? `svc wifi ${enabled ? 'enable' : 'disable'}`
      : `svc bluetooth ${enabled ? 'enable' : 'disable'}`;
  const result = await deviceShell(serial, command, { timeout: 10000 });
  if (!result.ok) {
    return {
      success: false,
      error: (result.stderr || result.stdout).trim() || `Android n'a pas pu modifier ${radio}.`,
    };
  }
  return { success: true };
}

const DEVICE_SETTINGS_ACTIONS = {
  internet: [
    'android.settings.panel.action.INTERNET_CONNECTIVITY',
    'android.settings.WIFI_SETTINGS',
  ],
  bluetooth: ['android.settings.BLUETOOTH_SETTINGS'],
  sound: ['android.settings.SOUND_SETTINGS'],
  settings: ['android.settings.SETTINGS'],
};

export async function openDeviceSettings({ serial, panel } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil' };
  const actions = DEVICE_SETTINGS_ACTIONS[panel];
  if (!Array.isArray(actions)) return { success: false, error: 'panneau Android inconnu' };
  let lastError = '';
  for (const action of actions) {
    const result = await deviceShell(serial, `am start -a ${action}`, { timeout: 10000 });
    const output = `${result.stdout}\n${result.stderr}`;
    if (result.ok && !/\bError:|Exception/i.test(output)) return { success: true };
    lastError = output.trim();
  }
  return {
    success: false,
    error: lastError || 'Impossible d’ouvrir les réglages sur le téléphone.',
  };
}

const homeCache = new Map(); // serial → { package, at }

// Paquet du lanceur (écran d'accueil). Résolu une fois par appareil : c'est
// ce qui permet au bouton Retour de reconnaître « on est revenu au bureau »
// plutôt que de confondre avec une autre application ouverte volontairement.
async function homePackage(serial) {
  const cached = homeCache.get(serial);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.package;
  const out = await deviceShell(
    serial,
    'cmd package resolve-activity --brief -c android.intent.category.HOME',
    { timeout: 10000 }
  );
  const component = out.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.includes('/'))
    .pop();
  const pkg = component ? component.split('/')[0] : null;
  homeCache.set(serial, { package: pkg, at: Date.now() });
  return pkg;
}

export async function foregroundPackage({ serial } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil' };
  const out = await deviceShell(serial, 'dumpsys activity activities', { timeout: 12000 });
  let top = out.ok ? parseForegroundPackage(out.stdout) : null;
  if (!top) {
    const win = await deviceShell(serial, 'dumpsys window windows', { timeout: 12000 });
    top = parseForegroundPackage(win.stdout);
  }
  const home = top?.package ? top.package === (await homePackage(serial)) : false;
  return {
    success: true,
    package: top?.package || null,
    component: top?.component || null,
    home,
  };
}

export async function connectDevice(address, { name = '', quiet = false } = {}) {
  const value = String(address || '').trim();
  if (!deviceAddressValid(value)) return { success: false, error: 'adresse invalide (hôte ou hôte:port)' };
  const out = await adb(null, ['connect', value], { timeout: 20000 });
  const text = `${out.stdout}${out.stderr}`.trim();
  const ok = out.ok && !/failed|cannot|refused/i.test(text);
  if (!ok) return { success: false, output: text };
  // « connected » ne suffit pas : l'appareil peut être `unauthorized` tant que
  // l'empreinte RSA n'a pas été acceptée sur le téléphone.
  let entry;
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 400));
    const list = parseAdbDevices((await adb(null, ['devices'], { timeout: 10000 })).stdout);
    entry = wirelessDevice(list, value, name);
    if (entry?.state === 'device' || entry?.state === 'unauthorized') break;
  }
  if (entry?.state === 'unauthorized') {
    return {
      success: false,
      output: text,
      error: "Appareil détecté mais non autorisé : acceptez « Autoriser le débogage USB » sur le téléphone.",
    };
  }
  if (entry?.state !== 'device') {
    return { success: false, output: text, error: 'Téléphone hors ligne. Vérifiez le débogage sans fil et le port de connexion.' };
  }
  const serial = entry.serial;
  if (!quiet) reconnectPaused = false;
  setSettings({ serial });
  rememberConnected(serial, value, name);
  return { success: true, output: text, serial };
}

// Mémorise un téléphone connecté sans fil (nom du modèle en prime) pour la
// reconnexion automatique.
async function rememberConnected(serial, address, name = '') {
  const model = await deviceShell(serial, 'getprop ro.product.model', { timeout: 6000 }).catch(() => null);
  const s = getSettings();
  setSettings({
    wirelessDevices: rememberWirelessDevice(s.wirelessDevices, {
      name: mdnsBaseName(name || (/\._adb-tls-connect\._tcp/.test(serial) ? serial : '')),
      address: /:\d+$/.test(address) ? address : '',
      label: (model?.stdout || '').trim(),
    }),
  });
}

// --- Sans fil : découverte, QR code, passage USB → Wi-Fi, reconnexion --------
//
// Pas de Bluetooth : Android n'offre le débogage (ADB) qu'en USB et en réseau
// IP. Le « sans câble » passe donc par le Wi-Fi, téléphone et ordinateur sur le
// même réseau. Deux voies :
//  - Android 11+ : « Débogage sans fil », associé une fois par QR code. Le
//    téléphone s'annonce ensuite sur le réseau (mDNS) : on le retrouve même si
//    son port a changé.
//  - Tout Android, branché UNE fois : « adb tcpip 5555 », puis plus de câble
//    jusqu'au redémarrage du téléphone.

async function mdnsServices() {
  const out = await adb(null, ['mdns', 'services'], { timeout: 8000 });
  return out.ok ? parseMdnsServices(out.stdout) : [];
}

export async function discoverWireless() {
  await adbStartServer();
  const known = getSettings().wirelessDevices;
  const all = await mdnsServices();
  // Un même téléphone peut s'annoncer deux fois (débogage sans fil ET mode
  // réseau) : on garde le débogage sans fil.
  const services = [
    ...all.filter((x) => x.type === MDNS_CONNECT),
    ...all.filter((x) => x.type === MDNS_LEGACY && !all.some((y) => y.type === MDNS_CONNECT && y.host === x.host)),
  ];
  return {
    success: true,
    devices: services.map((x) => {
      const host = (a) => String(a || '').replace(/:\d+$/, '');
      const mem = known.find((d) => (d.name && d.name === mdnsBaseName(x.name)) || (d.address && host(d.address) === x.host));
      return { name: mdnsBaseName(x.name), address: x.address, label: mem?.label || '', known: Boolean(mem), legacy: x.type === MDNS_LEGACY };
    }),
    remembered: known,
    // Téléphones en train d'afficher « Associer avec un code » : leur adresse
    // d'association est connue, il ne manque que le code à 6 chiffres.
    // (Les annonces de NOTRE QR code en cours sont exclues.)
    pairing: all
      .filter((x) => x.type === MDNS_PAIRING && !(qrSession && mdnsBaseName(x.name) === qrSession.name))
      .map((x) => ({ name: mdnsBaseName(x.name), address: x.address, host: x.host })),
  };
}

let qrSession = null;

export function startQrPairing() {
  const name = `orbit-${crypto.randomBytes(4).toString('hex')}`;
  const password = crypto.randomBytes(5).toString('hex');
  qrSession = { name, password, cancelled: false };
  return { success: true, payload: qrPairingPayload(name, password), name };
}

export function cancelQrPairing() {
  if (qrSession) qrSession.cancelled = true;
  qrSession = null;
  return { success: true };
}

// Attend que le téléphone ait scanné le QR code (il annonce alors un service
// d'appairage portant notre nom), associe, puis se connecte.
export async function waitQrPairing({ timeoutMs = 180000 } = {}) {
  const session = qrSession;
  if (!session) return { success: false, error: 'aucun QR code en cours' };
  await adbStartServer();
  const deadline = Date.now() + Math.min(timeoutMs, 300000);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let pairing = null;
  while (!pairing) {
    if (session.cancelled) return { success: false, cancelled: true };
    if (Date.now() > deadline) return { success: false, error: 'Le téléphone n’a pas scanné le QR code à temps.' };
    pairing = (await mdnsServices()).find((x) => x.type === MDNS_PAIRING && mdnsBaseName(x.name) === session.name);
    if (!pairing) await sleep(1000);
  }
  const out = await adb(null, ['pair', pairing.address, session.password], { timeout: 30000 });
  const text = `${out.stdout}${out.stderr}`.trim();
  if (!/successfully paired/i.test(text)) return { success: false, error: 'Association refusée.', output: text };
  // Après l'association, le téléphone annonce son service de connexion
  // (même hôte). Les adb récents s'y connectent d'eux-mêmes.
  for (let i = 0; i < 15 && !session.cancelled; i++) {
    const devices = parseAdbDevices((await adb(null, ['devices'], { timeout: 10000 })).stdout);
    const service = (await mdnsServices()).find((x) => x.type === MDNS_CONNECT && x.host === pairing.host);
    const auto = service ? wirelessDevice(devices, service.address, service.name)
      : devices.find(d => d.state === 'device' && d.serial.startsWith(pairing.host + ':'));
    if (auto?.state === 'device') {
      qrSession = null;
      reconnectPaused = false;
      setSettings({ serial: auto.serial });
      await rememberConnected(auto.serial, service?.address || auto.serial, service?.name || '');
      return { success: true, serial: auto.serial };
    }
    if (service) {
      const res = await connectDevice(service.address, { name: service.name });
      if (res.success) {
        qrSession = null;
        return res;
      }
    }
    await sleep(1000);
  }
  qrSession = null;
  return { success: false, error: 'Associé, mais la connexion n’a pas abouti : réessayez « Téléphones à proximité ».' };
}

// Téléphone branché en USB → bascule en Wi-Fi (tout Android). Le câble peut
// ensuite être retiré ; le mode dure jusqu'au redémarrage du téléphone.
export async function switchToWireless(serial) {
  const value = String(serial || '').trim();
  if (!value || /:\d+$/.test(value)) return { success: false, error: 'Branchez d’abord le téléphone en USB.' };
  const ipOut = await deviceShell(value, 'ip -f inet addr show', { timeout: 8000 });
  const ip = parseWlanIp(ipOut.stdout);
  if (!ip) return { success: false, error: 'Le téléphone n’est connecté à aucun réseau Wi-Fi.' };
  const t = await adb(value, ['tcpip', '5555'], { timeout: 15000 });
  if (!t.ok) return { success: false, error: 'Le téléphone a refusé le mode réseau.', output: `${t.stdout}${t.stderr}` };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let res = null;
  for (let i = 0; i < 6; i++) {
    await sleep(i ? 1200 : 1800);
    res = await connectDevice(`${ip}:5555`);
    if (res.success) return { ...res, address: `${ip}:5555` };
  }
  return { success: false, error: `Mode réseau activé, mais ${ip}:5555 ne répond pas (pare-feu, réseau invité ?).`, output: res?.output };
}

export function forgetWireless({ name = '', address = '' } = {}) {
  const host = (a) => String(a || '').replace(/:\d+$/, '');
  setSettings({
    wirelessDevices: getSettings().wirelessDevices.filter((d) => !((name && d.name === name) || (address && host(d.address) === host(address)))),
  });
  return { success: true, settings: getSettings() };
}

// Reconnexion automatique : retrouve un téléphone associé par son nom mDNS
// (son port change), sinon par sa dernière adresse. Limitée à une tentative
// toutes les 20 s, et suspendue après une déconnexion volontaire.
let reconnectPaused = false;
let lastReconnect = 0;
async function reconnectWireless() {
  const s = getSettings();
  if (reconnectPaused || !s.wirelessAutoReconnect || s.wirelessDevices.length === 0) return false;
  if (Date.now() - lastReconnect < 20000) return false;
  lastReconnect = Date.now();
  const services = (await mdnsServices().catch(() => [])).filter((x) => x.type === MDNS_CONNECT || x.type === MDNS_LEGACY);
  for (const d of s.wirelessDevices) {
    const service = d.name && services.find((x) => mdnsBaseName(x.name) === d.name);
    const target = service?.address || d.address;
    if (!target) continue;
    const res = await connectDevice(target, { name: d.name, quiet: true }).catch(() => null);
    if (res?.success) return true;
  }
  return false;
}

export async function pairDevice({ address, code } = {}) {
  const value = String(address || '').trim();
  const pairing = String(code || '').trim();
  if (!deviceAddressValid(value)) return { success: false, error: 'adresse invalide' };
  if (!/^\d{4,8}$/.test(pairing)) return { success: false, error: 'code d\'appairage invalide' };
  const out = await adb(null, ['pair', value, pairing], { timeout: 30000 });
  const text = `${out.stdout}${out.stderr}`.trim();
  const ok = out.ok && /successfully paired/i.test(text);
  if (!ok) return { success: false, output: text };
  // Associé : on se connecte tout de suite au service de connexion du même
  // hôte (son port diffère de celui de l'association).
  const host = value.replace(/:\d+$/, '');
  for (let i = 0; i < 10; i++) {
    const devices = parseAdbDevices((await adb(null, ['devices'], { timeout: 10000 })).stdout);
    const auto = devices.find((d) => d.state === 'device' && d.wireless && d.serial.startsWith(`${host}:`));
    if (auto) {
      reconnectPaused = false;
      setSettings({ serial: auto.serial });
      await rememberConnected(auto.serial, auto.serial);
      return { success: true, connected: true, serial: auto.serial, output: text };
    }
    const service = (await mdnsServices()).find((x) => x.type === MDNS_CONNECT && x.host === host);
    if (service) {
      const res = await connectDevice(service.address, { name: service.name });
      if (res.success) return { ...res, connected: true };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { success: true, connected: false, output: text };
}

export async function disconnectDevice(serial) {
  const value = String(serial || '').trim();
  if (!value) return { success: false, error: 'aucun appareil' };
  // Déconnexion voulue : pas de reconnexion automatique dans la foulée.
  reconnectPaused = true;
  if (/:\d+$/.test(value) || /\._adb-tls-connect\._tcp/.test(value)) await adb(null, ['disconnect', value], { timeout: 15000 });
  else await deviceShell(value, 'echo disconnect', { timeout: 8000 });
  if (getSettings().serial === value) setSettings({ serial: null });
  return { success: true };
}

// --- Applications -----------------------------------------------------------

const appsCache = new Map(); // serial → { apps, at }

function guessName(pkg) {
  const last = String(pkg).split('.').filter(Boolean).pop() || pkg;
  return last
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

export async function listApps({ serial, refresh = false } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil sélectionné' };
  const cached = appsCache.get(serial);
  if (!refresh && cached && Date.now() - cached.at < 10 * 60 * 1000) {
    return { success: true, apps: cached.apps, cached: true };
  }
  if (!refresh) {
    try {
      const disk = JSON.parse(fs.readFileSync(appsCacheFile(serial), 'utf8'));
      if (Array.isArray(disk.apps) && Date.now() - Number(disk.at || 0) < 24 * 60 * 60 * 1000) {
        appsCache.set(serial, { apps: disk.apps, at: Number(disk.at) });
        return { success: true, apps: disk.apps, cached: true };
      }
    } catch {
      /* pas de cache disque */
    }
  }

  const engine = await resolveEngine();
  if (engine && scrcpyCapabilities(engine.version).listApps && !engine.outdated) {
    const args = ['--serial', serial, '--list-apps'];
    const out = await run(engine.path, args, { timeout: 150000 });
    const apps = parseScrcpyApps(`${out.stdout}\n${out.stderr}`);
    if (apps.length) {
      const sorted = apps.sort((a, b) => (a.system === b.system ? a.name.localeCompare(b.name, 'fr') : a.system ? 1 : -1));
      appsCache.set(serial, { apps: sorted, at: Date.now() });
      try {
        ensureDir(phoneRoot());
        fs.writeFileSync(appsCacheFile(serial), JSON.stringify({ at: Date.now(), apps: sorted }));
      } catch {
        /* cache disque facultatif */
      }
      return { success: true, apps: sorted, cached: false };
    }
  }

  // Repli sans scrcpy : les noms localisés n'existent pas dans `pm`, on
  // fabrique un libellé lisible depuis le dernier segment du paquet.
  //
  // `--user 0` n'est pas décoratif : sur un appareil avec un profil
  // professionnel (utilisateur secondaire), un `pm list packages` sans
  // utilisateur échoue avec « Shell does not have permission to access user
  // 150 ». On essaie donc l'utilisateur principal d'abord, puis `cmd package`,
  // puis la forme historique.
  const userOnly = getSettings().showSystemApps ? '' : '-3';
  const attempts = [
    `pm list packages --user 0 ${userOnly}`.trim(),
    `cmd package list packages --user 0 ${userOnly}`.trim(),
    `pm list packages ${userOnly}`.trim(),
  ];
  const apps = [];
  const seen = new Set();
  let lastError = '';
  for (const command of attempts) {
    const out = await deviceShell(serial, command, { timeout: 30000 });
    if (!out.ok) {
      lastError = out.stderr || out.stdout || 'adb a échoué';
      continue;
    }
    for (const line of out.stdout.split('\n')) {
      const m = /^package:(.+)$/.exec(line.trim());
      if (!m) continue;
      const pkg = m[1].trim();
      if (!packageValid(pkg) || seen.has(pkg)) continue;
      seen.add(pkg);
      apps.push({ package: pkg, name: guessName(pkg), system: false });
    }
    if (apps.length) break;
    lastError = out.stderr || 'aucune application listée';
  }
  if (!apps.length) {
    if (/permission|user \d+/i.test(lastError)) {
      lastError =
        "Le téléphone refuse la liste des applications (utilisateur ou profil restreint). " +
        "Déverrouillez le téléphone, puis installez le moteur scrcpy depuis les réglages.";
    }
    return { success: false, error: lastError || 'impossible de lister les applications' };
  }
  apps.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  appsCache.set(serial, { apps, at: Date.now() });
  return { success: true, apps, cached: false, fallback: true };
}

const iconStores = new Map();
function iconStore(serial) {
  let store = iconStores.get(serial);
  if (!store) {
    store = new IconStore({
      adbPath: adbPath(),
      serial,
      dir: path.join(iconsRoot(), sanitize(serial)),
    });
    iconStores.set(serial, store);
  }
  return store;
}

export async function getIcon({ serial, package: pkg } = {}) {
  if (!serial || !packageValid(pkg)) return { success: false, error: 'paquet invalide' };
  try {
    const icon = await iconStore(serial).icon(pkg);
    if (!icon) return { success: true, icon: null };
    return { success: true, icon: `data:${icon.mime};base64,${icon.data}` };
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
}

export function clearIconCache(serial) {
  const store = iconStores.get(serial);
  if (store) store.clear();
  appsCache.delete(serial);
  try {
    fs.rmSync(appsCacheFile(serial), { force: true });
  } catch {
    /* déjà absent */
  }
}

export async function launchApp({ serial, package: pkg } = {}) {
  if (!serial || !packageValid(pkg)) return { success: false, error: 'paquet invalide' };
  // La commande `monkey` est le moyen le plus portable de lancer une
  // application sans connaître son activité. Si elle échoue, `am start` avec
  // l'activité résolue prend le relais.
  const monkey = await deviceShell(
    serial,
    `monkey --user 0 -p ${pkg} -c android.intent.category.LAUNCHER 1`,
    { timeout: 15000 }
  );
  if (monkey.ok && !/No activities found|monkey aborted/i.test(`${monkey.stdout}${monkey.stderr}`)) {
    return { success: true };
  }
  const resolved = await deviceShell(serial, `cmd package resolve-activity --brief --user 0 -c android.intent.category.LAUNCHER ${pkg}`, { timeout: 10000 });
  const component = resolved.stdout.split('\n').map((l) => l.trim()).filter((l) => l.includes('/')).pop();
  if (!component) return { success: false, error: `${pkg} ne se lance pas` };
  const started = await deviceShell(serial, `am start --user 0 -n ${component}`, { timeout: 15000 });
  if (!started.ok || /Error|Exception/i.test(started.stdout)) {
    return { success: false, error: `${pkg} ne se lance pas` };
  }
  return { success: true };
}

// Adresse tapée dans la recherche : elle s'ouvre SUR le téléphone (le geste
// attendu quand on a le hub sous les yeux et le mobile à portée de main).
export async function openUrlOnDevice({ serial, url } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil' };
  const value = String(url || '').trim();
  if (!/^https?:\/\/\S+$/i.test(value)) return { success: false, error: 'adresse invalide' };
  const out = await deviceShell(serial, `am start --user 0 -a android.intent.action.VIEW -d ${encodeInputText(value)}`, {
    timeout: 15000,
  });
  const ok = out.ok && !/Error|Exception/i.test(out.stdout);
  return { success: ok, error: ok ? undefined : 'le téléphone a refusé d\'ouvrir ce lien' };
}

// --- Notifications ----------------------------------------------------------

// Les clés seules : le dump complet pèse plus d'un mégaoctet et coûte ~0,3 s,
// alors que cette liste tient en quelques centaines d'octets. Le sondage
// régulier passe par ici et ne demande le détail que si l'ensemble a bougé.
export async function listNotificationKeys({ serial } = {}) {
  if (!serial) return [];
  const out = await deviceShell(serial, 'cmd notification list', { timeout: 8000 });
  if (!out.ok) return [];
  return out.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes('|'));
}

// Nom lisible d'une application, SANS appeler le téléphone : seulement si
// l'inventaire est déjà en mémoire. Un appel qui sonne ne doit pas attendre un
// `scrcpy --list-apps` (plusieurs secondes).
function cachedAppName(serial, pkg) {
  const apps = appsCache.get(serial)?.apps;
  if (!Array.isArray(apps)) return '';
  return apps.find((app) => app.package === pkg)?.name || '';
}

// Numéro → nom de contact. Un appel qui sonne produit plusieurs sondages : le
// cache évite de relancer `content query` à chaque tour.
const contactNames = new Map();

async function lookupContactName(serial, number) {
  const command = contactLookupCommand(number);
  if (!command) return null;
  const cacheKey = `${serial}|${number}`;
  if (contactNames.has(cacheKey)) return contactNames.get(cacheKey);
  const out = await deviceShell(serial, command, { timeout: 8000 });
  const name = out.ok ? parseContactLookup(out.stdout) : null;
  if (contactNames.size > 200) contactNames.clear();
  contactNames.set(cacheKey, name);
  return name;
}

// « Qui appelle ? » — l'information que la notification ne donne pas toujours.
//
// Beaucoup de dialers titrent « Appel entrant » et laissent l'identité dans un
// extra (`android.people`), voire nulle part. On complète donc : numéro de la
// notification, sinon celui de la radio, puis recherche inverse dans les
// contacts du téléphone. Tout échec est silencieux : on rend l'item tel quel,
// l'interface sait afficher un appelant inconnu.
async function resolveCallIdentity(serial, item) {
  try {
    const described = describeCallNotification(item, cachedAppName(serial, item.package));
    const appName = cachedAppName(serial, item.package);
    const number =
      described.number ||
      (described.named
        ? null
        : parseIncomingCallNumber(
            (await deviceShell(serial, 'dumpsys telephony.registry', { timeout: 8000 })).stdout
          ));
    const callerName = described.named ? null : number ? await lookupContactName(serial, number) : null;
    if (!number && !callerName && !appName) return item;
    return {
      ...item,
      ...(appName ? { appName } : {}),
      ...(number ? { callNumber: number } : {}),
      ...(callerName ? { callerName } : {}),
    };
  } catch {
    return item;
  }
}

export async function listNotifications({ serial } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil', items: [] };
  const out = await deviceShell(serial, 'dumpsys notification --noredact', { timeout: 20000 });
  if (!out.ok) {
    return { success: false, error: 'notifications illisibles sur cet appareil', items: [] };
  }
  try {
    const items = parseAndroidNotifications(out.stdout);
    // Seuls les appels sont enrichis (il n'y en a qu'un ou deux à la fois) :
    // les autres notifications portent déjà leur titre.
    const resolved = await Promise.all(
      items.map((item) => (item.category === 'call' ? resolveCallIdentity(serial, item) : item))
    );
    return { success: true, items: resolved };
  } catch (err) {
    return { success: false, error: String(err.message || err), items: [] };
  }
}

export async function dismissNotification({ serial, key } = {}) {
  const value = String(key || '').trim();
  if (!serial || !value) return { success: false, error: 'notification inconnue' };
  const out = await deviceShell(serial, notificationSnoozeCommand(value), { timeout: 10000 });
  const ok = out.ok && /snooz/i.test(`${out.stdout}${out.stderr}`);
  return { success: ok, error: ok ? undefined : 'le téléphone a refusé d\'écarter la notification' };
}

export async function dismissNotifications({ serial, keys } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil', count: 0 };
  const list = [...new Set((Array.isArray(keys) ? keys : []).map((key) => String(key)))];
  const dismissedKeys = [];
  for (const key of list) {
    const res = await dismissNotification({ serial, key });
    if (res.success) dismissedKeys.push(key);
  }
  const success = dismissedKeys.length === list.length;
  return {
    success,
    count: dismissedKeys.length,
    dismissedKeys,
    ...(success ? {} : { error: 'Certaines notifications n’ont pas pu être écartées.' }),
  };
}

// --- Envoi de fichiers ------------------------------------------------------

// Aplatit la sélection en fichiers à pousser. Un fichier donne une entrée ; un
// DOSSIER donne les siennes, chemin relatif compris — c'est ce qui permet de
// recréer l'arborescence sur le téléphone au lieu de déverser cinquante
// fichiers en vrac dans les téléchargements.
//
// Les liens symboliques ne sont pas suivis : un lien qui pointe vers un parent
// ferait tourner la descente en rond, et un lien vers `/` enverrait le disque.
function collectPushEntries(paths) {
  const entries = [];
  const skipped = [];
  let bytes = 0;
  let truncated = false;

  const walk = (localPath, relative) => {
    if (truncated) return;
    let stat = null;
    try {
      stat = fs.lstatSync(localPath);
    } catch {
      skipped.push(relative || path.basename(localPath));
      return;
    }
    if (stat.isSymbolicLink()) {
      skipped.push(relative);
      return;
    }
    if (stat.isDirectory()) {
      let children = [];
      try {
        children = fs.readdirSync(localPath);
      } catch {
        skipped.push(relative);
        return;
      }
      // Un dossier vide ne crée rien sur le téléphone : il n'y a pas de
      // fichier à y pousser, et `adb push` ne sait pas créer un vide.
      for (const child of children.sort()) {
        walk(path.join(localPath, child), `${relative}/${child}`);
      }
      return;
    }
    if (!stat.isFile()) {
      skipped.push(relative);
      return;
    }
    if (entries.length >= MAX_PUSH_FILES || bytes + stat.size > MAX_PUSH_BYTES) {
      truncated = true;
      return;
    }
    const remote = phoneRemoteRelativePath(relative);
    if (!remote) {
      skipped.push(relative);
      return;
    }
    bytes += stat.size;
    entries.push({ local: localPath, remote, name: relative, bytes: stat.size });
  };

  for (const localPath of paths) walk(localPath, path.basename(localPath));
  return { entries, skipped, bytes, truncated };
}

// `adb push` vers le dossier des téléchargements du téléphone. Les chemins
// locaux viennent d'un sélecteur de fichiers du système (jamais d'une page),
// et chaque segment du nom distant est assaini : il sert de chemin sur
// l'appareil.
export async function pushFiles({ serial, paths, remoteDir } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil', sent: [] };
  // Dossier d'arrivée : celui affiché dans l'onglet Fichiers (glisser-déposer),
  // sinon les téléchargements du téléphone. Toujours dans le stockage partagé.
  const baseDir = remoteDir ? String(remoteDir).replace(/\/+$/, '') : PHONE_PUSH_DIR;
  if (!phoneFsPathValid(baseDir)) return { success: false, error: 'dossier du téléphone non autorisé', sent: [] };
  const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && p);
  if (!list.length) return { success: false, error: 'aucun fichier', sent: [] };

  const { entries, skipped, truncated } = collectPushEntries(list);
  if (!entries.length) {
    return {
      success: false,
      error: truncated
        ? `sélection trop grosse (${MAX_PUSH_FILES} fichiers ou 4 Go au plus)`
        : 'aucun fichier à envoyer',
      sent: [],
      failed: skipped,
    };
  }

  // Les dossiers d'abord, en UNE commande : `adb push` échoue sur un chemin
  // dont le parent n'existe pas, et un `mkdir -p` par fichier coûterait un
  // aller-retour adb pour rien.
  const remoteDirs = [
    ...new Set(
      entries
        .map((entry) => path.posix.dirname(`${baseDir}/${entry.remote}`))
        .filter((dir) => dir !== baseDir)
    ),
  ];
  if (remoteDirs.length) {
    const quoted = remoteDirs.map((dir) => shQuote(dir)).join(' ');
    await deviceShell(serial, `mkdir -p ${quoted}`, { timeout: 60000 });
  }

  const sent = [];
  const failed = [...skipped];
  for (const entry of entries) {
    const target = `${baseDir}/${entry.remote}`;
    const out = await adb(serial, ['push', entry.local, target], { timeout: 10 * 60 * 1000 });
    const text = `${out.stdout}${out.stderr}`;
    if (out.ok && !/error|failed|no such file|permission denied/i.test(text)) {
      sent.push({ name: entry.name, target, bytes: entry.bytes });
    } else {
      failed.push(entry.name);
    }
  }

  const tooMany = truncated
    ? `Sélection tronquée à ${MAX_PUSH_FILES} fichiers (ou 4 Go).`
    : '';
  const notSent = failed.length
    ? `Non transféré${failed.length > 1 ? 's' : ''} : ${failed.slice(0, 5).join(', ')}${failed.length > 5 ? `… (+${failed.length - 5})` : ''}`
    : '';
  const error = [notSent, tooMany].filter(Boolean).join(' ');
  return {
    success: sent.length > 0 && !failed.length && !truncated,
    sent,
    failed,
    truncated,
    directory: baseDir,
    ...(error ? { error } : {}),
  };
}

// --- Journal d'appels -------------------------------------------------------

// Les appels récents du téléphone. Le journal Android porte déjà le nom du
// contact (`name`) quand il était connu au moment de l'appel ; sinon, on fait
// la recherche inverse — c'est exactement ce dont un appel manqué a besoin.
export async function listCallLog({ serial, limit } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil', entries: [] };
  const out = await deviceShell(serial, callLogCommand(limit), { timeout: 12000 });
  if (!out.ok) {
    return { success: false, error: 'journal d\'appels illisible sur cet appareil', entries: [] };
  }
  try {
    const entries = parseCallLog(out.stdout);
    const resolved = await Promise.all(
      entries.map(async (entry) => {
        if (entry.name || !entry.number) return entry;
        const name = await lookupContactName(serial, entry.number).catch(() => null);
        return name ? { ...entry, name } : entry;
      })
    );
    return { success: true, entries: resolved };
  } catch (err) {
    return { success: false, error: String(err.message || err), entries: [] };
  }
}

// Rappeler. `mode: 'dial'` (défaut) ouvre le clavier du téléphone avec le
// numéro prêt ; `mode: 'call'` lance l'appel. Le numéro est assaini AVANT de
// toucher à la ligne de commande.
export async function placeCall({ serial, number, mode } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil' };
  const safe = sanitizePhoneNumber(number);
  if (!safe) return { success: false, error: 'numéro inutilisable' };
  const command = dialCommand(safe, mode === 'call' ? 'call' : 'dial');
  const out = await deviceShell(serial, command, { timeout: 12000 });
  const text = `${out.stdout}${out.stderr}`;
  const ok = out.ok && !/Error|Exception|Permission Denial/i.test(text);
  return {
    success: ok,
    number: safe,
    mode: mode === 'call' ? 'call' : 'dial',
    error: ok ? undefined : 'le téléphone a refusé de composer ce numéro',
  };
}

// Réveille l'écran et ouvre le volet des notifications SUR le téléphone :
// l'utilisateur voit la notification dans son contexte, avec ses actions.
export async function expandNotificationShade({ serial } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil' };
  const out = await deviceShell(serial, 'cmd statusbar expand-notifications', { timeout: 8000 });
  return { success: out.ok };
}

// --- Capture et entrée ------------------------------------------------------

export async function captureScreen({ serial, maxWidth, displayId } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil' };
  const display = Number(displayId);
  const screencap = Number.isInteger(display) && display >= 0 ? `screencap -p -d ${display}` : 'screencap -p';
  const out = await adb(serial, ['exec-out', screencap], {
    timeout: 20000,
    encoding: 'buffer',
  });
  if (!out.ok || !out.stdout || !out.stdout.length) {
    return { success: false, error: 'capture d\'écran impossible' };
  }
  const raw = Buffer.from(out.stdout);
  const size = pngSize(raw);
  if (!size) return { success: false, error: 'capture illisible' };

  // Chemin RAPIDE : l'image demandée est au moins aussi large que l'écran du
  // téléphone. On transmet alors le PNG tel qu'adb l'a produit. Décoder puis
  // ré-encoder en PNG (nativeImage.toDataURL) coûtait l'essentiel du temps
  // d'une capture (~100 ms sur un écran 1080p) pour un résultat identique.
  // Le renderer réduit lui-même à l'affichage, sans perte.
  const target = scaledSize(size.width, size.height, maxWidth || 540);
  if (target.width === size.width) {
    return {
      success: true,
      dataUrl: `data:image/png;base64,${raw.toString('base64')}`,
      width: size.width,
      height: size.height,
      deviceWidth: size.width,
      deviceHeight: size.height,
      passthrough: true,
    };
  }

  // Chemin RÉDUIT : la fenêtre d'Orbit est plus étroite que le téléphone. On
  // décode une seule fois et on ne ré-encode QUE l'image réduite.
  let image = nativeImage.createFromBuffer(raw);
  if (image.isEmpty()) return { success: false, error: 'capture illisible' };
  image = image.resize({ width: target.width, quality: 'good' });
  const finalSize = image.getSize();
  return {
    success: true,
    dataUrl: image.toDataURL(),
    // `width`/`height` : dimensions de l'image envoyée. `deviceWidth`/
    // `deviceHeight` : dimensions réelles de l'écran, indispensables pour
    // convertir un clic sur l'aperçu (souvent réduit) en coordonnées de l'adb.
    width: finalSize.width,
    height: finalSize.height,
    deviceWidth: size.width,
    deviceHeight: size.height,
  };
}

const ALLOWED_KEYS = {
  back: 4,
  call: 5,
  end_call: 6,
  home: 3,
  recents: 187,
  power: 26,
  wakeup: 224,
  volume_up: 24,
  volume_down: 25,
  enter: 66,
  menu: 82,
  camera: 27,
  play_pause: 85,
  mute: 164,
  // Navigation clavier : les flèches du clavier d'Orbit pilotent l'app ouverte
  // sur l'écran virtuel, comme sur un vrai bureau.
  dpad_up: 19,
  dpad_down: 20,
  dpad_left: 21,
  dpad_right: 22,
  backspace: 67,
  delete: 112,
  tab: 61,
  page_up: 92,
  page_down: 93,
  move_home: 122,
  move_end: 123,
  space: 62,
};

// Sur un écran virtuel, les gestes doivent viser CE display : sans `-d`, ils
// partent sur l'écran principal du téléphone (l'app ne réagit pas).
function inputCommand(displayId, tail) {
  const display = Number(displayId);
  const prefix = Number.isInteger(display) && display >= 0 ? `-d ${display} ` : '';
  return `input ${prefix}${tail}`;
}

export async function sendKey({ serial, key, displayId } = {}) {
  const code = ALLOWED_KEYS[String(key || '').toLowerCase()];
  if (!serial || code === undefined) return { success: false, error: 'touche inconnue' };
  const out = await deviceShell(serial, inputCommand(displayId, `keyevent ${code}`), { timeout: 8000 });
  return { success: out.ok };
}

export async function sendTap({ serial, x, y, displayId } = {}) {
  const px = Math.max(0, Math.round(Number(x) || 0));
  const py = Math.max(0, Math.round(Number(y) || 0));
  if (!serial) return { success: false, error: 'aucun appareil' };
  const out = await deviceShell(serial, inputCommand(displayId, `tap ${px} ${py}`), { timeout: 8000 });
  return { success: out.ok };
}

export async function sendSwipe({ serial, x1, y1, x2, y2, duration, displayId } = {}) {
  const args = [x1, y1, x2, y2, duration || 220].map((v) => Math.max(0, Math.round(Number(v) || 0)));
  if (!serial) return { success: false, error: 'aucun appareil' };
  const out = await deviceShell(serial, inputCommand(displayId, `swipe ${args.join(' ')}`), { timeout: 10000 });
  return { success: out.ok };
}

export async function sendText({ serial, text, displayId } = {}) {
  const value = String(text || '');
  if (!serial || !value) return { success: false, error: 'texte vide' };
  if (value.length > 500) return { success: false, error: 'texte trop long (500 caractères max)' };
  const out = await deviceShell(serial, inputCommand(displayId, `text ${encodeInputText(value)}`), {
    timeout: 10000,
  });
  return { success: out.ok };
}

// --- Fenêtres d'applications Android ---------------------------------------
//
// Chaque app a un écran virtuel et une fenêtre scrcpy native, comme dans Aura.
// scrcpy transporte directement la vidéo et le clavier ; Orbit ne prend plus
// de captures périodiques pour simuler la fenêtre.
const appSessions = new Map();

function appSessionKey(serial, pkg) {
  return `${serial}\n${pkg}`;
}

export function stopAppSession({ serial, package: pkg } = {}) {
  const targets = [...appSessions.entries()].filter(([, session]) =>
    (!serial || session.serial === serial) && (!pkg || session.package === pkg)
  );
  for (const [key, session] of targets) {
    appSessions.delete(key);
    if (session.child && session.child.exitCode === null) {
      try {
        session.child.kill('SIGTERM');
      } catch {
        /* déjà fermé */
      }
    }
  }
  return { success: true, closed: targets.length };
}

export function appSessionStatus() {
  return {
    running: appSessions.size > 0,
    sessions: [...appSessions.values()].map(({ child: _child, ...session }) => session),
  };
}

export async function startAppSession({ serial, package: pkg, name } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil' };
  if (!packageValid(pkg)) return { success: false, error: 'paquet invalide' };
  const engine = await resolveEngine();
  if (!engine) {
    return { success: false, error: "scrcpy n'est pas installé", fallback: true };
  }
  if (!scrcpyCapabilities(engine.version).virtualDisplay) {
    return {
      success: false,
      error: 'écrans virtuels : scrcpy 3.0+ requis',
      fallback: true,
    };
  }
  const key = appSessionKey(serial, pkg);
  const existing = appSessions.get(key);
  if (existing && existing.child.exitCode === null) {
    return { success: true, alreadyRunning: true, package: pkg };
  }

  const settings = getSettings();
  const landscape = settings.appDisplayOrientation === 'landscape';
  const baseWidth = landscape
    ? Math.max(settings.appDisplayWidth, settings.appDisplayHeight)
    : Math.min(settings.appDisplayWidth, settings.appDisplayHeight);
  const baseHeight = landscape
    ? Math.min(settings.appDisplayWidth, settings.appDisplayHeight)
    : Math.max(settings.appDisplayWidth, settings.appDisplayHeight);
  const caps = scrcpyCapabilities(engine.version);
  const mirrorHasAudio = !!(mirrorChild && mirrorChild.exitCode === null && mirrorAudioActive);
  const anotherAppHasAudio = [...appSessions.values()].some(
    (session) => session.package !== pkg && session.audio && session.child.exitCode === null
  );
  const appHasAudio = settings.mirrorAudio && !mirrorHasAudio && !anotherAppHasAudio && caps.audio;
  const work = screen.getPrimaryDisplay().workAreaSize;
  const scale = settings.appWindowScale / 100;
  const fit = Math.min(1, (work.width * scale) / baseWidth, (work.height * scale) / baseHeight);
  const followsWindow = settings.appFollowWindow && caps.flexDisplay;
  let width = baseWidth;
  let height = baseHeight;
  let dpi = settings.appDisplayDpi;
  if (followsWindow) {
    // Réduire l'écran et sa densité ensemble garde les mêmes dp : Android voit
    // la même interface tablette, rendue dans une fenêtre plus petite. Ensuite
    // flex-display suit aussi les redimensionnements faits par l'utilisateur.
    const factor = Math.max(360 / Math.min(baseWidth, baseHeight), fit);
    const even = (value) => Math.max(2, Math.round((value * factor) / 2) * 2);
    width = even(baseWidth);
    height = even(baseHeight);
    dpi = Math.max(72, Math.round(settings.appDisplayDpi * factor));
  }
  const args = [
    '--serial',
    serial,
    `--new-display=${width}x${height}/${dpi}`,
    `--start-app=${pkg}`,
    '--video-codec=h264',
    `--max-fps=${Math.min(60, settings.mirrorFps)}`,
    `--video-bit-rate=${settings.mirrorBitrate}`,
    `--window-title=${String(name || pkg).slice(0, 100)}`,
  ];
  if (!appHasAudio) args.push('--no-audio');
  else args.push('--require-audio');
  if (followsWindow) {
    args.push('--flex-display');
  } else if (fit < 0.98) {
    if (width / work.width > height / work.height) {
      args.push(`--window-width=${Math.max(360, Math.round(width * fit))}`);
    } else {
      args.push(`--window-height=${Math.max(360, Math.round(height * fit))}`);
    }
  }
  const child = spawn(engine.path, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv(),
    detached: false,
  });

  let launchError = '';
  const started = await new Promise((resolve) => {
    let output = '';
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      launchError = "scrcpy n'a ouvert aucune fenêtre dans le délai prévu.";
      finish(null);
    }, 45000);
    const onData = (chunk) => {
      output = (output + chunk).slice(-8000);
      const match = /\(id=(\d+)\)/.exec(output);
      if (match) finish(Number(match[1]));
      // L'écran existe mais l'app n'a pas démarré : autant le dire tout de
      // suite et laisser l'interface basculer sur l'écran principal, plutôt
      // que d'afficher un écran virtuel noir.
      if (/Activity not started|Unable to resolve|does not exist/i.test(output)) {
        launchError = output.slice(-1200).trim();
        finish(null);
      }
    };
    child.stdout?.setEncoding?.('utf8');
    child.stderr?.setEncoding?.('utf8');
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) => {
      launchError = err.message;
      finish(null);
    });
    child.on('exit', (code) => {
      if (!launchError) launchError = `scrcpy s'est arrêté (code ${code}). ${output.slice(-1200).trim()}`;
      finish(null);
    });
  });

  if (started === null || child.exitCode !== null) {
    try {
      child.kill();
    } catch {
      /* déjà mort */
    }
    return {
      success: false,
      error: launchError || "écran virtuel refusé par l'appareil (Android 11+ et écran déverrouillé requis)",
    };
  }

  // scrcpy garde la fenêtre et le flux vidéo natifs. Orbit ne capture plus
  // l'écran en boucle et chaque app reste indépendante du miroir.
  child.stdout?.resume?.();
  child.stderr?.resume?.();
  const session = {
    child,
    serial,
    package: pkg,
    name: String(name || pkg).slice(0, 100),
    displayId: started,
    width,
    height,
    startedAt: Date.now(),
    audio: appHasAudio,
  };
  appSessions.set(key, session);
  child.on('exit', () => {
    if (appSessions.get(key)?.child === child) appSessions.delete(key);
    broadcast('phone:app-stopped', { serial, package: pkg });
  });
  child.on('error', (err) => {
    broadcast('phone:app-stopped', { serial, package: pkg, error: err.message });
  });
  return { success: true, displayId: started, width, height, package: pkg };
}

// --- Miroir (fenêtre scrcpy dédiée) ----------------------------------------

let mirrorChild = null;
let mirrorSerial = null;
let mirrorAudioActive = false;

export function mirrorStatus() {
  return {
    running: !!(mirrorChild && !mirrorChild.killed && mirrorChild.exitCode === null),
    serial: mirrorSerial,
  };
}

export async function startMirror({ serial, title, package: pkg } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil' };
  const engine = await resolveEngine();
  if (!engine) {
    return { success: false, error: "scrcpy n'est pas installé. Installez le moteur depuis les réglages." };
  }
  stopMirror();
  const settings = getSettings();
  const appOwnsAudio = [...appSessions.values()].some((session) => session.audio && session.child.exitCode === null);
  const mirrorSettings = appOwnsAudio ? { ...settings, mirrorAudio: false } : settings;
  mirrorAudioActive = !!mirrorSettings.mirrorAudio;
  const args = buildMirrorArgs({ serial, title: title || 'Téléphone', packageName: pkg, settings: mirrorSettings });
  // Une 1.25 système ne connaît pas `--no-audio` : elle refuserait de démarrer.
  if (!scrcpyCapabilities(engine.version).audio) {
    const i = args.indexOf('--no-audio');
    if (i >= 0) args.splice(i, 1);
  } else if (settings.mirrorAudio && !appOwnsAudio) {
    args.push('--require-audio');
  }
  const child = spawn(engine.path, args, {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: childEnv(),
    detached: false,
  });
  mirrorChild = child;
  mirrorSerial = serial;
  child.stderr?.setEncoding?.('utf8');
  let tail = '';
  child.stderr?.on('data', (chunk) => {
    tail = (tail + chunk).slice(-2000);
  });
  child.on('exit', (code) => {
    if (mirrorChild === child) {
      mirrorChild = null;
      mirrorSerial = null;
      mirrorAudioActive = false;
    }
    broadcast('phone:mirror-stopped', { serial, code, detail: tail.trim() });
  });
  child.on('error', (err) => {
    broadcast('phone:mirror-stopped', { serial, code: -1, detail: err.message });
  });
  if (settings.mirrorAudio && !appOwnsAudio && scrcpyCapabilities(engine.version).audio) {
    const earlyExit = await new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), 1500);
      child.once('exit', (code) => finish(code));
      child.once('error', () => finish(-1));
    });
    if (earlyExit !== null) {
      return { success: false, error: `scrcpy n'a pas pu transmettre le son (Android 11+ requis). ${tail.trim()}` };
    }
  }
  return { success: true, audio: settings.mirrorAudio && !appOwnsAudio };
}

export function stopMirror() {
  if (mirrorChild && mirrorChild.exitCode === null) {
    try {
      mirrorChild.kill();
    } catch {
      /* déjà mort */
    }
  }
  mirrorChild = null;
  mirrorSerial = null;
  mirrorAudioActive = false;
  return { success: true };
}

export function cleanup() {
  stopMirror();
  stopAppSession();
}

// --- Sources des widgets du bureau -----------------------------------------

// Agenda du téléphone. Le fournisseur de contenu exige la permission de
// lecture, que le shell adb possède ; une erreur ici n'est donc pas un refus
// mais un agenda absent (appareil sans application d'agenda).
export async function listCalendarEvents({ serial, from, limit } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil', events: [] };
  const out = await deviceShell(serial, calendarQueryCommand({ from, limit }), { timeout: 20000 });
  if (!out.ok) return { success: false, error: 'agenda illisible sur cet appareil', events: [] };
  return { success: true, events: parseCalendarEvents(out.stdout) };
}

export async function readMediaSession({ serial } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil', media: null };
  const out = await deviceShell(serial, MEDIA_SESSION_COMMAND, { timeout: 12000 });
  if (!out.ok) return { success: false, error: 'sessions média illisibles', media: null };
  return { success: true, media: parseMediaSession(out.stdout) };
}

export async function sendMediaKey({ serial, action } = {}) {
  const command = mediaKeyCommand(action);
  if (!serial || !command) return { success: false, error: 'commande média inconnue' };
  const out = await deviceShell(serial, command, { timeout: 10000 });
  return { success: out.ok };
}

export async function readStorage({ serial } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil', storage: null };
  const out = await deviceShell(serial, STORAGE_COMMAND, { timeout: 10000 });
  if (!out.ok) return { success: false, error: 'stockage illisible', storage: null };
  const storage = parseStorage(out.stdout);
  return storage ? { success: true, storage } : { success: false, error: 'stockage illisible', storage: null };
}


// --- Fichiers : téléphone → ordinateur -----------------------------------------

// Contenu d'un dossier du stockage partagé. `find … -exec stat` plutôt que
// `ls` : sortie stable, noms avec espaces/accents intacts, fichiers cachés
// inclus, et pas de « * » littéral dans un dossier vide.
export async function listPhoneDir({ serial, path: dir = PHONE_FS_ROOT } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil' };
  const target = String(dir || PHONE_FS_ROOT).replace(/\/+$/, '') || PHONE_FS_ROOT;
  if (!phoneFsPathValid(target)) return { success: false, error: 'dossier non autorisé' };
  const cmd = `find ${shQuote(target)}/ -mindepth 1 -maxdepth 1 -exec stat -c '%F|%s|%Y|%n' {} + 2>/dev/null`;
  const out = await deviceShell(serial, cmd, { timeout: 30000 });
  if (!out.ok && !out.stdout) return { success: false, error: (out.stderr || 'lecture impossible').slice(0, 200) };
  // `find` sur « dossier/ » renvoie « dossier//nom » sur certaines versions.
  const listing = out.stdout.replace(/\/\/+/g, '/');
  return { success: true, path: target, entries: parsePhoneListing(listing, target) };
}

// Nom sûr pour tous les systèmes (Windows refuse : \\ / : * ? " < > |).
function localSafeName(remote) {
  return (
    [...path.posix.basename(remote)].map((ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? '_' : ch)).join('') ||
    'fichier'
  );
}

// `adb pull` : le chemin distant est un ARGUMENT d'adb (aucun shell), validé
// quand même. Un dossier est copié avec son contenu. Les noms existants ne
// sont pas écrasés : « nom (2).ext ».
export async function pullFromPhone({ serial, paths, dest } = {}) {
  if (!serial) return { success: false, error: 'aucun appareil' };
  const list = (Array.isArray(paths) ? paths : []).filter(phoneFsPathValid).slice(0, 500);
  if (!list.length) return { success: false, error: 'aucun fichier valide' };
  if (!dest || !fs.existsSync(dest)) return { success: false, error: 'dossier de destination introuvable' };
  const received = [];
  const failed = [];
  for (const remote of list) {
    const base = localSafeName(remote);
    let local = path.join(dest, base);
    for (let i = 2; fs.existsSync(local) && i < 1000; i++) {
      const ext = path.extname(base);
      local = path.join(dest, `${path.basename(base, ext)} (${i})${ext}`);
    }
    const out = await adb(serial, ['pull', '-a', remote, local], { timeout: 60 * 60 * 1000 });
    const text = `${out.stdout}${out.stderr}`;
    if (out.ok && fs.existsSync(local) && !/error|failed|does not exist|permission denied/i.test(text)) received.push(local);
    else failed.push(path.posix.basename(remote));
  }
  return {
    success: received.length > 0 && failed.length === 0,
    received,
    failed,
    error: failed.length ? `Non récupéré${failed.length > 1 ? 's' : ''} : ${failed.slice(0, 5).join(', ')}` : undefined,
  };
}


// --- Fichiers du téléphone ouverts ou glissés sur l'ordinateur ----------------
//
// Ouvrir un fichier du téléphone ou le glisser vers le bureau demande une
// copie locale : elle est rangée dans un dossier temporaire propre à Orbit,
// une copie par (appareil, chemin, taille, date). Un même fichier ouvert puis
// glissé n'est donc récupéré qu'une fois.

const openedDir = () => path.join(app.getPath('temp'), 'orbit-phone-files');
const cachePulls = new Map();
let openedDirCleaned = false;

export function pullToCache({ serial, path: remote, size = 0, mtime = 0 } = {}) {
  if (!serial || !phoneFsPathValid(remote)) return Promise.resolve({ success: false, error: 'chemin non autorisé' });
  // Les copies d'une session précédente ne sont plus suivies : on repart propre.
  if (!openedDirCleaned) {
    openedDirCleaned = true;
    try {
      fs.rmSync(openedDir(), { recursive: true, force: true });
    } catch {
      /* fichier encore ouvert ailleurs : sans gravité */
    }
  }
  const key = `${serial}\0${remote}\0${size}\0${mtime}`;
  if (!cachePulls.has(key)) {
    const job = (async () => {
      const dir = path.join(openedDir(), crypto.createHash('sha1').update(key).digest('hex').slice(0, 16));
      const local = path.join(dir, localSafeName(remote));
      if (fs.existsSync(local)) return { success: true, local };
      fs.mkdirSync(dir, { recursive: true });
      const out = await adb(serial, ['pull', '-a', remote, local], { timeout: 60 * 60 * 1000 });
      const text = `${out.stdout}${out.stderr}`;
      if (out.ok && fs.existsSync(local) && !/error|failed|does not exist|permission denied/i.test(text)) {
        return { success: true, local };
      }
      fs.rmSync(dir, { recursive: true, force: true });
      cachePulls.delete(key);
      return { success: false, error: (out.stderr || 'récupération impossible').trim().slice(0, 200) };
    })();
    cachePulls.set(key, job);
  }
  return cachePulls.get(key);
}

// Modifier un fichier ouvert depuis le téléphone : à chaque enregistrement,
// la copie locale est renvoyée à sa place sur le téléphone. `watchFile`
// (scrutation du chemin) plutôt que `watch` : les éditeurs qui enregistrent
// par « fichier temporaire + renommage » (LibreOffice, GIMP…) sont suivis.
const writeBacks = new Map();
const MAX_WRITE_BACKS = 50;

export function watchForWriteBack({ serial, remote, local }, onSynced) {
  if (!serial || !phoneFsPathValid(remote) || !local || writeBacks.has(local)) return;
  if (writeBacks.size >= MAX_WRITE_BACKS) stopWriteBack(writeBacks.keys().next().value);
  let stat;
  try {
    stat = fs.statSync(local);
  } catch {
    return;
  }
  if (!stat.isFile()) return;
  const entry = { mtimeMs: stat.mtimeMs, timer: null };
  writeBacks.set(local, entry);
  fs.watchFile(local, { interval: 2000 }, (cur) => {
    // Fichier supprimé ou renommé le temps d'un enregistrement : mtime 0.
    if (!cur.mtimeMs || cur.mtimeMs === entry.mtimeMs) return;
    entry.mtimeMs = cur.mtimeMs;
    clearTimeout(entry.timer);
    // Laisse l'éditeur finir d'écrire avant d'envoyer.
    entry.timer = setTimeout(async () => {
      const out = await adb(serial, ['push', local, remote], { timeout: 10 * 60 * 1000 });
      const text = `${out.stdout}${out.stderr}`;
      const ok = out.ok && !/error|failed|no such file|permission denied/i.test(text);
      onSynced?.({
        remote,
        name: path.posix.basename(remote),
        success: ok,
        ...(ok ? {} : { error: (out.stderr || 'envoi impossible').trim().slice(0, 200) }),
      });
    }, 1500);
  });
}

function stopWriteBack(local) {
  const entry = writeBacks.get(local);
  if (!entry) return;
  clearTimeout(entry.timer);
  fs.unwatchFile(local);
  writeBacks.delete(local);
}

export function stopAllWriteBacks() {
  for (const local of [...writeBacks.keys()]) stopWriteBack(local);
}
