// ---------------------------------------------------------------------------
// Lecteur d'Onda — joue dans la page de l'app, qu'Orbit garde en vie même
// quand elle est cachée. Une file d'éléments :
//   episode : un fichier récupéré (ou d'un dossier) — reprise à la seconde,
//             vitesse, saut des silences, volume égalisé ;
//   stream  : une radio en direct, jusqu'à une heure donnée ;
//   speech  : un texte lu par la voix d'Orbit (Ma matinale) ;
//   filler  : de la musique entre deux émissions, jusqu'à une heure donnée ;
//   occurrence : un passage, résolu au moment de jouer.
// Quand une émission se termine et que la suivante est proche, le lecteur
// propose (ou applique, selon le réglage) de la musique pour enchaîner — ce
// n'est jamais obligatoire.
// ---------------------------------------------------------------------------
import { call } from './host.js';
import { state, changed } from './store.js';
import { normalizeGain, skipTarget, MATINALE_ID, matinaleIntro, classifyUrl } from './lib.js';
import * as engine from './engine.js';
import { createMusic } from './music.js';

export const ps = {
  item: null,
  queue: [],
  playing: false,
  position: 0,
  duration: 0,
  error: '',
  sleepUntil: null,
  sleepAtEnd: false,
};
const listeners = new Set();
export const onPlayer = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

let audio = null;
let video = null;
let filler = null; // { stop } — musique d'enchaînement
let fillerAudio = null;
let fadeTimer = null;
let untilTimer = null;
let sleepTimer = null;
let lastSaved = 0;
const prompts = new Map(); // id de carte → { kind, occ?, pair? }
const chainedOccurrences = new Set();
let promptSeq = 0;

const settings = () => state.settings;

function wantsVideo() {
  return ps.item?.kind === 'episode' && engine.episodeById(ps.item.id)?.video === true;
}

function currentMedia() {
  return wantsVideo() ? video : audio;
}

function makeMedia(kind) {
  const media = kind === 'video' ? document.createElement('video') : new Audio();
  media.preload = 'auto';
  media.preservesPitch = true;
  if (kind === 'video') {
    media.playsInline = true;
    // Les commandes sont celles d'Onda (barre du lecteur, vignette).
    media.controls = false;
    media.className = 'onda-video';
  }
  media.addEventListener('timeupdate', onTime);
  media.addEventListener('ended', () => media === currentMedia() && finishItem(true));
  media.addEventListener('error', () => {
    if (media !== currentMedia() || !ps.item || ps.item.kind === 'speech' || ps.item.kind === 'filler') return;
    publish({ error: 'Lecture impossible : le fichier ou le flux ne répond pas.' });
    finishItem(false);
  });
  media.addEventListener('loadedmetadata', () => {
    if (media === currentMedia()) publish({ duration: Number.isFinite(media.duration) ? media.duration : 0 });
  });
  media.addEventListener('play', () => media === currentMedia() && publish({ playing: true }));
  media.addEventListener('pause', () => media === currentMedia() && publish({ playing: false }));
  return media;
}

function el() {
  const kind = wantsVideo() ? 'video' : 'audio';
  if (kind === 'video' && !video) video = makeMedia('video');
  if (kind === 'audio' && !audio) audio = makeMedia('audio');
  const media = kind === 'video' ? video : audio;
  const other = kind === 'video' ? audio : video;
  if (other) {
    if (!other.paused) other.pause();
    if (other.hasAttribute('src')) {
      other.removeAttribute('src');
      other.load();
    }
  }
  return media;
}

export function videoElement() {
  if (!video) video = makeMedia('video');
  return video;
}

// ── Diffusion de l'état (interface d'Onda, mini-lecteur d'Orbit) ─────────────
const channel = new BroadcastChannel('onda-player');
let appVisible = false;
export function setAppVisible(visible) { appVisible = visible; pushStatus(); }
channel.onmessage = (event) => {
  if (event.data?.type === 'sync') pushStatus();
  if (event.data?.type === 'toggle') togglePause();
  if (event.data?.type === 'next') next();
  if (event.data?.type === 'stop') stop();
};
let statusTimer = null;
function publish(patch = {}) {
  Object.assign(ps, patch);
  for (const fn of listeners) fn(ps);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(pushStatus, 120);
  updateMediaSession();
}

