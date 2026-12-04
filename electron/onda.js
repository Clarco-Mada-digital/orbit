// ---------------------------------------------------------------------------
// Onda — moteur du processus principal (voir src/lib/onda.js pour la logique).
//
// Ce qui vit ici, parce que la fenêtre peut être cachée et les pages endormies :
//   • l'horloge : UN minuteur, réglé sur le prochain événement (récupérer un
//     épisode en avance, prévenir à l'heure, enregistrer un direct) ;
//   • la récupération : podcast (RSS), YouTube & co (yt-dlp, audio seul),
//     fichier direct ; les épisodes vont dans <userData>/onda/episodes ;
//   • les notifications (« C'est l'heure ») et les émissions manquées ;
//   • le magnétoscope : un direct enregistré pendant sa durée ;
//   • la conservation : rien n'est gardé plus longtemps que voulu.
// La LECTURE est faite par l'interface (src/lib/ondaPlayer.js), qui lit les
// fichiers par le protocole onda-media:// (voir main.js).
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  normalizeShow,
  normalizeSettings,
  upcoming,
  occurrencesOf,
  matinaleShow,
  MATINALE_ID,
  chainablePairs,
  parseFeed,
  pickEpisode,
  parsePlaylist,
  parseOpml,
  buildOpml,
  parseAnalysis,
  retentionVictims,
  classifySource,
  safeUrl,
  ymd,
  weatherSentence,
} from '../src/lib/onda.js';

const MAX_FEED = 5 * 1024 * 1024;
const MAX_EPISODE = 800 * 1024 * 1024;
const MAX_SHOWS = 60;
const MAX_EPISODES = 300;
const AUDIO_FILE = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i;
const DAY = 86400000;

