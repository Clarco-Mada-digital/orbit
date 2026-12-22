// ---------------------------------------------------------------------------
// Hôte des apps d'extension — outils GÉNÉRIQUES prêtés aux pages d'extension.
//
// Une app d'extension (Onda…) porte tout son code dans son ZIP : interface,
// logique, lecteur. Sa page est affichée par Orbit dans un <webview> (voir
// src/components/ExtensionApps.jsx) et reçoit `window.orbit` par
// electron/extension-app-preload.cjs. Elle demande ici ce qu'une page web ne
// sait pas faire : lire une adresse sans CORS, passer par yt-dlp et ffmpeg,
// garder des fichiers, notifier, parler…
//
// Sécurité :
//   • l'appelant est identifié par l'ORIGINE de son cadre
//     (chrome-extension://<id>), jamais par ce qu'il déclare ;
//   • seul le cadre principal de la page de l'app est servi (pas un iframe,
//     pas une page vers laquelle elle aurait navigué) ;
//   • chaque outil n'est prêté que s'il figure dans `orbit.permissions` ;
//   • les fichiers vivent dans <userData>/extension-data/<app>/, et les
//     dossiers de l'utilisateur ne sont lisibles qu'après son choix explicite
//     (boîte de dialogue), en lecture seule ;
//   • les fichiers sont servis à la page par des adresses à jeton aléatoire
//     (orbit-app-file://<jeton>), jamais par leur chemin.
//
// Rien de propre à une app ici : une app nouvelle ou corrigée n'a pas besoin
// d'une nouvelle version d'Orbit.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  parseAppManifest,
  extensionIdFromUrl,
  hasPermission,
  safeFileName,
  safeRelPath,
  parseRange,
  AUDIO_TYPES,
  VIDEO_TYPES,
  writableName,
  voiceChoice,
  MAX_WRITE_BYTES,
  AUDIO_FILE,
  audioExtFrom,
  parseAudioAnalysis,
  firstPlaylistUrl,
  normalizeStatus,
  normalizePrompt,
  allowedChannel,
  LEGACY_STORAGE,
  normalizeHits,
  normalizeFeed,
} from '../src/lib/extensionApps.js';

export const APP_FILE_SCHEME = 'orbit-app-file';

const MAX_DATA = 8 * 1024 * 1024;
const MAX_TEXT = 5 * 1024 * 1024;
const MAX_FILE = 1024 * 1024 * 1024;
const MAX_TOKENS = 4000;
const COMMAND_TIMEOUT = 120_000;