// Image pour le mini-lecteur (Onda fermée) : il rejoue la vidéo sans le son,
// calée sur la lecture d'ici.
function videoState() {
  if (!wantsVideo() || !video?.currentSrc) return null;
  return { src: video.currentSrc, time: video.currentTime, playing: !video.paused, rate: video.playbackRate };
}

let lastVideoPush = 0;
function pushStatus() {
  lastVideoPush = Date.now();
  channel.postMessage({ type: 'state', item: ps.item ? { title: ps.item.title, playing: ps.playing } : null, visible: appVisible, video: videoState() });
  call('app', 'setStatus', { status: null });
}

export const isVideoPlaying = () => wantsVideo();

export const playingEpisodeId = () => (ps.item?.kind === 'episode' ? ps.item.id : null);
export const queuedEpisodeIds = () => ps.queue.filter((q) => q.kind === 'episode').map((q) => q.id);

function baseVolume(ep) {
  const s = settings();
  const gain = s.normalize !== false && ep?.analysis ? normalizeGain(ep.analysis.meanDb) : 1;
  return Math.min(1, s.volume * gain);
}

function fadeTo(media, target, seconds, done) {
  clearInterval(fadeTimer);
  const start = media.volume;
  const steps = Math.max(1, Math.round(seconds * 10));
  let n = 0;
  fadeTimer = setInterval(() => {
    n += 1;
    media.volume = Math.min(1, Math.max(0, start + ((target - start) * n) / steps));
    if (n >= steps) {
      clearInterval(fadeTimer);
      done?.();
    }
  }, 100);
}

function onTime(event) {
  if (!ps.item || ps.item.kind !== 'episode') return;
  // Mini-lecteur avec image : recalage toutes les 2 s.
  if (!appVisible && wantsVideo() && Date.now() - lastVideoPush > 2000) pushStatus();
  const media = event.currentTarget;
  if (media !== currentMedia()) return;
  const t = media.currentTime;
  const ep = engine.episodeById(ps.item.id);
  if (!ep?.video && settings().skipSilence && ep?.analysis?.silences?.length) {
    const target = skipTarget(ep.analysis.silences, t);
    if (target !== null) media.currentTime = target;
  }
  const now = Date.now();
  if (now - lastSaved > 10000) {
    lastSaved = now;
    engine.progress(ps.item.id, t);
  }
  ps.position = t;
  for (const fn of listeners) fn(ps);
}

// Deux musiques en même temps, c'est du bruit : on coupe le Boost Air Focus.
function quietOthers() {
  if (engine.focusState().playing) call('focus', 'stop', { fade: 1.5 });
}

async function mediaUrl(ep) {
  if (ep.src?.type === 'file') return (await call('files', 'url', { file: ep.src.file, kind: ep.video ? 'video' : 'audio' })).url || null;
  if (ep.src?.type === 'folder') return (await call('folders', 'url', { id: ep.src.folderId, rel: ep.src.rel })).url || null;
  return null;
}