export function createOnda({ dir, net, downloader, notify, sendUi, isFocusBusy = () => false, log = () => {} }) {
  const file = path.join(dir, 'onda.json');
  const epDir = path.join(dir, 'episodes');
  let state = {
    shows: [],
    episodes: [],
    settings: normalizeSettings(null),
    notified: {},
    seen: {},
    missed: [],
    lastCheck: 0,
  };
  let timer = null;
  let housekeeping = null;
  let saveTimer = null;
  let active = false;
  const jobs = new Map(); // clé de passage → Promise (récupération en cours)
  const recordings = new Map(); // clé → { stop }
  const deferred = new Map(); // clé → passage différé (Air Focus en cours)
  let analysisChain = Promise.resolve();
  let seq = 0;
  const newId = (p) => `${p}${Date.now().toString(36)}${(seq += 1).toString(36)}`;

  // ── Stockage ────────────────────────────────────────────────────────────────
  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      state = {
        shows: (raw.shows || []).map((s) => normalizeShow(s)).filter(Boolean).slice(0, MAX_SHOWS),
        episodes: Array.isArray(raw.episodes) ? raw.episodes.filter((e) => e && e.id).slice(0, MAX_EPISODES) : [],
        settings: normalizeSettings(raw.settings),
        notified: raw.notified && typeof raw.notified === 'object' ? raw.notified : {},
        seen: raw.seen && typeof raw.seen === 'object' ? raw.seen : {},
        missed: Array.isArray(raw.missed) ? raw.missed.slice(0, 20) : [],
        lastCheck: Number(raw.lastCheck) || 0,
      };
      // Un téléchargement interrompu par la fermeture d'Orbit ne reprendra pas.
      for (const e of state.episodes) if (e.status === 'downloading') Object.assign(e, { status: 'error', error: 'interrompu' });
    } catch {
      /* premier lancement */
    }
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(writeNow, 300);
  }

  function writeNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    {
      try {
        fs.mkdirSync(dir, { recursive: true });
        // Les passages notifiés de plus de 3 jours ne servent plus.
        const limit = Date.now() - 3 * DAY;
        for (const [k, at] of Object.entries(state.notified)) if (at < limit) delete state.notified[k];
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(state));
        fs.renameSync(tmp, file);
      } catch (err) {
        log('[onda] enregistrement impossible :', err.message);
      }
    }
  }

  function changed() {
    save();
    sendUi({ type: 'changed' });
  }

  const allShows = () => {
    const m = matinaleShow(state.settings);
    return m ? [...state.shows, m] : state.shows;
  };
  const showById = (id) => allShows().find((s) => s.id === id);

  // ── Récupération ────────────────────────────────────────────────────────────
  async function fetchText(url, limit = MAX_FEED) {
    const res = await net.fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30_000), headers: { Accept: '*/*' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (Number(res.headers.get('content-length')) > limit) throw new Error('réponse trop volumineuse');
    // Lu par morceaux : une réponse sans fin (un direct pris pour un flux RSS)
    // est coupée à la limite au lieu de remplir la mémoire.
    const chunks = [];
    let total = 0;
    if (res.body) {
      for await (const chunk of Readable.fromWeb(res.body)) {
        total += chunk.length;
        if (total > limit) throw new Error('réponse trop volumineuse');
        chunks.push(chunk);
      }
    }
    return { text: Buffer.concat(chunks).toString('utf8'), type: res.headers.get('content-type') || '' };
  }

  function extFrom(url, type) {
    const m = String(url).split(/[?#]/)[0].match(/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i);
    if (m) return m[1].toLowerCase();
    if (/mpeg/.test(type)) return 'mp3';
    if (/aac|mp4|m4a/.test(type)) return 'm4a';
    if (/ogg|opus/.test(type)) return 'ogg';
    if (/webm/.test(type)) return 'webm';
    return 'mp3';
  }

  async function downloadDirect(url, id) {
    fs.mkdirSync(epDir, { recursive: true });
    const res = await net.fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30 * 60_000) });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const size = Number(res.headers.get('content-length')) || 0;
    if (size > MAX_EPISODE) throw new Error('fichier trop volumineux');
    const target = path.join(epDir, `${id}.${extFrom(url, res.headers.get('content-type') || '')}`);
    let total = 0;
    const body = Readable.fromWeb(res.body);
    body.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_EPISODE) body.destroy(new Error('fichier trop volumineux'));
    });
    await pipeline(body, fs.createWriteStream(target));
    return target;
  }

  function downloadWithYtDlp(url, id) {
    fs.mkdirSync(epDir, { recursive: true });
    return new Promise((resolve, reject) => {
      downloader.downloadMedia(
        {
          id: `onda-${id}`,
          url,
          mode: 'audio',
          outputTemplate: path.join(epDir, `${id}.%(ext)s`),
          // Audio seul, dans un format que Chromium lit sans conversion.
          format: 'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio[ext=mp3]/bestaudio/best',
          extractAudio: false,
        },
        (ev) => {
          if (ev.state === 'completed') resolve(ev.savePath);
          else if (ev.state === 'interrupted' || ev.state === 'cancelled') reject(new Error(ev.error || 'échec du téléchargement'));
        },
      );
    });
  }

  // Durée, volume moyen et silences : ffmpeg s'il est là (sinon le lecteur
  // découvre la durée seul, sans saut de silence ni égalisation).
  function analyse(episode) {
    const bin = downloader.ffmpegLocation?.();
    if (!bin || !episode.file) return;
    analysisChain = analysisChain.then(() => new Promise((resolve) => {
      let err = '';
      const proc = spawn(bin, ['-hide_banner', '-nostats', '-i', episode.file, '-vn', '-af', 'silencedetect=noise=-45dB:d=1.2,volumedetect', '-f', 'null', '-'], {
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
        resolve();
      });
      proc.once('close', () => {
        clearTimeout(kill);
        const a = parseAnalysis(err);
        const ep = state.episodes.find((e) => e.id === episode.id);
        if (ep) {
          ep.analysis = { meanDb: a.meanDb, silences: a.silences };
          if (a.duration) ep.duration = Math.round(a.duration);
          changed();
        }
        resolve();
      });
    }));
  }

  function addEpisode(fields) {
    const ep = {
      id: newId('e'),
      showId: null,
      title: 'Épisode',
      url: '',
      guid: '',
      file: '',
      duration: 0,
      size: 0,
      addedAt: Date.now(),
      listenedAt: 0,
      position: 0,
      pinned: false,
      status: 'downloading',
      error: '',
      origin: 'show',
      ...fields,
    };
    state.episodes.unshift(ep);
    if (state.episodes.length > MAX_EPISODES) state.episodes.length = MAX_EPISODES;
    changed();
    return ep;
  }

  async function finishEpisode(ep, target) {
    ep.file = target;
    ep.size = fs.statSync(target).size;
    ep.status = 'ready';
    ep.error = '';
    changed();
    analyse(ep);
  }

  async function downloadInto(ep, sourceUrl, kind) {
    try {
      const target = kind === 'media' ? await downloadWithYtDlp(sourceUrl, ep.id) : await downloadDirect(sourceUrl, ep.id);
      await finishEpisode(ep, target);
      return ep;
    } catch (err) {
      ep.status = 'error';
      ep.error = String(err.message || err).slice(0, 300);
      changed();
      throw err;
    }
  }

  // Quels éléments propose cette source ? (podcast → épisodes ; YouTube &
  // co → vidéos ; fichier → lui-même)
  async function listSource(source) {
    if (source.type === 'rss') {
      const { text } = await fetchText(source.url);
      const feed = parseFeed(text);
      return { title: feed.title, items: feed.items.map((i) => ({ ...i, url: i.audio })) };
    }
    if (source.type === 'media') {
      const items = await downloader.listMediaEntries(source.url, { limit: 10 });
      // Pas de date à plat : on garde l'ordre de la chaîne (le plus récent d'abord).
      return { title: '', items: items.map((i, n) => ({ ...i, guid: i.url, published: i.published || Date.now() - n * 1000 })) };
    }
    if (source.type === 'file') return { title: '', items: [{ title: path.basename(new URL(source.url).pathname), url: source.url, guid: source.url, published: 0 }] };
    return { title: '', items: [] };
  }

  // Prépare l'épisode d'un passage (une seule fois, même si on le demande deux).
  function ensureEpisode(show, occ) {
    if (jobs.has(occ.key)) return jobs.get(occ.key);
    const existing = state.episodes.find((e) => e.occurrence === occ.key && e.status !== 'error');
    if (existing) return Promise.resolve(existing);
    const job = (async () => {
      const { items } = await listSource(show.source);
      const item = pickEpisode(items, show.pick, ymd(new Date(occ.at)), state.seen[show.id] || []);
      if (!item) throw new Error(show.pick === 'today' ? 'pas encore d’épisode du jour' : 'aucun nouvel épisode');
      const already = state.episodes.find((e) => e.guid === item.guid && e.status === 'ready');
      if (already) {
        already.occurrence = occ.key;
        changed();
        return already;
      }
      const ep = addEpisode({ showId: show.id, title: item.title, url: item.url, guid: item.guid, occurrence: occ.key, duration: item.duration || 0 });
      state.seen[show.id] = [item.guid, ...(state.seen[show.id] || []).filter((g) => g !== item.guid)].slice(0, 50);
      return downloadInto(ep, item.url, show.source.type === 'media' ? 'media' : 'direct');
    })().finally(() => jobs.delete(occ.key));
    jobs.set(occ.key, job);
    job.catch((err) => log('[onda]', show.name, ':', err.message));
    return job;
  }

  // ── Magnétoscope ────────────────────────────────────────────────────────────
  async function streamUrl(url) {
    if (/\.(m3u|pls)(\?|$)/i.test(url)) {
      const { text } = await fetchText(url, 64 * 1024);
      return parsePlaylist(text) || url;
    }
    return url;
  }

  async function record(show, occ) {
    if (recordings.has(occ.key)) return;
    const seconds = show.duration * 60;
    const ep = addEpisode({ showId: show.id, title: `${show.name} — ${new Date(occ.at).toLocaleDateString('fr-FR')}`, url: show.source.url, guid: occ.key, occurrence: occ.key, origin: 'recording', duration: seconds });
    fs.mkdirSync(epDir, { recursive: true });
    try {
      const src = await streamUrl(show.source.url);
      const ffmpeg = downloader.ffmpegLocation?.();
      let target;
      if (/\.m3u8(\?|$)/i.test(src)) {
        if (!ffmpeg) throw new Error('ce direct (HLS) demande ffmpeg');
        target = path.join(epDir, `${ep.id}.webm`);
        await new Promise((resolve, reject) => {
          const proc = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-protocol_whitelist', 'http,https,tcp,tls,crypto', '-i', src, '-t', String(seconds), '-vn', '-c:a', 'libopus', '-b:a', '64k', target], { windowsHide: true, stdio: 'ignore' });
          recordings.set(occ.key, { stop: () => proc.kill('SIGINT') });
          proc.once('error', reject);
          proc.once('close', () => resolve());
        });
      } else {
        const controller = new AbortController();
        recordings.set(occ.key, { stop: () => controller.abort() });
        const res = await net.fetch(src, { signal: controller.signal });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        target = path.join(epDir, `${ep.id}.${extFrom(src, res.headers.get('content-type') || '')}`);
        const stopAt = setTimeout(() => controller.abort(), seconds * 1000);
        try {
          const body = Readable.fromWeb(res.body);
          let total = 0;
          body.on('data', (chunk) => {
            total += chunk.length;
            if (total > MAX_EPISODE) controller.abort();
          });
          await pipeline(body, fs.createWriteStream(target));
        } catch (err) {
          if (err.name !== 'AbortError' && !controller.signal.aborted) throw err;
        } finally {
          clearTimeout(stopAt);
        }
      }
      if (!fs.existsSync(target) || fs.statSync(target).size < 10_000) throw new Error('rien n’a été reçu');
      await finishEpisode(ep, target);
      notify({ title: 'Onda — enregistrement prêt', body: ep.title, key: occ.key, episodeId: ep.id });
    } catch (err) {
      ep.status = 'error';
      ep.error = String(err.message || err).slice(0, 300);
      changed();
    } finally {
      recordings.delete(occ.key);
    }
  }

  // ── L'heure est venue ───────────────────────────────────────────────────────
  async function due(show, occ, { force = false } = {}) {
    state.notified[occ.key] = Date.now();
    save();
    if (show.record) {
      record(show, occ);
      return;
    }
    // Air Focus joue : on attend la fin du Boost (au plus 3 h).
    if (!force && state.settings.respectFocus && isFocusBusy() && !show.autoplay) {
      deferred.set(occ.key, { show, occ, until: Date.now() + 3 * 3600_000 });
      return;
    }
    let episode = null;
    if (show.id !== MATINALE_ID && show.source.type !== 'stream') {
      episode = await ensureEpisode(show, occ).catch(() => null);
    }
    const payload = { type: 'due', key: occ.key, showId: show.id, at: occ.at, episodeId: episode?.id || null, autoplay: show.autoplay };
    sendUi(payload);
    if (state.settings.notify) {
      const what = episode ? episode.title : show.source.type === 'stream' ? 'En direct' : show.id === MATINALE_ID ? 'Météo et tes émissions' : 'Épisode indisponible';
      notify({ title: `C'est l'heure : ${show.name}`, body: what, key: occ.key, silent: show.autoplay });
    }
  }

  function prefetchable(show) {
    return show.id !== MATINALE_ID && !show.record && ['rss', 'media', 'file'].includes(show.source.type);
  }

  // Un seul minuteur, réglé sur le prochain événement.
  function schedule() {
    clearTimeout(timer);
    if (!active) return;
    const now = Date.now();
    const s = state.settings;
    const occs = upcoming(allShows(), now - 60_000, now + 2 * DAY);
    let next = now + 15 * 60_000; // filet : on recalcule au moins tous les quarts d'heure
    for (const occ of occs) {
      const show = showById(occ.showId);
      if (!show) continue;
      const prefetchAt = occ.at - s.prefetchMinutes * 60_000;
      if (prefetchable(show) && !jobs.has(occ.key) && !state.episodes.some((e) => e.occurrence === occ.key && e.status !== 'error')) {
        if (prefetchAt <= now) ensureEpisode(show, occ).catch(() => {});
        else next = Math.min(next, prefetchAt);
      }
      // La matinale prépare les épisodes de ses émissions.
      if (show.id === MATINALE_ID && prefetchAt <= now && !state.notified[`${occ.key}:prep`]) {
        state.notified[`${occ.key}:prep`] = now;
        for (const id of s.matinale.showIds) {
          const inner = state.shows.find((x) => x.id === id);
          if (inner && prefetchable(inner)) ensureEpisode(inner, { ...occ, key: `${occ.key}:${id}`, showId: id }).catch(() => {});
        }
      }
      if (!state.notified[occ.key]) {
        if (occ.at <= now) due(show, occ);
        else next = Math.min(next, occ.at);
      }
    }
    for (const [key, d] of deferred) {
      if (!isFocusBusy() || Date.now() > d.until) {
        deferred.delete(key);
        due(d.show, d.occ, { force: true });
      } else next = Math.min(next, now + 60_000);
    }
    state.lastCheck = now;
    save();
    timer = setTimeout(schedule, Math.max(1000, Math.min(next - now + 200, 15 * 60_000)));
  }

  // Ce qui est passé pendant qu'Orbit était fermé.
  function detectMissed() {
    if (!state.settings.missed) return;
    const now = Date.now();
    const from = Math.max(state.lastCheck || now - 12 * 3600_000, now - 24 * 3600_000);
    const missed = upcoming(allShows(), from, now - 60_000).filter((o) => !state.notified[o.key]);
    for (const o of missed) state.notified[o.key] = now;
    if (!missed.length) return;
    state.missed = [...missed.map((o) => ({ key: o.key, showId: o.showId, at: o.at })), ...state.missed].slice(0, 20);
    const names = [...new Set(missed.map((o) => showById(o.showId)?.name).filter(Boolean))];
    notify({ title: 'Onda — émissions manquées', body: `Pendant l'absence d'Orbit : ${names.join(', ')}. Les écouter maintenant ?`, key: 'missed' });
    // Les épisodes manqués restent à portée de clic.
    for (const o of missed) {
      const show = showById(o.showId);
      if (show && prefetchable(show)) ensureEpisode(show, o).catch(() => {});
    }
  }

  // ── Conservation ────────────────────────────────────────────────────────────
  function cleanup(playingId = null) {
    const now = Date.now();
    const keep = [playingId];
    for (const o of upcoming(allShows(), now, now + DAY)) {
      const ep = state.episodes.find((e) => e.occurrence === o.key);
      if (ep) keep.push(ep.id);
    }
    const victims = retentionVictims(state.episodes, state.settings, now, keep);
    // Échecs et entrées orphelines de plus d'un jour.
    for (const e of state.episodes) if (e.status === 'error' && now - e.addedAt > DAY) victims.push(e.id);
    if (!victims.length) return;
    for (const id of victims) removeEpisode(id, false);
    changed();
  }

  function removeEpisode(id, notifyChange = true) {
    const i = state.episodes.findIndex((e) => e.id === id);
    if (i < 0) return false;
    const [ep] = state.episodes.splice(i, 1);
    if (ep.file && ep.file.startsWith(epDir)) fs.rm(ep.file, { force: true }, () => {});
    if (notifyChange) changed();
    return true;
  }

  // ── Musique entre deux émissions ────────────────────────────────────────────
  let musicCache = { folder: null, at: 0, files: [] };
  function musicFiles() {
    const folder = state.settings.musicFolder;
    if (!folder) return [];
    if (musicCache.folder === folder && Date.now() - musicCache.at < 5 * 60_000) return musicCache.files;
    const out = [];
    const walk = (d, depth) => {
      let entries = [];
      try {
        entries = fs.readdirSync(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (out.length >= 500) return;
        const p = path.join(d, e.name);
        if (e.isDirectory() && depth < 2 && !e.name.startsWith('.')) walk(p, depth + 1);
        else if (e.isFile() && AUDIO_FILE.test(e.name)) out.push(p);
      }
    };
    walk(folder, 0);
    musicCache = { folder, at: Date.now(), files: out.sort() };
    return musicCache.files;
  }

  // Fichier à servir pour onda-media://episode/<id> ou onda-media://music/<n>.
  function mediaPath(kind, id) {
    if (kind === 'episode') {
      const ep = state.episodes.find((e) => e.id === id && e.status === 'ready');
      return ep?.file && ep.file.startsWith(epDir) ? ep.file : null;
    }
    if (kind === 'music') {
      const files = musicFiles();
      return files.length ? files[Math.abs(Number(id) || 0) % files.length] : null;
    }
    return null;
  }

  // ── Vue pour l'interface ────────────────────────────────────────────────────
  function view() {
    const now = Date.now();
    const occs = upcoming(allShows(), now - 3 * 3600_000, now + 7 * DAY);
    const durations = {};
    for (const o of occs) {
      const ep = state.episodes.find((e) => e.occurrence === o.key);
      if (ep?.duration) durations[o.key] = Math.ceil(ep.duration / 60);
    }
    return {
      shows: state.shows,
      matinale: matinaleShow(state.settings),
      settings: state.settings,
      episodes: state.episodes.map(({ file, ...e }) => ({ ...e, hasFile: Boolean(file) })),
      upcoming: occs.map((o) => ({
        ...o,
        episodeId: state.episodes.find((e) => e.occurrence === o.key)?.id || null,
        fetching: jobs.has(o.key),
        recording: recordings.has(o.key),
      })),
      pairs: chainablePairs(occs.filter((o) => o.at > now - 3600_000), state.settings.gapMinutes, durations),
      missed: state.missed,
      tools: { ffmpeg: Boolean(downloader.ffmpegLocation?.()) },
      musicCount: musicFiles().length,
      diskBytes: state.episodes.reduce((s, e) => s + (e.size || 0), 0),
    };
  }

  // ── Actions de l'interface ──────────────────────────────────────────────────
  const actions = {
    state: () => view(),

    saveShow({ show }) {
      const clean = normalizeShow(show, () => newId('s'));
      if (!clean) return { ok: false, reason: 'invalid' };
      const i = state.shows.findIndex((s) => s.id === clean.id);
      if (i >= 0) state.shows[i] = clean;
      else if (state.shows.length >= MAX_SHOWS) return { ok: false, reason: 'too-many' };
      else state.shows.push(clean);
      changed();
      schedule();
      return { ok: true, show: clean };
    },

    // Abonnements d'une autre app : importés EN PAUSE (à 8 h en semaine, un
    // nouvel épisode) — il reste à choisir l'heure de chacun.
    importOpml({ xml }) {
      const feeds = parseOpml(xml);
      const known = new Set(state.shows.map((s) => s.source.url));
      let added = 0;
      for (const f of feeds) {
        if (known.has(f.url) || state.shows.length >= MAX_SHOWS) continue;
        const show = normalizeShow({ name: f.title, source: { type: 'rss', url: f.url }, pick: 'new', at: '08:00', days: [1, 2, 3, 4, 5], enabled: false }, () => newId('s'));
        if (show) {
          state.shows.push(show);
          known.add(f.url);
          added += 1;
        }
      }
      if (added) {
        changed();
        schedule();
      }
      return { ok: true, found: feeds.length, added };
    },

    exportOpml: () => ({ ok: true, xml: buildOpml(state.shows) }),

    deleteShow({ id }) {
      state.shows = state.shows.filter((s) => s.id !== id);
      state.settings.matinale.showIds = state.settings.matinale.showIds.filter((x) => x !== id);
      changed();
      schedule();
      return { ok: true };
    },

    saveSettings({ settings }) {
      state.settings = normalizeSettings({ ...state.settings, ...settings });
      changed();
      schedule();
      cleanup();
      return { ok: true, settings: state.settings };
    },

    async preview({ url, type }) {
      const href = safeUrl(url);
      if (!href) return { ok: false, reason: 'invalid-url' };
      let kind = type || classifySource(href);
      try {
        if (kind === 'stream') return { ok: true, type: kind, title: '', items: [] };
        if (kind === 'media' || kind === 'rss') {
          // Un « media » qui est en fait un flux RSS (adresse sans indice).
          if (kind === 'media') {
            const head = await net.fetch(href, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(15_000) }).catch(() => null);
            const ct = head?.headers.get('content-type') || '';
            if (/xml|rss|atom/.test(ct)) kind = 'rss';
            else if (/^audio\//.test(ct)) kind = /mpegurl|scpls/.test(ct) ? 'stream' : 'file';
            head?.body?.cancel?.();
          }
        }
        const list = await listSource({ type: kind, url: href });
        return { ok: true, type: kind, title: list.title, items: list.items.slice(0, 5).map(({ title, published, duration }) => ({ title, published, duration })) };
      } catch (err) {
        return { ok: false, type: kind, reason: String(err.message || err).slice(0, 200) };
      }
    },

    async fetchNow({ showId }) {
      const show = showById(showId);
      if (!show || !prefetchable(show)) return { ok: false, reason: 'not-fetchable' };
      const now = Date.now();
      const occ = upcoming([show], now - 12 * 3600_000, now + 8 * DAY).find((o) => o.at > now - 3 * 3600_000)
        || { showId, at: now, key: `${showId}@now-${now}`, duration: show.duration };
      try {
        const ep = await ensureEpisode(show, occ);
        return { ok: true, episodeId: ep.id };
      } catch (err) {
        return { ok: false, reason: String(err.message || err) };
      }
    },

    // « Écouter plus tard » : une adresse quelconque (clic droit, palette,
    // assistant) → l'audio est récupéré dans la file.
    async addLink({ url, title }) {
      const href = safeUrl(url);
      if (!href) return { ok: false, reason: 'invalid-url' };
      const kind = classifySource(href);
      if (kind === 'stream') return { ok: false, reason: 'stream' };
      if (kind === 'rss') {
        const { items, title: feedTitle } = await listSource({ type: 'rss', url: href }).catch(() => ({ items: [] }));
        if (!items.length) return { ok: false, reason: 'empty-feed' };
        const ep = addEpisode({ title: `${feedTitle ? `${feedTitle} — ` : ''}${items[0].title}`, url: items[0].url, guid: items[0].guid, origin: 'link' });
        downloadInto(ep, items[0].url, 'direct').catch(() => {});
        return { ok: true, episodeId: ep.id };
      }
      const ep = addEpisode({ title: String(title || '').slice(0, 200) || href, url: href, guid: href, origin: 'link' });
      if (!title && kind === 'media') {
        downloader.fetchMediaTitle(href).then((t) => {
          if (t) {
            ep.title = t;
            changed();
          }
        }).catch(() => {});
      }
      downloadInto(ep, href, kind === 'media' ? 'media' : 'direct').catch(() => {});
      return { ok: true, episodeId: ep.id };
    },

    deleteEpisode: ({ id }) => ({ ok: removeEpisode(id) }),

    pinEpisode({ id, pinned }) {
      const ep = state.episodes.find((e) => e.id === id);
      if (!ep) return { ok: false };
      ep.pinned = pinned === true;
      changed();
      return { ok: true };
    },

    progress({ id, position }) {
      const ep = state.episodes.find((e) => e.id === id);
      if (ep) {
        ep.position = Math.max(0, Number(position) || 0);
        save();
      }
      return { ok: true };
    },

    listened({ id, playingId }) {
      const ep = state.episodes.find((e) => e.id === id);
      if (ep) {
        ep.listenedAt = Date.now();
        ep.position = 0;
      }
      changed();
      setTimeout(() => cleanup(playingId), 1000);
      return { ok: true };
    },

    dismissMissed({ key }) {
      state.missed = key ? state.missed.filter((m) => m.key !== key) : [];
      changed();
      return { ok: true };
    },

    chain({ chainKey, value }) {
      if (!/^[\w-]{1,40}>[\w-]{1,40}$/.test(String(chainKey))) return { ok: false };
      state.settings.chains = { ...state.settings.chains, [chainKey]: value === true };
      changed();
      return { ok: true };
    },

    stopRecording({ key }) {
      recordings.get(key)?.stop();
      return { ok: true };
    },

    async geocode({ city }) {
      const name = String(city || '').trim().slice(0, 80);
      if (!name) return { ok: false };
      const url = `https://geocoding-api.open-meteo.com/v1/search?count=1&language=fr&name=${encodeURIComponent(name)}`;
      try {
        const { text } = await fetchText(url, 256 * 1024);
        const hit = JSON.parse(text)?.results?.[0];
        if (!hit) return { ok: false, reason: 'not-found' };
        return { ok: true, city: hit.name, country: hit.country || '', lat: hit.latitude, lon: hit.longitude };
      } catch (err) {
        return { ok: false, reason: String(err.message || err) };
      }
    },

    // Ma matinale : texte d'ouverture (météo) + épisodes prêts de ses émissions.
    async matinale() {
      const m = state.settings.matinale;
      let weather = '';
      if (Number.isFinite(m.lat) && Number.isFinite(m.lon)) {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${m.lat}&longitude=${m.lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`;
        try {
          weather = weatherSentence(JSON.parse((await fetchText(url, 256 * 1024)).text), m.city);
        } catch {
          weather = '';
        }
      }
      const now = Date.now();
      const episodes = [];
      for (const id of m.showIds) {
        const show = state.shows.find((s) => s.id === id);
        if (!show) continue;
        const ready = state.episodes.find((e) => e.showId === id && e.status === 'ready' && !e.listenedAt && now - e.addedAt < 2 * DAY);
        if (ready) episodes.push({ id: ready.id, show: show.name });
        else if (show.source.type === 'stream') episodes.push({ stream: show.source.url, show: show.name, minutes: show.duration });
      }
      return { ok: true, weather, episodes, musicMinutes: m.musicMinutes };
    },

    musicInfo: () => ({ ok: true, count: musicFiles().length, folder: state.settings.musicFolder }),

    async resolveStream({ url }) {
      const href = safeUrl(url);
      if (!href) return { ok: false };
      try {
        return { ok: true, url: await streamUrl(href) };
      } catch {
        return { ok: true, url: href };
      }
    },
  };

  return {
    start() {
      load();
      active = true;
      detectMissed();
      cleanup();
      schedule();
      // Ménage horaire (épisodes écoutés, disque plein).
      housekeeping = setInterval(() => cleanup(), 3600_000);
      housekeeping.unref?.();
    },
    stop() {
      active = false;
      clearTimeout(timer);
      clearInterval(housekeeping);
      if (saveTimer) writeNow();
      for (const r of recordings.values()) r.stop();
    },
    // Retour de veille de l'ordinateur : l'horloge a sauté.
    resync: () => schedule(),
    async call(action, payload = {}) {
      const fn = actions[action];
      if (!fn) return { ok: false, reason: 'unknown-action' };
      try {
        return await fn(payload || {});
      } catch (err) {
        return { ok: false, reason: String(err.message || err).slice(0, 300) };
      }
    },
    setMusicFolder(folder) {
      state.settings.musicFolder = folder;
      changed();
    },
    mediaPath,
    occurrencesOf,
    isActive: () => active,
  };
}