export function createExtensionApps({
  userData,
  version,
  net,
  dialog,
  Notification,
  downloader,
  getMediaCookies = async () => null,
  getMainWindow,
  sendToUi,
  keepNotificationAlive = () => {},
  // (text, { lang, voice }) → { success }. `lang`/`voice` : facultatifs.
  speak = async () => ({ success: false }),
  // Texte → fichier WAV (voix d'Orbit) : (text, file, lang, voice) → { success }.
  renderSpeech = null,
  // Voix installées et voix par défaut : () → { voices: [...], default: {...} }.
  listVoices = async () => ({ voices: [], default: null }),
  isSpeaking = () => false,
  stopSpeaking = () => {},
  focusState = () => ({ playing: false }),
  stopFocus = () => {},
  locale = () => 'fr',
  // Canal → handler (event, ...args) des canaux d'Orbit, pour `ipc.invoke`.
  uiHandlers = new Map(),
  // Lit une clé du stockage de l'interface d'Orbit (reprise des anciennes données).
  readUiStorage = async () => null,
  toggleFullscreen = () => {},
  // « Ne pas déranger » d'Orbit : lecture (async) ; changements → interface.
  getDnd = async () => false,
  idleSeconds = () => 0,
  // État de concentration publié par une app (Air Focus) : Onda & co l'attendent.
  onFocusState = () => {},
  // Dossier de données d'une app (Réglages → Stockage peut le déplacer) et
  // ouverture d'un dossier dans le gestionnaire de fichiers.
  dataDirFor = null,
  isCustomDataDir = () => false,
  forgetDataDir = () => {},
  openFolder = async () => '',
  folderSize = null,
  log = () => {},
}) {
  const root = path.join(userData, 'extension-data');
  let apps = new Map(); // appId → { app, extId, path }
  const guests = new Map(); // appId → Set(webContents)
  const tokens = new Map(); // jeton → chemin absolu
  const jobs = new Map(); // `${appId}:${jobId}` → { cancel }
  const pending = new Map(); // replyId → { resolve, timer }
  const waiters = new Map(); // appId → [resolve] (page pas encore prête)
  let seq = 0;
  let focusProvider = null;

  const dataDir = (appId) => (dataDirFor ? dataDirFor(appId) : path.join(root, appId));
  const filesDir = (appId) => path.join(dataDir(appId), 'files');

  // ── Registre ───────────────────────────────────────────────────────────────
  // `list` : extensions ACTIVES [{ id, name, path }] (id = identifiant Chrome).
  function sync(list) {
    const next = new Map();
    for (const ext of list || []) {
      if (!ext?.path) continue;
      let manifest;
      try {
        manifest = JSON.parse(fs.readFileSync(path.join(ext.path, 'manifest.json'), 'utf8'));
      } catch {
        continue;
      }
      const app = parseAppManifest(manifest);
      if (!app || next.has(app.id)) continue;
      next.set(app.id, { app, extId: ext.id, path: ext.path, version: String(manifest.version || ''), icon: iconOf(ext.path, manifest) });
    }
    // Une app retirée : ses travaux s'arrêtent, ses pages perdent leur droit.
    for (const appId of apps.keys()) {
      if (!next.has(appId)) {
        for (const [key, job] of jobs) if (key.startsWith(`${appId}:`)) job.cancel?.();
        guests.delete(appId);
      }
    }
    apps = next;
    return list_();
  }

  // Ce que l'interface doit savoir pour afficher les apps.
  function list_() {
    return [...apps.values()].map(({ app, extId, version: v, icon }) => ({
      id: app.id,
      extId,
      version: v,
      title: app.title,
      color: app.color,
      background: app.background,
      url: app.page ? `chrome-extension://${extId}/${app.page}` : null,
      launch: app.launch,
      overlayUrl: app.overlay ? `chrome-extension://${extId}/${app.overlay}` : null,
      icon,
      commands: app.commands,
      tools: app.tools,
      search: app.search,
      files: app.files,
    }));
  }

  // Icône en data URL : l'interface d'Orbit ne peut pas lire chrome-extension://.
  function iconOf(dir, manifest) {
    const icons = manifest.icons || {};
    const size = Object.keys(icons).map(Number).sort((a, b) => b - a)[0];
    const rel = size ? safeRelPath(icons[size]) : null;
    if (!rel || !/\.(png|svg|webp)$/i.test(rel)) return null;
    try {
      const buf = fs.readFileSync(path.join(dir, rel));
      if (buf.length > 256 * 1024) return null;
      const mime = rel.endsWith('.svg') ? 'image/svg+xml' : rel.endsWith('.webp') ? 'image/webp' : 'image/png';
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }

  const byExtId = (extId) => [...apps.values()].find((a) => a.extId === extId) || null;

  // Origine du cadre appelant → app, ou null. Le cadre principal seulement.
  function callerOf(event) {
    const frame = event?.senderFrame;
    if (!frame || frame.parent) return null;
    let url;
    try {
      url = new URL(frame.url);
    } catch {
      return null;
    }
    if (url.protocol !== 'chrome-extension:') return null;
    const entry = byExtId(url.hostname);
    if (!entry) return null;
    const page = url.pathname.replace(/^\//, '');
    if (page !== entry.app.page && page !== entry.app.overlay) return null;
    return entry;
  }

  // ── Événements vers la page ────────────────────────────────────────────────
  function emit(appId, ev) {
    const set = guests.get(appId);
    if (!set) return false;
    let sent = false;
    for (const wc of set) {
      if (wc.isDestroyed()) {
        set.delete(wc);
        continue;
      }
      wc.send('orbit-app:event', ev);
      sent = true;
    }
    return sent;
  }

  function emitAll(cap, ev) {
    for (const { app } of apps.values()) if (hasPermission(app, cap)) emit(app.id, ev);
  }

  function addGuest(appId, wc) {
    if (!guests.has(appId)) guests.set(appId, new Set());
    const set = guests.get(appId);
    if (!set.has(wc)) {
      set.add(wc);
      wc.once('destroyed', () => set.delete(wc));
    }
    for (const resolve of waiters.get(appId) || []) resolve(true);
    waiters.delete(appId);
  }

  const ready = (appId) => [...(guests.get(appId) || [])].some((wc) => !wc.isDestroyed());

  function waitReady(appId, ms = 20_000) {
    if (ready(appId)) return Promise.resolve(true);
    // L'interface monte la page de l'app à la demande.
    sendToUi(getMainWindow(), 'extapps:mount', { appId });
    return new Promise((resolve) => {
      const list = waiters.get(appId) || [];
      list.push(resolve);
      waiters.set(appId, list);
      setTimeout(() => resolve(ready(appId)), ms);
    });
  }

  // Commande venue d'Orbit (palette, clic droit, automatisation, assistant) :
  // transmise à la page, dont on attend la réponse.
  async function runCommand(appId, { command, args = {}, origin = 'orbit', context = null } = {}) {
    const entry = apps.get(appId);
    if (!entry) return { ok: false, error: 'app-not-installed' };
    if (!(await waitReady(appId))) return { ok: false, error: 'app-not-ready' };
    seq += 1;
    const replyId = `r${Date.now().toString(36)}${seq.toString(36)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(replyId);
        resolve({ ok: false, error: 'timeout' });
      }, COMMAND_TIMEOUT);
      pending.set(replyId, { resolve, timer, appId });
      emit(appId, { type: 'command', replyId, command: String(command || ''), args, origin, context });
    });
  }

  // Entrées « clic droit » déclarées par les apps.
  function contextItems({ linkURL = '', pageURL = '' } = {}) {
    const out = [];
    const isWeb = (u) => /^https?:\/\//i.test(String(u || ''));
    for (const { app } of apps.values()) {
      for (const cmd of app.commands) {
        if (isWeb(linkURL) && cmd.context.includes('link')) out.push({ appId: app.id, command: cmd.id, label: cmd.title, kind: 'link' });
        else if (!linkURL && isWeb(pageURL) && cmd.context.includes('page')) out.push({ appId: app.id, command: cmd.id, label: cmd.title, kind: 'page' });
      }
    }
    return out;
  }

  // ── Fichiers servis à la page ──────────────────────────────────────────────
  // Jeton → { file, origin } : seule la page de l'app propriétaire peut lire
  // le fichier par fetch() (en-tête CORS restreint à son origine).
  function tokenFor(file, extId) {
    for (const [t, v] of tokens) if (v.file === file && v.extId === extId) return t;
    const t = crypto.randomBytes(16).toString('hex');
    tokens.set(t, { file, extId });
    if (tokens.size > MAX_TOKENS) tokens.delete(tokens.keys().next().value);
    return t;
  }

  const fileUrl = (file, extId, kind = 'audio') => `${APP_FILE_SCHEME}://${tokenFor(file, extId)}/${encodeURIComponent(path.basename(file))}?kind=${kind === 'video' ? 'video' : 'audio'}`;

  async function serveFile(request) {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return new Response('bad request', { status: 400 });
    }
    const entry = tokens.get(url.hostname);
    if (!entry) return new Response('not found', { status: 404 });
    const { file, extId } = entry;
    let stat;
    try {
      stat = await fs.promises.stat(file);
    } catch {
      return new Response('not found', { status: 404 });
    }
    const ext = path.extname(file).slice(1).toLowerCase();
    const headers = {
      'Content-Type': (url.searchParams.get('kind') === 'video' ? VIDEO_TYPES[ext] : AUDIO_TYPES[ext]) || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': `chrome-extension://${extId}`,
      Vary: 'Origin',
    };
    const range = parseRange(request.headers.get('range'), stat.size);
    if (range === 'invalid') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } });
    if (range) {
      const body = Readable.toWeb(fs.createReadStream(file, { start: range.start, end: range.end }));
      return new Response(body, {
        status: 206,
        headers: { ...headers, 'Content-Length': String(range.end - range.start + 1), 'Content-Range': `bytes ${range.start}-${range.end}/${stat.size}` },
      });
    }
    return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { ...headers, 'Content-Length': String(stat.size) } });
  }

  // ── Outils ─────────────────────────────────────────────────────────────────
  const webUrl = (raw) => {
    try {
      const u = new URL(String(raw || '').trim());
      if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null;
      return u.href;
    } catch {
      return null;
    }
  };

  async function cookiesFor(url) {
    try {
      return await getMediaCookies(url);
    } catch {
      // Les cookies facilitent l'accès aux médias, mais ne doivent pas
      // empêcher yt-dlp d'essayer une vidéo publique.
      return null;
    }
  }

  async function readLimited(res, limit) {
    if (Number(res.headers.get('content-length')) > limit) throw new Error('réponse trop volumineuse');
    const chunks = [];
    let total = 0;
    if (res.body) {
      for await (const chunk of Readable.fromWeb(res.body)) {
        total += chunk.length;
        if (total > limit) throw new Error('réponse trop volumineuse');
        chunks.push(chunk);
      }
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  function ownFile(appId, name) {
    const safe = safeFileName(name);
    if (!safe) throw new Error('nom de fichier invalide');
    return path.join(filesDir(appId), safe);
  }

  function readGrants(appId) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dataDir(appId), 'folders.json'), 'utf8'));
      return raw && typeof raw === 'object' ? raw : {};
    } catch {
      return {};
    }
  }

  function writeGrants(appId, grants) {
    fs.mkdirSync(dataDir(appId), { recursive: true });
    fs.writeFileSync(path.join(dataDir(appId), 'folders.json'), JSON.stringify(grants));
  }

  function grantedPath(appId, id, rel = '') {
    const grant = readGrants(appId)[String(id || '')];
    if (!grant?.path) throw new Error('dossier non autorisé');
    if (!rel) return grant.path;
    const safe = safeRelPath(rel);
    if (!safe) throw new Error('chemin invalide');
    const full = path.resolve(grant.path, safe);
    if (!full.startsWith(path.resolve(grant.path) + path.sep)) throw new Error('chemin invalide');
    // Lien symbolique qui sortirait du dossier choisi : refusé.
    try {
      const real = fs.realpathSync(full);
      const base = fs.realpathSync(grant.path);
      if (!real.startsWith(base + path.sep)) throw new Error('chemin invalide');
    } catch (err) {
      if (err.message === 'chemin invalide') throw err;
    }
    return full;
  }

  function downloadDirect(url, target, { onProgress, signal, mode = 'audio' }) {
    return (async () => {
      const res = await net.fetch(url, { redirect: 'follow', signal });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const size = Number(res.headers.get('content-length')) || 0;
      if (size > MAX_FILE) throw new Error('fichier trop volumineux');
      const type = res.headers.get('content-type') || '';
      const ext = mode === 'video'
        ? ((String(res.url || url).split(/[?#]/)[0].match(/\.(mp4|m4v|webm|mov)$/i) || [])[1]?.toLowerCase() || (/webm/i.test(type) ? 'webm' : 'mp4'))
        : audioExtFrom(res.url || url, type);
      const file = `${target}.${ext}`;
      let total = 0;
      let last = 0;
      const body = Readable.fromWeb(res.body);
      body.on('data', (chunk) => {
        total += chunk.length;
        if (total > MAX_FILE) body.destroy(new Error('fichier trop volumineux'));
        if (Date.now() - last > 700) {
          last = Date.now();
          onProgress?.(total, size);
        }
      });
      await pipeline(body, fs.createWriteStream(file));
      return file;
    })();
  }

  // Vidéo lisible par Chromium. YouTube ne propose presque plus de fichier
  // image+son déjà assemblé (« Requested format is not available ») : avec
  // ffmpeg, on prend l'image (720p au plus, H.264 d'abord) et le son à part,
  // assemblés en MP4 ; sans ffmpeg, seuls les fichiers déjà assemblés.
  function videoFormat(canMerge) {
    const muxed = 'b[ext=mp4][vcodec^=avc1][acodec^=mp4a]/b[ext=mp4]/b[ext=webm]';
    if (!canMerge) return `${muxed}/b`;
    return `bv*[vcodec^=avc1][height<=720]+ba[acodec^=mp4a]/bv*[height<=720][ext=mp4]+ba[ext=m4a]/${muxed}/bv*[height<=720]+ba/b`;
  }

  function downloadWithYtDlp(url, target, { onProgress, onProc, mode = 'audio', cookies = null }) {
    return new Promise((resolve, reject) => {
      downloader.downloadMedia(
        {
          id: `app-${path.basename(target)}`,
          url,
          mode,
          cookies,
          outputTemplate: `${target}.%(ext)s`,
          format: mode === 'video'
            ? videoFormat(Boolean(downloader.ffmpegLocation?.()))
            : 'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio[ext=mp3]/bestaudio/best',
          extractAudio: false,
        },
        (ev) => {
          if (ev.proc) onProc?.(ev.proc);
          if (ev.state === 'progressing' && ev.receivedBytes) onProgress?.(ev.receivedBytes, ev.totalBytes || 0);
          if (ev.state === 'completed') resolve(ev.savePath);
          else if (ev.state === 'interrupted' || ev.state === 'cancelled') reject(new Error(ev.error || 'échec du téléchargement'));
        },
      );
    });
  }

  async function record(appId, { url, seconds, name, jobId }) {
    const href = webUrl(url);
    if (!href) throw new Error('adresse invalide');
    const secs = Math.min(6 * 3600, Math.max(10, Math.round(Number(seconds) || 0)));
    const target = ownFile(appId, name);
    fs.mkdirSync(filesDir(appId), { recursive: true });
    let src = href;
    if (/\.(m3u|pls)(\?|$)/i.test(href)) {
      const res = await net.fetch(href, { signal: AbortSignal.timeout(20_000) });
      src = webUrl(firstPlaylistUrl(await readLimited(res, 64 * 1024))) || href;
    }
    const key = `${appId}:${jobId || name}`;
    const ffmpeg = downloader.ffmpegLocation?.();
    let file;
    if (/\.m3u8(\?|$)/i.test(src)) {
      if (!ffmpeg) throw new Error('ce direct (HLS) demande ffmpeg');
      file = `${target}.webm`;
      await new Promise((resolve, reject) => {
        const proc = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-protocol_whitelist', 'http,https,tcp,tls,crypto', '-i', src, '-t', String(secs), '-vn', '-c:a', 'libopus', '-b:a', '64k', file], { windowsHide: true, stdio: 'ignore' });
        jobs.set(key, { cancel: () => proc.kill('SIGINT') });
        proc.once('error', reject);
        proc.once('close', () => resolve());
      });
    } else {
      const controller = new AbortController();
      jobs.set(key, { cancel: () => controller.abort() });
      const res = await net.fetch(src, { signal: controller.signal });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      file = `${target}.${audioExtFrom(src, res.headers.get('content-type') || '')}`;
      const stopAt = setTimeout(() => controller.abort(), secs * 1000);
      try {
        const body = Readable.fromWeb(res.body);
        let total = 0;
        body.on('data', (chunk) => {
          total += chunk.length;
          if (total > MAX_FILE) controller.abort();
        });
        await pipeline(body, fs.createWriteStream(file));
      } catch (err) {
        if (err.name !== 'AbortError' && !controller.signal.aborted) throw err;
      } finally {
        clearTimeout(stopAt);
      }
    }
    jobs.delete(key);
    if (!fs.existsSync(file) || fs.statSync(file).size < 10_000) {
      fs.rmSync(file, { force: true });
      throw new Error('rien n’a été reçu');
    }
    return { ok: true, file: path.basename(file), size: fs.statSync(file).size };
  }

  // Une analyse ffmpeg à la fois : elles lisent tout le fichier.
  let analysisChain = Promise.resolve();
  function analyse(appId, { file }) {
    const bin = downloader.ffmpegLocation?.();
    if (!bin) return Promise.resolve({ ok: false, error: 'ffmpeg-missing' });
    const full = ownFile(appId, file);
    const job = analysisChain.then(() => new Promise((resolve) => {
      let err = '';
      const proc = spawn(bin, ['-hide_banner', '-nostats', '-i', full, '-vn', '-af', 'silencedetect=noise=-45dB:d=1.2,volumedetect', '-f', 'null', '-'], {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      const kill = setTimeout(() => proc.kill('SIGTERM'), 10 * 60_000);
      proc.stderr.on('data', (c) => {
        err += c.toString('utf8');
        if (err.length > 2_000_000) err = err.slice(-1_000_000);
      });
      proc.once('error', () => {
        clearTimeout(kill);
        resolve({ ok: false, error: 'ffmpeg-failed' });
      });
      proc.once('close', () => {
        clearTimeout(kill);
        resolve({ ok: true, ...parseAudioAnalysis(err) });
      });
    }));
    analysisChain = job.catch(() => {});
    return job;
  }

  function listAudio(dir, depth, limit) {
    const out = [];
    const walk = (d, rel, level) => {
      let entries = [];
      try {
        entries = fs.readdirSync(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (out.length >= limit) return;
        if (e.name.startsWith('.')) continue;
        const p = path.join(d, e.name);
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory() && level < depth) walk(p, r, level + 1);
        else if (e.isFile() && AUDIO_FILE.test(e.name)) {
          try {
            const st = fs.statSync(p);
            out.push({ rel: r, name: e.name, size: st.size, mtime: st.mtimeMs });
          } catch {
            /* disparu entre-temps */
          }
        }
      }
    };
    walk(dir, '', 0);
    return out.sort((a, b) => a.rel.localeCompare(b.rel));
  }

  function showMainWindow() {
    const win = getMainWindow();
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  const tools = {
    app: {
      hello(entry, _p, event) {
        addGuest(entry.app.id, event.sender);
        return { ok: true, appId: entry.app.id, orbitVersion: version, permissions: entry.app.permissions, locale: locale() };
      },
      open(entry) {
        sendToUi(getMainWindow(), 'extapps:open', { appId: entry.app.id });
        return { ok: true };
      },
      close(entry) {
        sendToUi(getMainWindow(), 'extapps:close', { appId: entry.app.id });
        return { ok: true };
      },
      setStatus(entry, { status } = {}) {
        sendToUi(getMainWindow(), 'extapps:status', { appId: entry.app.id, status: normalizeStatus(status) });
        return { ok: true };
      },
      prompt(entry, { prompt } = {}) {
        const clean = normalizePrompt(prompt);
        if (!clean) return { ok: false, error: 'invalid-prompt' };
        sendToUi(getMainWindow(), 'extapps:prompt', { appId: entry.app.id, prompt: clean });
        return { ok: true };
      },
      // Anciennes données de l'app, gardées par l'interface d'Orbit avant
      // qu'elle ne devienne une app d'extension. Clés autorisées par app.
      async legacyStorage(entry, { keys } = {}) {
        const allowed = LEGACY_STORAGE[entry.app.id] || [];
        const out = {};
        for (const key of (Array.isArray(keys) ? keys : []).filter((k) => allowed.includes(k))) {
          const value = await readUiStorage(key);
          if (typeof value === 'string' && value.length < MAX_DATA) out[key] = value;
        }
        return { ok: true, values: out };
      },
      // Pastille sur le bouton de l'app (notifications du téléphone…).
      setBadge(entry, { count } = {}) {
        const n = Math.max(0, Math.min(9999, Math.round(Number(count) || 0)));
        sendToUi(getMainWindow(), 'extapps:badge', { appId: entry.app.id, count: n });
        return { ok: true };
      },
      // Flux de notifications dans la cloche d'Orbit (null = rien à montrer).
      setFeed(entry, { feed } = {}) {
        sendToUi(getMainWindow(), 'extapps:feed', { appId: entry.app.id, feed: normalizeFeed(feed) });
        return { ok: true };
      },
      // Zones cliquables de la surface flottante (coordonnées de la fenêtre).
      overlayHits(entry, { hits, hover } = {}) {
        sendToUi(getMainWindow(), 'extapps:overlay', { appId: entry.app.id, hits: normalizeHits(hits), hover: hover === true });
        return { ok: true };
      },
      idleSeconds: () => ({ ok: true, seconds: Number(idleSeconds()) || 0 }),
      toggleFullscreen() {
        toggleFullscreen();
        return { ok: true };
      },
      clearPrompt(entry, { id } = {}) {
        sendToUi(getMainWindow(), 'extapps:prompt', { appId: entry.app.id, clear: String(id || '') });
        return { ok: true };
      },
      reply(entry, { replyId, result } = {}) {
        const p = pending.get(String(replyId || ''));
        if (!p || p.appId !== entry.app.id) return { ok: false };
        pending.delete(String(replyId));
        clearTimeout(p.timer);
        let safe;
        try {
          safe = JSON.parse(JSON.stringify(result ?? null));
        } catch {
          safe = null;
        }
        p.resolve(safe && typeof safe === 'object' ? safe : { ok: true, result: safe });
        return { ok: true };
      },
    },

    data: {
      read(entry) {
        try {
          return { ok: true, data: JSON.parse(fs.readFileSync(path.join(dataDir(entry.app.id), 'data.json'), 'utf8')) };
        } catch {
          return { ok: true, data: null };
        }
      },
      write(entry, { data } = {}) {
        const json = JSON.stringify(data ?? null);
        if (json.length > MAX_DATA) return { ok: false, error: 'too-large' };
        fs.mkdirSync(dataDir(entry.app.id), { recursive: true });
        const file = path.join(dataDir(entry.app.id), 'data.json');
        fs.writeFileSync(`${file}.tmp`, json);
        fs.renameSync(`${file}.tmp`, file);
        return { ok: true };
      },
    },

    net: {
      async fetch(_entry, { url, maxBytes, accept } = {}) {
        const href = webUrl(url);
        if (!href) return { ok: false, error: 'invalid-url' };
        const limit = Math.min(MAX_TEXT, Math.max(1024, Number(maxBytes) || MAX_TEXT));
        const res = await net.fetch(href, { redirect: 'follow', signal: AbortSignal.timeout(30_000), headers: { Accept: String(accept || '*/*').slice(0, 200) } });
        const type = res.headers.get('content-type') || '';
        // Un flux audio sans fin pris pour une page : on ne le lit pas.
        if (/^audio\//i.test(type) && !/mpegurl|scpls|x-scpls/i.test(type)) {
          res.body?.cancel?.();
          return { ok: res.ok, status: res.status, type, url: res.url || href, text: '' };
        }
        return { ok: res.ok, status: res.status, type, url: res.url || href, text: await readLimited(res, limit) };
      },
      async probe(_entry, { url } = {}) {
        const href = webUrl(url);
        if (!href) return { ok: false, error: 'invalid-url' };
        const res = await net.fetch(href, { redirect: 'follow', signal: AbortSignal.timeout(15_000) });
        res.body?.cancel?.();
        return { ok: res.ok, status: res.status, type: res.headers.get('content-type') || '', url: res.url || href };
      },
    },

    media: {
      async list(_entry, { url, limit, start } = {}) {
        const href = webUrl(url);
        if (!href) return { ok: false, error: 'invalid-url' };
        const cookies = await cookiesFor(href);
        const items = await downloader.listMediaEntries(href, { limit: Math.min(50, Math.max(1, Number(limit) || 10)), start, cookies });
        return { ok: true, items };
      },
      async title(_entry, { url } = {}) {
        const href = webUrl(url);
        if (!href) return { ok: false, error: 'invalid-url' };
        const cookies = await cookiesFor(href);
        return { ok: true, title: (await downloader.fetchMediaTitle(href, { cookies })) || '' };
      },
      tools: () => ({ ok: true, ffmpeg: Boolean(downloader.ffmpegLocation?.()), ytdlp: true }),
    },

    files: {
      async download(entry, { url, via, name, jobId, mode } = {}) {
        const href = webUrl(url);
        if (!href) return { ok: false, error: 'invalid-url' };
        const target = ownFile(entry.app.id, name);
        const mediaMode = mode === 'video' ? 'video' : 'audio';
        const cookies = via === 'media' ? await cookiesFor(href) : null;
        fs.mkdirSync(filesDir(entry.app.id), { recursive: true });
        const key = `${entry.app.id}:${jobId || name}`;
        const controller = new AbortController();
        let proc = null;
        jobs.set(key, { cancel: () => (proc ? proc.kill('SIGTERM') : controller.abort()) });
        const onProgress = (received, total) => emit(entry.app.id, { type: 'job', jobId: jobId || name, received, total });
        try {
          const file = via === 'media'
            ? await downloadWithYtDlp(href, target, { onProgress, onProc: (p) => { proc = p; }, mode: mediaMode, cookies })
            : await downloadDirect(href, target, { onProgress, signal: controller.signal, mode: mediaMode });
          if (!file || !fs.existsSync(file) || !path.resolve(file).startsWith(path.resolve(filesDir(entry.app.id)) + path.sep)) {
            return { ok: false, error: 'fichier introuvable après téléchargement' };
          }
          return { ok: true, file: path.basename(file), size: fs.statSync(file).size };
        } finally {
          jobs.delete(key);
        }
      },
      record: (entry, p = {}) => record(entry.app.id, p),
      cancel(entry, { jobId } = {}) {
        jobs.get(`${entry.app.id}:${jobId}`)?.cancel?.();
        return { ok: true };
      },
      analyse: (entry, p = {}) => analyse(entry.app.id, p),
      remove(entry, { file } = {}) {
        fs.rmSync(ownFile(entry.app.id, file), { force: true });
        return { ok: true };
      },
      // Un fichier audio fabriqué par l'app (mixage d'un jingle…), en base64.
      // Seulement de l'audio, 60 Mo au plus. → { ok, file, size }
      write(entry, { name, ext, data } = {}) {
        const fileName = writableName(name, ext);
        if (!fileName) return { ok: false, error: 'nom ou type de fichier refusé' };
        const b64 = String(data || '');
        if (!b64 || b64.length > Math.ceil(MAX_WRITE_BYTES / 3) * 4) return { ok: false, error: 'fichier vide ou trop gros' };
        const buf = Buffer.from(b64, 'base64');
        fs.mkdirSync(filesDir(entry.app.id), { recursive: true });
        const target = ownFile(entry.app.id, fileName);
        fs.writeFileSync(target, buf);
        return { ok: true, file: fileName, size: buf.length };
      },
      list(entry) {
        const dir = filesDir(entry.app.id);
        let names = [];
        try {
          names = fs.readdirSync(dir);
        } catch {
          return { ok: true, files: [] };
        }
        const files = [];
        for (const n of names) {
          if (n.startsWith('.') || /\.part$|\.ytdl$/.test(n)) continue;
          try {
            const st = fs.statSync(path.join(dir, n));
            if (st.isFile()) files.push({ file: n, size: st.size, mtime: st.mtimeMs });
          } catch {
            /* disparu */
          }
        }
        return { ok: true, files };
      },
      // Où l'app range ses fichiers, et combien ils pèsent. → { ok, path,
      // custom, bytes, files }. Permet à l'app d'afficher « Vos fichiers sont
      // dans … » ; le dossier se change dans Réglages → Stockage d'Orbit.
      async location(entry) {
        const dir = dataDir(entry.app.id);
        const size = folderSize ? await folderSize(dir) : { bytes: 0, files: 0 };
        return { ok: true, path: dir, custom: Boolean(isCustomDataDir(entry.app.id)), bytes: size.bytes, files: size.files };
      },
      // Ouvre ce dossier dans le gestionnaire de fichiers du système.
      async reveal(entry) {
        const dir = dataDir(entry.app.id);
        fs.mkdirSync(dir, { recursive: true });
        const error = await openFolder(dir);
        return error ? { ok: false, error } : { ok: true };
      },
      url(entry, { file, kind } = {}) {
        const full = ownFile(entry.app.id, file);
        if (!fs.existsSync(full)) return { ok: false, error: 'not-found' };
        return { ok: true, url: fileUrl(full, entry.extId, kind) };
      },
    },

    folders: {
      async pick(entry, { title } = {}) {
        const res = await dialog.showOpenDialog(getMainWindow(), { title: String(title || entry.app.title).slice(0, 80), properties: ['openDirectory'] });
        if (res.canceled || !res.filePaths[0]) return { ok: false, error: 'cancelled' };
        const grants = readGrants(entry.app.id);
        const existing = Object.entries(grants).find(([, g]) => g.path === res.filePaths[0]);
        const id = existing ? existing[0] : `d${crypto.randomBytes(5).toString('hex')}`;
        grants[id] = { path: res.filePaths[0], name: path.basename(res.filePaths[0]) || res.filePaths[0] };
        writeGrants(entry.app.id, grants);
        return { ok: true, id, name: grants[id].name };
      },
      grants(entry) {
        return { ok: true, folders: Object.entries(readGrants(entry.app.id)).map(([id, g]) => ({ id, name: g.name })) };
      },
      forget(entry, { id } = {}) {
        const grants = readGrants(entry.app.id);
        delete grants[String(id || '')];
        writeGrants(entry.app.id, grants);
        return { ok: true };
      },
      list(entry, { id, depth, limit } = {}) {
        const dir = grantedPath(entry.app.id, id);
        return { ok: true, files: listAudio(dir, Math.min(4, Math.max(0, Number(depth) || 2)), Math.min(5000, Math.max(1, Number(limit) || 2000))) };
      },
      url(entry, { id, rel } = {}) {
        const full = grantedPath(entry.app.id, id, rel);
        if (!AUDIO_FILE.test(full) || !fs.existsSync(full)) return { ok: false, error: 'not-found' };
        return { ok: true, url: fileUrl(full, entry.extId) };
      },
    },

    dialog: {
      async openText(entry, { title, extensions } = {}) {
        const exts = (Array.isArray(extensions) ? extensions : []).filter((e) => /^[a-z0-9]{1,8}$/i.test(e)).slice(0, 6);
        const res = await dialog.showOpenDialog(getMainWindow(), {
          title: String(title || entry.app.title).slice(0, 80),
          properties: ['openFile'],
          filters: exts.length ? [{ name: exts.join(', ').toUpperCase(), extensions: exts }] : [],
        });
        if (res.canceled || !res.filePaths[0]) return { ok: false, error: 'cancelled' };
        const st = await fs.promises.stat(res.filePaths[0]);
        if (st.size > MAX_TEXT) return { ok: false, error: 'too-large' };
        return { ok: true, name: path.basename(res.filePaths[0]), text: await fs.promises.readFile(res.filePaths[0], 'utf8') };
      },
      async saveText(entry, { title, name, text, extensions } = {}) {
        const body = String(text ?? '');
        if (body.length > MAX_TEXT) return { ok: false, error: 'too-large' };
        const exts = (Array.isArray(extensions) ? extensions : []).filter((e) => /^[a-z0-9]{1,8}$/i.test(e)).slice(0, 6);
        const res = await dialog.showSaveDialog(getMainWindow(), {
          title: String(title || entry.app.title).slice(0, 80),
          defaultPath: safeFileName(name) || 'export.txt',
          filters: exts.length ? [{ name: exts.join(', ').toUpperCase(), extensions: exts }] : [],
        });
        if (res.canceled || !res.filePath) return { ok: false, error: 'cancelled' };
        await fs.promises.writeFile(res.filePath, body, 'utf8');
        return { ok: true };
      },
    },

    notify: {
      show(entry, { title, body, tag, silent } = {}) {
        if (!Notification.isSupported()) return { ok: false, error: 'unsupported' };
        const notif = new Notification({
          title: String(title || entry.app.title).slice(0, 120),
          body: String(body || '').slice(0, 300),
          silent: silent === true,
        });
        const appId = entry.app.id;
        const clickTag = String(tag || '').slice(0, 120);
        notif.on('click', () => {
          showMainWindow();
          sendToUi(getMainWindow(), 'extapps:open', { appId });
          emit(appId, { type: 'notification', tag: clickTag });
        });
        keepNotificationAlive(notif);
        notif.show();
        return { ok: true };
      },
    },

    // Lecture vocale d'Orbit. Sans `voice` ni `lang`, c'est la voix choisie
    // dans Réglages → Lecture vocale. `lang` (« fr », « en-US »…) : une voix
    // installée dans cette langue si elle existe. `voice` (identifiant donné
    // par `tts.voices`) : cette voix précise si elle est installée — sinon on
    // retombe sur `lang`, puis sur la voix des réglages. Jamais d'échec à
    // cause d'une voix absente.
    tts: {
      async voices() {
        try {
          return { ok: true, ...(await listVoices()) };
        } catch (err) {
          return { ok: false, error: String(err?.message || err) };
        }
      },
      async speak(_entry, { text, lang, voice } = {}) {
        const value = String(text || '').trim().slice(0, 5000);
        if (!value) return { ok: false, error: 'empty' };
        const res = await speak(value, voiceChoice({ lang, voice }));
        if (res && res.success === false) return { ok: false, error: res.error || 'tts-failed' };
        // Fin RÉELLE de la voix : l'interface joue encore après la synthèse.
        const started = Date.now();
        await new Promise((resolve) => {
          const tick = setInterval(() => {
            if ((!isSpeaking() && Date.now() - started > 800) || Date.now() - started > 120_000) {
              clearInterval(tick);
              resolve();
            }
          }, 250);
        });
        return { ok: true };
      },
      stop() {
        stopSpeaking();
        return { ok: true };
      },
      // Un texte → un fichier WAV dans le dossier de l'app (jingle, message…),
      // avec la voix choisie dans Orbit. → { ok, file, size, engine }
      async render(entry, { text, name, lang, voice } = {}) {
        const value = String(text || '').trim().slice(0, 5000);
        if (!value) return { ok: false, error: 'empty' };
        if (!renderSpeech) return { ok: false, error: 'unsupported' };
        const fileName = writableName(name, 'wav');
        if (!fileName) return { ok: false, error: 'nom de fichier invalide' };
        fs.mkdirSync(filesDir(entry.app.id), { recursive: true });
        const target = ownFile(entry.app.id, fileName);
        const choice = voiceChoice({ lang, voice });
        const res = await renderSpeech(value, target, choice.lang || 'fr', choice.voice);
        if (!res?.success || !fs.existsSync(target)) {
          fs.rmSync(target, { force: true });
          return { ok: false, error: res?.hint || res?.error || 'synthèse impossible' };
        }
        return { ok: true, file: fileName, size: fs.statSync(target).size, engine: res.engine };
      },
    },

    // Canaux existants d'Orbit, ouverts un par un par les permissions
    // (IPC_PERMISSIONS) : l'app reçoit exactement la réponse qu'aurait eue
    // l'interface d'Orbit.
    ipc: {
      async invoke(entry, { channel, args } = {}, event) {
        if (!allowedChannel(entry.app, channel, 'invoke')) return { ok: false, error: `canal « ${String(channel).slice(0, 60)} » non autorisé` };
        const fn = uiHandlers.get(channel);
        if (!fn) return { ok: false, error: 'canal inconnu' };
        const value = await fn({ sender: event.sender, senderFrame: event.senderFrame, orbitApp: entry.app.id }, ...(Array.isArray(args) ? args : []));
        return { ok: true, value: value === undefined ? null : value };
      },
    },

    dnd: {
      get: async () => ({ ok: true, on: (await getDnd()) === true }),
      set(entry, { on } = {}) {
        sendToUi(getMainWindow(), 'extapps:dnd', { appId: entry.app.id, on: on === true });
        return { ok: true };
      },
      // Mode concentration : les autres apps de la barre latérale s'estompent.
      dim(entry, { on } = {}) {
        sendToUi(getMainWindow(), 'extapps:dim', { appId: entry.app.id, on: on === true });
        return { ok: true };
      },
    },

    // Commander une autre app installée. Garde-fous : permission `apps` au
    // manifeste de l'appelante ET commande déclarée `external` par la cible.
    // Cible absente → { ok: false, error: 'app-not-installed' } : l'appelante
    // doit continuer sans (jamais de dépendance dure entre extensions).
    apps: {
      list(entry) {
        const out = [];
        for (const { app } of apps.values()) {
          if (app.id === entry.app.id) continue;
          const commands = app.commands.filter((c) => c.external).map((c) => ({ id: c.id, title: c.title }));
          if (commands.length) out.push({ id: app.id, title: app.title, commands });
        }
        return { ok: true, apps: out };
      },
      async run(entry, { app: target, command, args } = {}) {
        const id = String(target || '');
        const dest = apps.get(id);
        if (!dest || id === entry.app.id) return { ok: false, error: 'app-not-installed' };
        const cmd = dest.app.commands.find((c) => c.id === String(command || ''));
        if (!cmd?.external) return { ok: false, error: 'command-not-external' };
        const plain = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
        if (JSON.stringify(plain).length > 8192) return { ok: false, error: 'args-too-large' };
        return runCommand(id, { command: cmd.id, args: plain, origin: `app:${entry.app.id}` });
      },
    },

    focus: {
      state: () => ({ ok: true, ...focusState() }),
      // Une app fournit l'état de concentration (Air Focus) ; `stop` lui
      // revient en commande.
      publish(entry, { state } = {}) {
        focusProvider = entry.app.id;
        onFocusState(state && typeof state === 'object' ? state : { playing: false });
        return { ok: true };
      },
      stop(_entry, { fade } = {}) {
        const f = Math.min(10, Math.max(0, Number(fade) || 1.5));
        if (focusProvider && apps.has(focusProvider)) runCommand(focusProvider, { command: 'stop', args: { fade: f }, origin: 'orbit' });
        else stopFocus(f);
        return { ok: true };
      },
    },
  };

  // IPC de la page : { cap, action, payload }.
  async function handle(event, { cap, action, payload } = {}) {
    const entry = callerOf(event);
    if (!entry) return { ok: false, error: 'forbidden' };
    const group = tools[String(cap || '')];
    const fn = group && Object.hasOwn(group, String(action || '')) ? group[action] : null;
    if (!fn) return { ok: false, error: 'unknown-action' };
    if (!hasPermission(entry.app, cap)) return { ok: false, error: `permission « ${cap} » absente du manifeste` };
    try {
      return await fn(entry, payload && typeof payload === 'object' ? payload : {}, event);
    } catch (err) {
      log('[orbit] app', entry.app.id, `${cap}.${action}`, ':', err?.message || err);
      return { ok: false, error: String(err?.message || err).slice(0, 300) };
    }
  }

  // Extension désinstallée : ses données partent avec elle.
  // Un dossier choisi par l'utilisateur n'est pas effacé : il l'a désigné
  // lui-même, d'autres programmes s'en servent peut-être. Orbit l'oublie.
  function purge(appId) {
    if (!/^[a-z][a-z0-9-]{1,39}$/.test(String(appId || ''))) return;
    if (isCustomDataDir(appId)) {
      forgetDataDir(appId);
      return;
    }
    fs.rmSync(dataDir(appId), { recursive: true, force: true });
  }

  function appIdOfPath(extPath) {
    try {
      return parseAppManifest(JSON.parse(fs.readFileSync(path.join(extPath, 'manifest.json'), 'utf8')))?.id || null;
    } catch {
      return null;
    }
  }

  // Message envoyé par Orbit à son interface : relayé aux apps qui y ont droit.
  function forward(channel, payload) {
    for (const { app } of apps.values()) {
      if (allowedChannel(app, channel, 'events')) {
        let safe;
        try {
          safe = JSON.parse(JSON.stringify(payload ?? null));
        } catch {
          continue;
        }
        emit(app.id, { type: 'ipc', channel, payload: safe });
      }
    }
  }

  return {
    sync,
    forward,
    notify: (appId, ev) => emit(appId, ev),
    focusProvider: () => focusProvider,
    // Raccourci Alt+<lettre> réclamé par une app : { appId, command } ou null.
    commandForKey(key) {
      for (const { app } of apps.values()) {
        const cmd = app.commands.find((c) => c.key === key);
        if (cmd) return { appId: app.id, command: cmd.id };
      }
      return null;
    },
    list: list_,
    has: (appId) => apps.has(appId),
    isAppPage(url) {
      const extId = extensionIdFromUrl(url);
      return extId !== null && Boolean(byExtId(extId));
    },
    handle,
    serveFile,
    runCommand,
    contextItems,
    emitAll,
    purge,
    appIdOfPath,
  };
}