async function streamUrl(url) {
  if (!/\.(m3u|pls)(\?|$)/i.test(url)) return url;
  const res = await call('net', 'fetch', { url, maxBytes: 64 * 1024 });
  const line = String(res.text || '').split(/\r?\n/).map((l) => l.replace(/^File\d+=/i, '').trim()).find((l) => /^https?:\/\//i.test(l));
  return line || url;
}

// ── Éléments ─────────────────────────────────────────────────────────────────
async function startPlain(next, { fadeIn = false } = {}) {
  stopFiller(0.6);
  clearTimeout(untilTimer);
  ps.item = next;
  publish({ error: '', duration: 0, position: 0 });
  if (!next) {
    publish({ playing: false });
    return;
  }
  quietOthers();
  const media = el();
  if (next.kind === 'episode') {
    const ep = engine.episodeById(next.id);
    const url = ep?.status === 'ready' ? await mediaUrl(ep) : null;
    if (!url) {
      publish({ error: ep?.status === 'downloading' ? 'Épisode pas encore prêt.' : 'Fichier introuvable.' });
      return finishItem(false);
    }
    media.src = url;
    media.playbackRate = settings().speed || 1;
    const vol = baseVolume(ep);
    media.volume = fadeIn ? 0 : vol;
    media.addEventListener(
      'loadedmetadata',
      () => {
        if (ep.position > 5 && (!media.duration || ep.position < media.duration - 20)) media.currentTime = ep.position;
      },
      { once: true },
    );
    await media.play().catch(() => publish({ playing: false }));
    if (fadeIn) fadeTo(media, vol, 12);
    return;
  }
  if (next.kind === 'jingle') {
    media.src = next.url;
    media.playbackRate = 1;
    media.volume = Math.min(1, settings().volume * (settings().normalize ? normalizeGain(next.meanDb) : 1));
    await media.play().catch(() => finishItem(true));
    return;
  }
  if (next.kind === 'stream') {
    media.src = await streamUrl(next.url);
    media.playbackRate = 1;
    media.volume = fadeIn ? 0 : baseVolume(null);
    await media.play().catch(() => publish({ playing: false }));
    if (fadeIn) fadeTo(media, baseVolume(null), 12);
    if (next.until) untilTimer = setTimeout(() => fadeTo(media, 0, 4, () => finishItem(true)), Math.max(0, next.until - Date.now()));
    return;
  }
  if (next.kind === 'speech') {
    media.pause();
    publish({ playing: true });
    await call('tts', 'speak', { text: next.text });
    if (ps.item === next) finishItem(true);
    return;
  }
  if (next.kind === 'filler') {
    media.pause();
    await startFiller(next.mode, next.until);
  }
}

function finishItem(completed) {
  const done = ps.item;
  // Minuterie « fin de l'épisode » : on s'arrête là.
  if (ps.sleepAtEnd && completed) {
    clearSleep();
    stop();
    return;
  }
  if (done?.kind === 'episode' && completed) engine.listened(done.id);
  if (done?.occKey && !ps.queue.some((q) => q.occKey === done.occKey)) chainedOccurrences.delete(done.occKey);
  if (ps.queue.length) {
    const next = ps.queue.shift();
    startItem(next);
    return;
  }
  ps.item = null;
  publish({ playing: false });
  if (completed && done?.occKey) offerChain(done);
}

// ── Musique entre deux émissions ─────────────────────────────────────────────
async function startFiller(mode, until) {
  const stopAt = Math.max(Date.now() + 5000, Number(until) || Date.now() + 10 * 60000);
  publish({ playing: true });
  const vol = Math.min(1, settings().volume * 0.7);
  if (mode === 'music') {
    // Tes sources « Musique » : un morceau après l'autre, sans répéter.
    const played = [];
    const first = await engine.nextPoolTrack('music', played);
    if (first) {
      fillerAudio = new Audio();
      fillerAudio.volume = 0;
      const playTrack = (track) => {
        if (!fillerAudio || !track) return;
        played.push(track.key);
        if (played.length > 40) played.shift();
        fillerAudio.src = track.url;
        fillerAudio.play().catch(() => {});
        publish({ fillerTitle: track.title });
      };
      const nextTrack = async () => playTrack(await engine.nextPoolTrack('music', played));
      fillerAudio.addEventListener('ended', nextTrack);
      fillerAudio.addEventListener('error', nextTrack);
      playTrack(first);
      fadeTo(fillerAudio, vol, 3);
    } else mode = 'generated';
  }
  if (mode === 'stream' && settings().fillerStream) {
    fillerAudio = new Audio();
    fillerAudio.volume = 0;
    fillerAudio.src = await streamUrl(settings().fillerStream);
    await fillerAudio.play().catch(() => {});
    fadeTo(fillerAudio, vol, 3);
  } else if (mode === 'generated' || (mode === 'stream' && !settings().fillerStream)) {
    filler = createMusic({ volume: vol });
    await filler.start();
  }
  untilTimer = setTimeout(() => finishItem(true), Math.max(0, stopAt - Date.now()));
}

function stopFiller(fade = 1) {
  if (filler) {
    filler.stop(fade);
    filler = null;
  }
  if (fillerAudio) {
    const a = fillerAudio;
    fillerAudio = null;
    const start = a.volume;
    let n = 0;
    const t = setInterval(() => {
      n += 1;
      a.volume = Math.max(0, start * (1 - n / 10));
      if (n >= 10) {
        clearInterval(t);
        a.pause();
        a.removeAttribute('src');
      }
    }, fade * 100);
  }
}

function fillerMode() {
  const s = settings();
  const hasMusic = engine.poolSources('music').length > 0;
  if (s.filler === 'music' || (s.filler === 'ask' && hasMusic)) return hasMusic ? 'music' : 'generated';
  if (s.filler === 'stream' && s.fillerStream) return 'stream';
  return 'generated';
}

// Fin d'une émission : la suivante est-elle assez proche pour enchaîner ?
function offerChain(done) {
  const pair = engine.view().pairs.find((p) => p.from.key === done.occKey && p.to.at > Date.now());
  if (!pair) return;
  const s = settings();
  const remembered = s.chains?.[pair.chainKey];
  if (s.filler === 'none' || remembered === false) return;
  if (remembered === true || s.filler !== 'ask') {
    chainTo(pair);
    return;
  }
  const title = engine.showById(pair.to.showId)?.name || 'l’émission suivante';
  const minutes = Math.max(1, Math.round((pair.to.at - Date.now()) / 60000));
  prompt({ kind: 'chain', pair }, {
    title: `« ${title} » dans ${minutes} min`,
    body: 'De la musique d’ici là, comme à la radio ?',
    actions: [
      { id: 'chainNever', label: 'Jamais pour ces deux' },
      { id: 'chainNo', label: 'Non' },
      { id: 'chainAlways', label: 'Toujours' },
      { id: 'chainYes', label: 'Oui', icon: 'music', primary: true },
    ],
    timeout: Math.min(600, minutes * 60),
  });
}

function chainTo(pair) {
  const next = pair.to;
  ps.queue = [];
  chainedOccurrences.clear();
  startItem({ kind: 'filler', mode: fillerMode(), until: next.at, title: 'Musique d’enchaînement' });
  // À l'heure, l'émission suivante démarre toute seule (si réglé ainsi).
  if (settings().autoChain !== false) {
    chainedOccurrences.add(next.key);
    ps.queue.push({ kind: 'occurrence', occ: next, title: engine.showById(next.showId)?.name || 'Émission' });
  }
  publish();
}

// ── Cartes d'Orbit ───────────────────────────────────────────────────────────
function prompt(ctx, card) {
  promptSeq += 1;
  const id = `p${promptSeq}`;
  prompts.set(id, ctx);
  call('app', 'prompt', { prompt: { id, ...card } });
  return id;
}

export function answerPrompt(promptId, action) {
  const ctx = prompts.get(promptId);
  prompts.delete(promptId);
  if (!ctx) return;
  if (ctx.kind === 'due') {
    if (action === 'listen') playOccurrence(ctx.occ);
    if (action === 'after') {
      if (!ps.item) playOccurrence(ctx.occ);
      else if (!ps.queue.some((q) => q.kind === 'occurrence' && q.occ.key === ctx.occ.key)) {
        ps.queue.unshift({ kind: 'occurrence', occ: ctx.occ, title: engine.showById(ctx.occ.showId)?.name || 'Émission' });
        publish();
      }
    }
    return;
  }
  if (ctx.kind === 'chain') {
    if (action === 'chainAlways' || action === 'chainNever') engine.setChain(ctx.pair.chainKey, action === 'chainAlways');
    if (action === 'chainYes' || action === 'chainAlways') chainTo(ctx.pair);
  }
}

// ── L'heure est venue (appelé par le moteur) ─────────────────────────────────
export function onDue(show, occ, episodes) {
  // Un enchaînement automatique a déjà réservé ce passage. L'horloge ne doit
  // ni le redemander ni l'ajouter une seconde fois pendant son démarrage.
  if (chainedOccurrences.has(occ.key)
    || ps.item?.occKey === occ.key
    || ps.queue.some((q) => (q.kind === 'occurrence' && q.occ.key === occ.key) || q.occKey === occ.key)) return;
  const full = engine.view().upcoming.find((o) => o.key === occ.key) || { ...occ, episodes: episodes.map((e) => e.id) };
  const what = episodes.length
    ? episodes.map((e) => e.title).join(' · ')
    : show.source.kind === 'stream'
      ? 'En direct'
      : show.id === MATINALE_ID
        ? 'Météo et tes émissions'
        : `Indisponible : ${state.checks[occ.key]?.reason || 'rien trouvé'}`;
  const playable = episodes.length || show.source.kind === 'stream' || show.id === MATINALE_ID;
  const busy = Boolean(ps.item);
  if (playable && show.start === 'auto') {
    playOccurrence(full, { fadeIn: true });
    if (settings().notify) call('notify', 'show', { title: `Onda — ${show.name}`, body: what, tag: `occ:${occ.key}`, silent: true });
    return;
  }
  if (playable && (show.start === 'after' || show.start === 'queue')) {
    if (!busy) playOccurrence(full, { fadeIn: true });
    else {
      const entry = { kind: 'occurrence', occ: full, title: show.name };
      if (show.start === 'after') ps.queue.unshift(entry);
      else ps.queue.push(entry);
      publish();
    }
    if (settings().notify) call('notify', 'show', { title: `Onda — ${show.name}`, body: busy ? `${show.start === 'after' ? 'Juste après' : 'Dans la file'} : ${what}` : what, tag: `occ:${occ.key}`, silent: true });
    return;
  }
  // « Demander » (ou rien de prêt) : une carte et une notification.
  prompt({ kind: 'due', occ: full }, {
    title: `C’est l’heure : ${show.name}`,
    body: what,
    actions: playable ? [{ id: 'later', label: 'Plus tard' }, ...(busy ? [{ id: 'after', label: 'Juste après' }] : []), { id: 'listen', label: 'Écouter', icon: 'play', primary: true }] : [{ id: 'later', label: 'OK' }],
    timeout: 30 * 60,
  });
  if (settings().notify) call('notify', 'show', { title: `C’est l’heure : ${show.name}`, body: what, tag: `occ:${occ.key}` });
}

// ── Commandes publiques ──────────────────────────────────────────────────────
export function playEpisode(id, opts = {}) {
  const ep = engine.episodeById(id);
  ps.queue = [];
  chainedOccurrences.clear();
  return startItem({ kind: 'episode', id, title: ep?.title || 'Épisode', occKey: opts.occKey || ep?.occ || null, showId: ep?.showId || null }, opts);
}

export async function playOccurrence(occ, opts = {}) {
  const show = engine.showById(occ.showId);
  if (!show) return;
  if (!chainedOccurrences.has(occ.key)) chainedOccurrences.clear();
  if (show.id === MATINALE_ID) return playMatinale({ ...opts, occKey: occ.key });
  if (show.source.kind === 'stream') {
    if (!opts.queued) ps.queue = [];
    return startItem({ kind: 'stream', url: show.source.urls[0], title: show.name, until: (opts.queued ? Date.now() : occ.at) + show.duration * 60000, occKey: occ.key, showId: show.id }, opts);
  }
  let ids = (occ.episodes || []).filter((id) => engine.episodeById(id)?.status === 'ready');
  if (!ids.length) ids = state.episodes.filter((e) => (e.occ === occ.key || e.alsoOcc?.includes(occ.key)) && e.status === 'ready').map((e) => e.id);
  if (!ids.length) {
    publish({ error: `Récupération de « ${show.name} »…` });
    const eps = await engine.prepare(show, occ, { final: true }).catch(() => []);
    ids = eps.filter((e) => e.status === 'ready').map((e) => e.id);
  }
  if (!ids.length) {
    publish({ error: `« ${show.name} » : aucun épisode disponible pour l’instant.` });
    chainedOccurrences.delete(occ.key);
    return;
  }
  const items = ids.map((id) => ({ kind: 'episode', id, title: engine.episodeById(id)?.title || show.name, occKey: occ.key, showId: show.id }));
  // Habillage : un jingle juste avant l'émission (Réglages).
  if (settings().jingleBefore && show.category === 'show') {
    const jingle = await engine.nextPoolTrack('jingle');
    if (jingle) items.unshift({ kind: 'jingle', url: jingle.url, title: jingle.title, showId: jingle.showId, meanDb: jingle.meanDb });
  }
  ps.queue = [...items.slice(1), ...(opts.queued ? ps.queue : [])];
  return startPlain(items[0], opts);
}

export async function playMatinale(opts = {}) {
  const res = await engine.matinalePlan();
  const names = res.episodes.map((e) => e.show);
  const items = [{ kind: 'speech', text: matinaleIntro(Date.now(), res.weather, names, res.name), title: 'Ma matinale', occKey: opts.occKey || null }];
  for (const e of res.episodes) {
    if (e.id) items.push({ kind: 'episode', id: e.id, title: e.show, occKey: opts.occKey || null });
    else if (e.stream) items.push({ kind: 'stream', url: e.stream, title: e.show, until: Date.now() + e.minutes * 60000, occKey: opts.occKey || null });
  }
  if (res.musicMinutes) items.push({ kind: 'filler', mode: fillerMode(), minutes: res.musicMinutes, title: 'Musique' });
  const first = items.shift();
  ps.queue = [...items, ...(opts.queued ? ps.queue : [])];
  return startItem(first, opts);
}

// Assistant / palette : « joue <nom> » → prochain passage (ou le plus proche).
export async function playByName(name) {
  const q = String(name || '').trim().toLowerCase();
  if (q === 'matinale' || q === 'ma matinale') {
    playMatinale();
    return { ok: true, title: 'Ma matinale' };
  }
  const show = state.shows.find((s) => s.name.toLowerCase() === q) || state.shows.find((s) => s.name.toLowerCase().includes(q));
  if (!show) return { ok: false, error: `aucune émission « ${name} » ; émissions : ${state.shows.map((s) => s.name).join(', ') || 'aucune'}` };
  const now = Date.now();
  const occ = engine.view().upcoming.filter((o) => o.showId === show.id).sort((a, b) => Math.abs(a.at - now) - Math.abs(b.at - now))[0]
    || { key: `${show.id}@now-${now}`, showId: show.id, at: now, episodes: [] };
  await playOccurrence(occ);
  return { ok: true, title: show.name };
}

export function enqueueEpisode(id) {
  const ep = engine.episodeById(id);
  if (!ps.item) return playEpisode(id);
  ps.queue.push({ kind: 'episode', id, title: ep?.title || 'Épisode', showId: ep?.showId || null });
  publish();
}

export function removeFromQueue(index) {
  ps.queue.splice(index, 1);
  publish();
}

export function togglePause() {
  if (!ps.item) return;
  if (ps.item.kind === 'filler') {
    stop();
    return;
  }
  const media = el();
  if (media.paused) media.play().catch(() => {});
  else {
    media.pause();
    if (ps.item.kind === 'episode') engine.progress(ps.item.id, media.currentTime);
  }
}

export function seekBy(seconds) {
  if (ps.item?.kind !== 'episode') return;
  const media = el();
  media.currentTime = Math.max(0, Math.min((media.duration || 1e9) - 1, media.currentTime + seconds));
}

export function seekTo(seconds) {
  if (ps.item?.kind !== 'episode') return;
  el().currentTime = Math.max(0, seconds);
}

export function setSpeed(speed) {
  engine.saveSettings({ speed });
  if (currentMedia()) currentMedia().playbackRate = speed;
}

export function setVolume(volume) {
  engine.saveSettings({ volume });
  const v = Math.min(1, Math.max(0, volume));
  const media = currentMedia();
  if (media && ps.item && ps.item.kind !== 'filler') media.volume = Math.min(1, v * (ps.item.kind === 'episode' && settings().normalize ? normalizeGain(engine.episodeById(ps.item.id)?.analysis?.meanDb) : 1));
  filler?.setVolume(v * 0.7);
  if (fillerAudio) fillerAudio.volume = v * 0.7;
}

export function next() {
  if (!ps.item) return;
  currentMedia()?.pause();
  finishItem(ps.item.kind !== 'episode');
}

// Minuterie de sommeil : arrêt en fondu au bout de N minutes, ou à la fin de
// ce qui joue (minutes = 'end'). 0 / null : annulée.
function clearSleep() {
  clearTimeout(sleepTimer);
  sleepTimer = null;
  publish({ sleepUntil: null, sleepAtEnd: false });
}

export function setSleep(minutes) {
  clearSleep();
  if (minutes === 'end') {
    publish({ sleepAtEnd: true });
    return;
  }
  const m = Number(minutes);
  if (!m) return;
  const until = Date.now() + m * 60000;
  publish({ sleepUntil: until });
  sleepTimer = setTimeout(() => {
    clearSleep();
    const media = fillerAudio || currentMedia();
    if (media && !media.paused) fadeTo(media, 0, 8, () => stop());
    else stop();
  }, m * 60000);
}

export function stop() {
  clearTimeout(sleepTimer);
  if (ps.item?.kind === 'episode' && currentMedia()) engine.progress(ps.item.id, currentMedia().currentTime);
  if (ps.item?.kind === 'speech') call('tts', 'stop');
  ps.queue = [];
  chainedOccurrences.clear();
  ps.item = null;
  clearTimeout(untilTimer);
  clearInterval(fadeTimer);
  stopFiller(0.8);
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  if (video) {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  publish({ playing: false, sleepUntil: null, sleepAtEnd: false });
}

// Un élément « occurrence » dans la file se résout au moment de jouer :
// l'épisode a pu être récupéré entre-temps.
function startItem(next, opts) {
  if (next?.kind === 'occurrence') {
    const occ = engine.view().upcoming.find((o) => o.key === next.occ.key) || next.occ;
    return playOccurrence(occ, { ...opts, queued: true });
  }
  if (next?.kind === 'filler' && !next.until && next.minutes) next.until = Date.now() + next.minutes * 60000;
  return startPlain(next, opts);
}

// Lire une adresse tout de suite (assistant : « mets France Inter »).
export function playUrl(url, title) {
  ps.queue = [];
  return startItem({ kind: 'stream', url, title: title || url, until: null });
}
export const isStreamUrl = (url) => classifyUrl(url) === 'stream';

// ── Touches média ────────────────────────────────────────────────────────────
function updateMediaSession() {
  const media = navigator.mediaSession;
  if (!media) return;
  try {
    if (ps.item) {
      media.metadata = new MediaMetadata({ title: ps.item.title || 'Onda', artist: engine.showById(ps.item.showId)?.name || 'Onda', album: 'Onda' });
      media.playbackState = ps.playing ? 'playing' : 'paused';
      media.setActionHandler('play', togglePause);
      media.setActionHandler('pause', togglePause);
      media.setActionHandler('stop', stop);
      media.setActionHandler('seekforward', () => seekBy(30));
      media.setActionHandler('seekbackward', () => seekBy(-15));
      media.setActionHandler('nexttrack', next);
    } else {
      media.metadata = null;
      media.playbackState = 'none';
    }
  } catch {
    /* API partielle */
  }
}

// État modifié ailleurs (épisode supprimé…) : on rafraîchit les abonnés.
export const touch = () => changed();
