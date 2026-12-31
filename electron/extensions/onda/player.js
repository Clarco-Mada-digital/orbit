// ---------------------------------------------------------------------------
// Lecteur d'Onda — joue dans la page de l'app, qu'Orbit garde en vie même
// quand elle est cachée. Une file d'éléments :
//   episode : un fichier récupéré (ou d'un dossier) — reprise à la seconde,
//             vitesse, saut des silences, volume égalisé ;
//   stream  : un direct (radio, YouTube, Facebook), jusqu'à une heure donnée ;
//   speech  : un texte lu par la voix d'Orbit (Ma matinale) ;
//   filler  : de la musique entre deux émissions, jusqu'à une heure donnée ;
//   occurrence : un passage, résolu au moment de jouer ;
//   track   : un morceau de l'antenne (réserve musique, jingle, autre).
// L'ANTENNE (allumée) joue en continu ses rotations ; quand la file est vide,
// elle reprend. Les émissions passent à leur heure, puis l'antenne revient.
// Quand une émission se termine et que la suivante est proche, le lecteur
// propose (ou applique, selon le réglage) de la musique pour enchaîner — ce
// n'est jamais obligatoire.
// ---------------------------------------------------------------------------
import { call } from './host.js';
import { state, changed, save, voiceArgs } from './store.js';
import {
  normalizeGain, skipTarget, MATINALE_ID, matinaleIntro, ymd,
  liveSite, liveTarget, siteOf, safeUrl, isLocalAddress, classifyUrl, activeRotation, rotationSlots, announceDue, announceSlot, announceText, STEP_LABEL, voiceParams,
} from './lib.js';
import * as engine from './engine.js';
import { createMusic } from './music.js';
import { DirectPlayer, directUrl, isForbidden } from './direct.js';
import { performVoiceJingle } from './voice.js';

export const ps = {
  item: null,
  queue: [],
  playing: false,
  position: 0,
  duration: 0,
  error: '',
  sleepUntil: null,
  sleepAtEnd: false,
  antennaOn: false,
  antennaIdle: false,
};
const listeners = new Set();
export const onPlayer = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

let audio = null;
let video = null;
let direct = null; // lecteur d'un direct YouTube ou Facebook
let filler = null; // { stop } — musique d'enchaînement
let voicePerf = null; // jingle voix en cours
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

const isDirect = (item = ps.item) => item?.kind === 'stream' && Boolean(liveSite(item.url));

function currentMedia() {
  return isDirect() ? direct : wantsVideo() ? video : audio;
}

function makeMedia(kind) {
  const media = kind === 'direct' ? new DirectPlayer() : kind === 'video' ? document.createElement('video') : new Audio();
  media.preload = 'auto';
  media.preservesPitch = true;
  if (kind === 'video') {
    media.playsInline = true;
    // Les commandes sont celles d'Onda (barre du lecteur, vignette).
    media.controls = false;
    media.className = 'onda-video';
  }
  media.addEventListener('timeupdate', onTime);
  if (kind === 'direct') {
    // Pause ou reprise depuis le lecteur du site : ce n'est pas une coupure.
    media.addEventListener('hold', () => { if (live?.media === media) live.paused = true; });
    media.addEventListener('unhold', () => {
      if (live?.media !== media) return;
      live.paused = false;
      live.movedAt = Date.now();
    });
  }
  media.addEventListener('ended', () => {
    if (media !== currentMedia()) return;
    // Une vidéo précise est finie pour de bon ; une chaîne peut enchaîner.
    if (ps.item?.kind === 'stream' && !(isDirect() && liveTarget(ps.item.url)?.id)) liveLost();
    else finishItem(true);
  });
  media.addEventListener('error', () => {
    if (media === currentMedia() && ps.item?.kind === 'stream') {
      liveLost();
      return;
    }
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
  if (isDirect()) direct ||= makeMedia('direct');
  else if (wantsVideo()) video ||= makeMedia('video');
  else audio ||= makeMedia('audio');
  const media = currentMedia();
  for (const other of [audio, video, direct]) {
    if (!other || other === media) continue;
    if (!other.paused) other.pause();
    if (other.hasAttribute('src')) {
      other.removeAttribute('src');
      other.load();
    }
  }
  return media;
}

export const plainVideo = () => (video ||= makeMedia('video'));

// L'image à montrer : la vidéo de l'épisode, ou le cadre du direct.
export function videoElement() {
  if (isDirect()) return direct?.frame || null;
  return plainVideo();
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

export const isVideoPlaying = () => wantsVideo() || Boolean(isDirect() && (direct ||= makeMedia('direct')));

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

// `look` : l'adresse n'a pas joué telle quelle, c'est peut-être une liste
// (M3U, PLS) sans l'extension habituelle.
async function streamUrl(url, look = false) {
  if (!/\.(m3u|pls)(\?|$)/i.test(url)) {
    if (!look || !/mpegurl|scpls/i.test((await call('net', 'probe', { url })).type || '')) return url;
  }
  const res = await call('net', 'fetch', { url, maxBytes: 64 * 1024 });
  const line = String(res.text || '').split(/\r?\n/).map((l) => l.replace(/^File\d+=/i, '').trim()).find((l) => /^https?:\/\//i.test(l));
  // HLS : le navigateur lit la liste lui-même.
  return /#EXT-X-/.test(res.text || '') ? url : line || url;
}

// ── Direct ───────────────────────────────────────────────────────────────────
// Une radio ne « finit » pas : si le flux se coupe, on s'y reconnecte. On ne
// renonce que si elle ne répond vraiment plus.
const LIVE = { check: 3000, stall: 15000, steady: 10000, firstTries: 5, tries: 40, maxWait: 30000, siteStall: 60000, siteWait: 30000 };
let live = null; // { item, media, tries, played, paused, timer, watch, time, movedAt, since }

function startLive(media, item) {
  live = { item, media, tries: 0, played: false, paused: false, timer: null, time: 0, movedAt: Date.now(), since: Date.now() };
  live.watch = setInterval(watchLive, LIVE.check);
  return connectLive();
}

async function connectLive() {
  const l = live;
  if (!l) return;
  l.timer = null;
  l.connecting = true;
  const site = isDirect(l.item);
  const url = site ? await directUrl(l.item.url).catch(() => null) : await streamUrl(l.item.url, l.tries > 0);
  l.connecting = false;
  if (live !== l || l.paused) return;
  if (!url) {
    // Rien en direct : pas encore commencé, ou déjà fini.
    if (l.played && l.tries > 2) {
      publish({ error: '' });
      finishItem(true);
    } else liveLost();
    return;
  }
  l.media.src = url;
  l.media.playbackRate = 1;
  l.time = 0;
  l.movedAt = l.since = Date.now();
  // Un échec de chargement arrive par l'événement « error ».
  await l.media.play().catch(() => {});
}

// Le son avance-t-il ? Un flux peut se figer sans erreur ni fin.
function watchLive() {
  const l = live;
  if (!l || l.paused || l.timer || l.connecting) return;
  const now = Date.now();
  if (l.media.currentTime !== l.time) {
    l.time = l.media.currentTime;
    l.movedAt = now;
    if (l.time > 0) {
      l.played = true;
      if (ps.error) publish({ error: '' });
      if (now - l.since > LIVE.steady) l.tries = 0;
    }
  } else if (now - l.movedAt > (isDirect(l.item) ? LIVE.siteStall : LIVE.stall)) liveLost();
}

function liveLost() {
  const l = live;
  if (!l || l.paused || l.timer) return;
  const site = isDirect(l.item);
  if (site && isForbidden(l.media.code)) {
    finishItem(false);
    if (!ps.item) publish({ error: `« ${l.item.title} » : cette chaîne n’autorise la lecture que sur YouTube.` });
    return;
  }
  l.tries += 1;
  // Une émission commence souvent en retard : on l'attend, jusqu'à la fin de
  // son créneau s'il y en a un, dix minutes sinon.
  if (site && !l.played) {
    if (l.item.until || l.tries <= 20) {
      release(l.media);
      publish({ error: 'Pas encore en direct. Onda réessaie toutes les 30 secondes.' });
      l.timer = setTimeout(connectLive, LIVE.siteWait);
      return;
    }
    finishItem(false);
    if (!ps.item) publish({ error: `« ${l.item.title} » n’est pas en direct.` });
    return;
  }
  if (l.tries > (l.played ? LIVE.tries : LIVE.firstTries)) {
    finishItem(false);
    if (!ps.item) publish({ error: `« ${l.item.title} » ne répond pas. Vérifie la connexion ou l’adresse du flux.` });
    return;
  }
  publish({ error: 'Direct interrompu, reconnexion…' });
  l.timer = setTimeout(connectLive, Math.min(LIVE.maxWait, 500 * 2 ** (l.tries - 1)));
}

// Reprendre un direct après une pause : là où il en est, pas là où on l'a laissé.
function toggleLive() {
  live.paused = !live.paused;
  // YouTube et Facebook gèrent eux-mêmes la pause (et le retour au direct).
  if (isDirect(live.item) && live.media.src) {
    live.movedAt = Date.now();
    if (live.paused) live.media.pause();
    else live.media.play();
    return;
  }
  if (live.paused) {
    clearTimeout(live.timer);
    live.timer = null;
    release(live.media);
    publish({ playing: false, error: '' });
  } else connectLive();
}

function stopLive() {
  if (!live) return;
  clearTimeout(live.timer);
  clearInterval(live.watch);
  release(live.media); // sinon la radio continue d'arriver, sans être entendue
  live = null;
}

function release(media) {
  media.pause();
  media.removeAttribute('src');
  media.load();
}

let endFade = false; // fondu de fin d'un direct en cours
function endLiveAt(media, item) {
  untilTimer = setTimeout(() => {
    endFade = true;
    fadeTo(media, 0, 4, () => {
      endFade = false;
      if (ps.item === item) finishItem(true);
    });
  }, Math.max(0, item.until - Date.now()));
}

// ── Éléments ─────────────────────────────────────────────────────────────────
async function startPlain(next, { fadeIn = false } = {}) {
  stopFiller(0.6);
  stopVoice();
  stopLive();
  clearTimeout(untilTimer);
  if (endFade) clearInterval(fadeTimer);
  endFade = false;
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
  if (next.kind === 'jingle' || next.kind === 'track') {
    media.src = next.url;
    media.playbackRate = 1;
    media.volume = Math.min(1, settings().volume * (settings().normalize ? normalizeGain(next.meanDb) : 1));
    await media.play().catch(() => ps.item === next && finishItem(next.kind === 'jingle'));
    return;
  }
  if (next.kind === 'stream') {
    media.volume = fadeIn ? 0 : baseVolume(null);
    if (next.until) endLiveAt(media, next);
    await startLive(media, next);
    if (fadeIn && ps.item === next) fadeTo(media, baseVolume(null), 12);
    return;
  }
  if (next.kind === 'voice') {
    media.pause();
    publish({ playing: true });
    const perf = performVoiceJingle(next.def, say(next.def.text), { volume: Math.min(1, settings().volume) });
    voicePerf = perf;
    await perf.done.catch(() => {});
    if (voicePerf === perf) voicePerf = null;
    if (ps.item === next) finishItem(true);
    return;
  }
  if (next.kind === 'speech') {
    media.pause();
    publish({ playing: true });
    await call('tts', 'speak', { text: next.text, ...voiceArgs(next.usage || 'matinale') });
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
  clearTimeout(untilTimer);
  stopLive();
  // Minuterie « fin de l'épisode » : on s'arrête là.
  if (ps.sleepAtEnd && completed) {
    clearSleep();
    stop();
    return;
  }
  if (done?.kind === 'episode' && completed) engine.listened(done.id);
  if (done?.antenna) air.errors = completed ? 0 : air.errors + 1;
  if (done?.occKey && !ps.queue.some((q) => q.occKey === done.occKey)) chainedOccurrences.delete(done.occKey);
  if (ps.queue.length) {
    const next = ps.queue.shift();
    startItem(next);
    return;
  }
  ps.item = null;
  // L'antenne reprend la main (pas besoin de musique d'enchaînement).
  if (air.on) {
    publish();
    antennaNext();
    return;
  }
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
    const radio = fillerAudio;
    let tries = 0;
    const connect = async () => {
      const src = await streamUrl(settings().fillerStream, tries > 0);
      if (fillerAudio !== radio) return;
      radio.src = src;
      await radio.play().catch(() => {});
    };
    const again = () => {
      tries += 1;
      if (fillerAudio === radio && tries <= LIVE.tries) setTimeout(connect, 3000);
    };
    radio.addEventListener('ended', again);
    radio.addEventListener('error', again);
    await connect();
    if (fillerAudio !== radio) return;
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
  const replaced = state.checks[occ.key]?.replacedBy;
  const what = episodes.length
    ? `${replaced ? `À la place, ${replaced} : ` : ''}${episodes.map((e) => e.title).join(' · ')}`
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

// « Écouter maintenant » : un lien joué une fois, sans créer d'émission.
// YouTube, Facebook et les radios jouent tout de suite ; le reste est récupéré
// dans « À écouter », puis joué dès qu'il est prêt.
export async function playLink(url, title = '', { origin = 'orbit' } = {}) {
  const href = safeUrl(String(url || '').trim());
  if (!href) return { ok: false, error: 'adresse invalide' };
  if (origin === 'assistant' && isLocalAddress(href)) return { ok: false, error: 'les adresses du réseau local ne sont pas acceptées depuis l’assistant' };
  const site = liveSite(href);
  const kind = classifyUrl(href);
  let now = site ? Boolean(liveTarget(href)) : kind === 'stream';
  // Beaucoup de radios n'ont rien de reconnaissable dans leur adresse.
  if (!site && kind === 'media') now = /^audio\/|mpegurl|scpls/i.test((await call('net', 'probe', { url: href }).catch(() => null))?.type || '');
  if (now) {
    const item = { kind: 'stream', url: href, title: String(title || '').slice(0, 200) || siteOf(href), until: null, once: true };
    chainedOccurrences.clear();
    startItem(item);
    if (site && !title) {
      call('media', 'title', { url: href }).then((res) => {
        if (!res.ok || !res.title) return;
        item.title = res.title;
        if (ps.item === item) publish();
      }, () => {});
    }
    return { ok: true, title: item.title };
  }
  const res = await engine.addLink(href, title, { origin });
  if (!res.ok) return res;
  playWhenReady(res.episodeId);
  return { ok: true, title: engine.episodeById(res.episodeId)?.title || siteOf(href), waiting: true };
}

function playWhenReady(id) {
  const before = ps.item;
  const timer = setInterval(() => {
    const ep = engine.episodeById(id);
    if (ep?.status === 'downloading') return;
    clearInterval(timer);
    // Autre chose a été lancé entre-temps : l'épisode attend dans « À écouter ».
    if (ep?.status === 'ready' && ps.item === before) {
      startItem({ kind: 'episode', id, title: ep.title, occKey: null, showId: null });
    }
  }, 1000);
}

// Quand couper un direct : à la fin de son créneau s'il est en cours. Lancé à
// la main en dehors (ou « Écouter maintenant »), il joue jusqu'à ce qu'on
// l'arrête — un créneau déjà fini le coupait au bout de quelques secondes.
function liveEnd(show, occ, { queued = false, open = false } = {}) {
  const now = Date.now();
  const length = show.duration * 60000;
  if (queued) return now + length;
  const inSlot = occ.at - 60_000 <= now && now < occ.at + length - 5000;
  return !open && inSlot ? occ.at + length : null;
}

export async function playOccurrence(occ, opts = {}) {
  const show = engine.showById(occ.showId);
  if (!show) return;
  if (!chainedOccurrences.has(occ.key)) chainedOccurrences.clear();
  if (show.id === MATINALE_ID) return playMatinale({ ...opts, occKey: occ.key });
  if (show.source.kind === 'stream') {
    if (!opts.queued) ps.queue = [];
    return startItem({ kind: 'stream', url: show.source.urls[0], title: show.name, until: liveEnd(show, occ, opts), occKey: occ.key, showId: show.id }, opts);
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
  // Habillage : un jingle (fichier ou voix) juste avant l'émission (Réglages).
  if (settings().jingleBefore && show.category === 'show') {
    const jingle = await jingleItem('', { antenna: false });
    if (jingle) items.unshift(jingle);
  }
  ps.queue = [...items.slice(1), ...(opts.queued ? ps.queue : [])];
  return startPlain(items[0], opts);
}

export async function playMatinale(opts = {}) {
  const res = await engine.matinalePlan();
  const names = res.episodes.map((e) => e.show);
  const items = [{ kind: 'speech', usage: 'matinale', text: matinaleIntro(Date.now(), res.weather, names, res.name), title: 'Ma matinale', occKey: opts.occKey || null }];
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
  await playOccurrence(occ, { open: true });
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
  if (live) {
    toggleLive();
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
  if (air.on) markOff();
  air.on = false;
  air.idle = false;
  if (ps.item?.kind === 'episode' && currentMedia()) engine.progress(ps.item.id, currentMedia().currentTime);
  if (ps.item?.kind === 'speech') call('tts', 'stop');
  ps.queue = [];
  chainedOccurrences.clear();
  ps.item = null;
  clearTimeout(untilTimer);
  clearInterval(fadeTimer);
  stopFiller(0.8);
  stopVoice();
  stopLive();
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
  direct?.removeAttribute('src');
  publish({ playing: false, sleepUntil: null, sleepAtEnd: false, antennaOn: false, antennaIdle: false });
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

// ── Antenne ──────────────────────────────────────────────────────────────────
// En continu : les créneaux de la rotation du moment, l'un après l'autre. Les
// morceaux viennent des réserves (musique, jingles, autre) ; l'heure et la
// météo sont dites par la voix d'Orbit. Sans aucune source, Onda compose.
const air = {
  on: false,
  idle: false, // allumée, mais aucune rotation à cette heure
  auto: false, // allumée d'elle-même (plage d'une rotation)
  rotationId: null,
  sig: '',
  slots: [],
  index: 0,
  played: [],
  lastAnnounce: 0,
  errors: 0,
  ducking: false,
};
let airBusy = null;
let airTimer = null;

const antenna = () => settings().antenna;
const sourceName = (id) => engine.showById(id)?.name || '';

function syncAir(patch = {}) {
  publish({ antennaOn: air.on, antennaIdle: air.on && air.idle, ...patch });
}

async function trackItem(category, sourceId = '') {
  const t = await engine.nextPoolTrack(category, air.played, sourceId);
  if (!t) return null;
  air.played.push(t.key);
  if (air.played.length > 80) air.played.shift();
  return { kind: 'track', category, key: t.key, url: t.url, title: t.title, showId: t.showId, meanDb: t.meanDb, image: t.image || '', antenna: true };
}

// Texte avec {heure}, {jour}, {nom}, {station}.
const say = (template, at = Date.now()) => announceText(template, at, settings().userName, antenna().station);

function stopVoice() {
  if (!voicePerf) return;
  voicePerf.stop();
  voicePerf = null;
}

// Un jingle de tes sources « Jingle » (fichiers, ou voix fabriquées). Une
// voix pas encore fabriquée (ou Orbit trop ancien pour fabriquer) est dite en
// direct. `id` : une source en particulier (vide : au hasard).
async function jingleItem(id = '', { antenna: onAir = true } = {}) {
  const t = await trackItem('jingle', id);
  if (t) return { ...t, antenna: onAir };
  const voices = engine.poolSources('jingle').filter((x) => x.source.kind === 'voice' && (!id || x.id === id));
  if (!voices.length) return null;
  const v = voices[Math.floor(Math.random() * voices.length)];
  return { kind: 'voice', def: v.source.voice, title: v.name, showId: v.id, antenna: onAir };
}

const speechItem = (text, title) => ({ kind: 'speech', usage: 'announce', text, title, antenna: true });
const timeItem = (at = Date.now()) => speechItem(say(antenna().announce.text, at), `Il est ${new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`);
const composedItem = (minutes = 5) => ({ kind: 'filler', mode: 'generated', until: Date.now() + minutes * 60000, title: 'Musique composée par Onda', antenna: true });

async function slotItem(slot) {
  if (slot.kind === 'time') {
    // L'heure vient d'être dite : l'annonce régulière n'y revient pas.
    air.lastAnnounce = Math.max(air.lastAnnounce, announceSlot(Date.now(), antenna().announce.every));
    return timeItem();
  }
  if (slot.kind === 'weather') {
    const text = await engine.weatherNow();
    return text ? speechItem(text, 'La météo') : null;
  }
  if (slot.kind === 'jingle') return jingleItem(slot.sourceId);
  return trackItem(slot.kind, slot.sourceId);
}

// Ce que l'antenne joue maintenant : [éléments] (vide = rien à cette heure).
async function antennaItems() {
  const a = antenna();
  const now = Date.now();
  const due = announceDue(a.announce, air.lastAnnounce, now);
  if (due) {
    air.lastAnnounce = due;
    const out = [];
    if (a.announce.jingle) {
      const j = await jingleItem();
      if (j) out.push(j);
    }
    out.push(timeItem(now));
    return out;
  }
  const rot = activeRotation(a, new Date(now));
  if (!rot) return [];
  const sig = `${rot.id}|${JSON.stringify(rot.steps)}`;
  if (sig !== air.sig) {
    air.sig = sig;
    air.rotationId = rot.id;
    air.slots = rotationSlots(rot);
    air.index = 0;
  }
  // Des échecs à la suite (fichiers illisibles…) : un moment de musique
  // composée, puis on réessaie.
  if (air.errors >= 4) {
    air.errors = 0;
    return [composedItem(3)];
  }
  for (let tries = 0; tries < air.slots.length; tries += 1) {
    const slot = air.slots[air.index % air.slots.length];
    air.index = (air.index + 1) % air.slots.length;
    const item = await slotItem(slot);
    if (item) return [item];
  }
  // Aucune source ne répond : Onda compose, l'antenne ne se tait pas.
  return [composedItem(5)];
}

// Le verrou ne couvre que le choix : la lecture (une annonce dure quelques
// secondes) ne doit pas empêcher l'élément suivant de partir aussitôt.
function antennaNext() {
  if (!air.on) return Promise.resolve();
  if (airBusy) return airBusy;
  airBusy = antennaItems().catch((err) => {
    console.warn('[onda] antenne', err);
    return [composedItem(3)];
  });
  return airBusy.then((items) => {
    airBusy = null;
    if (!air.on || ps.item) return null; // autre chose a démarré entre-temps
    if (!items.length) {
      // Fin des plages : allumée d'elle-même, elle s'éteint ; allumée à la
      // main, elle attend la prochaine plage.
      if (air.auto) air.on = false;
      air.idle = air.on;
      syncAir({ playing: false });
      return null;
    }
    air.idle = false;
    ps.queue = [...items.slice(1), ...ps.queue];
    syncAir();
    return startPlain(items[0]);
  });
}

export function antennaOn({ auto = false } = {}) {
  // Rallumée à la main : la plage n'est plus « éteinte par toi ».
  if (!auto) {
    const rot = activeRotation(antenna(), new Date());
    if (rot) delete state.notified[windowKey(rot, Date.now())];
  }
  air.on = true;
  air.auto = auto;
  air.errors = 0;
  air.idle = false;
  syncAir();
  if (!ps.item) antennaNext();
}

export function antennaOff() {
  if (air.on) markOff();
  air.on = false;
  air.idle = false;
  const playingAir = ps.item?.antenna;
  ps.queue = ps.queue.filter((q) => !q.antenna);
  if (playingAir) stop();
  else syncAir();
}

export const antennaToggle = () => (air.on ? antennaOff() : antennaOn());

// État pour l'interface : rotation du moment et créneaux à venir.
export function antennaState(n = 6) {
  const a = antenna();
  const rot = activeRotation(a, new Date());
  const slots = rot ? rotationSlots(rot) : [];
  const start = air.on && rot && air.rotationId === rot.id ? air.index : 0;
  const next = slots.length ? Array.from({ length: Math.min(n, slots.length * 2) }, (_, i) => slots[(start + i) % slots.length]) : [];
  const playingSlot = air.on && !air.idle && ps.item?.antenna && rot && air.rotationId === rot.id && slots.length ? (air.index - 1 + slots.length) % slots.length : -1;
  return {
    on: air.on,
    idle: air.on && air.idle,
    auto: air.auto,
    rotation: rot,
    slots,
    current: playingSlot,
    next: next.map((sl) => ({ kind: sl.kind, label: (sl.sourceId && sourceName(sl.sourceId)) || STEP_LABEL[sl.kind] })),
  };
}

// Essai de l'annonce, depuis les réglages.
export function sayTimeNow() {
  return call('tts', 'speak', { text: say(antenna().announce.text), ...voiceArgs('announce') });
}

// Essai de la voix d'Onda, depuis les réglages.
// `pref` : une voix à essayer ({ voice, lang }) ; absente, celle d'Onda.
export function sayHello(pref = null) {
  const name = state.settings.userName;
  return call('tts', 'speak', { text: `Bonjour${name ? ` ${name}` : ''} ! C’est la voix d’Onda.`, ...(pref ? voiceParams(pref) : voiceArgs()) });
}

// Écoute d'un fichier à part (essai du Studio), sans toucher à la lecture.
let trial = null;
export function playTrial(url) {
  trial?.pause();
  trial = new Audio(url);
  trial.volume = Math.min(1, settings().volume);
  return new Promise((resolve) => {
    trial.addEventListener('ended', resolve, { once: true });
    trial.addEventListener('error', resolve, { once: true });
    trial.play().catch(resolve);
  });
}

function ramp(media, target, seconds) {
  return new Promise((resolve) => {
    const start = media.volume;
    const steps = Math.max(1, Math.round(seconds * 20));
    let n = 0;
    const t = setInterval(() => {
      n += 1;
      media.volume = Math.min(1, Math.max(0, start + ((target - start) * n) / steps));
      if (n >= steps) {
        clearInterval(t);
        resolve();
      }
    }, 50);
  });
}

// Annonce par-dessus : la musique baisse, la voix dit l'heure, la musique
// remonte.
async function duckAndSpeak(text) {
  const media = currentMedia();
  const item = ps.item;
  if (!media || air.ducking) return;
  air.ducking = true;
  const vol = media.volume;
  try {
    await ramp(media, vol * 0.25, 0.8);
    await call('tts', 'speak', { text, ...voiceArgs('announce') });
  } finally {
    if (ps.item === item) await ramp(media, vol, 1.5);
    air.ducking = false;
  }
}

// Début de plage (allumage automatique) : la clé du jour de la plage, pour ne
// pas rallumer une antenne éteinte à la main dans la même plage.
function windowKey(rot, now) {
  const d = new Date(now);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  // Plage qui passe minuit : après minuit, c'est encore la plage de la veille.
  if (rot.from && rot.until && rot.from > rot.until && hm < rot.until) d.setDate(d.getDate() - 1);
  return `air:${rot.id}@${ymd(d)}${rot.from ? `T${rot.from}` : ''}`;
}

// Éteinte à la main : la plage en cours ne la rallume pas.
function markOff() {
  const rot = activeRotation(antenna(), new Date());
  if (!rot) return;
  state.notified[windowKey(rot, Date.now())] = Date.now();
  save();
}

function antennaTick() {
  const a = antenna();
  const now = Date.now();
  const rot = activeRotation(a, new Date(now));
  // Allumage automatique, sauf si on l'a éteinte pendant cette plage (même
  // après un redémarrage d'Orbit).
  if (a.auto && rot && !air.on && !state.notified[windowKey(rot, now)] && !(settings().respectFocus && engine.focusState().playing)) {
    antennaOn({ auto: true });
    if (settings().notify && !ps.item) call('notify', 'show', { title: 'Onda — antenne allumée', body: rot.name, tag: 'antenna', silent: true });
  }
  // En attente d'une plage, ou rien ne joue : on relance.
  if (air.on && !ps.item && !airBusy && (rot || !air.idle)) antennaNext();
  // Annonce par-dessus la musique, à l'heure pile.
  if (air.on && a.announce.enabled && a.announce.mode === 'over' && ps.item?.kind === 'track' && ps.playing && !air.ducking) {
    const due = announceDue(a.announce, air.lastAnnounce, now, 90_000);
    if (due) {
      air.lastAnnounce = due;
      duckAndSpeak(say(a.announce.text, now));
    }
  }
}

export function startAntenna() {
  clearInterval(airTimer);
  airTimer = setInterval(antennaTick, 10_000);
  antennaTick();
}
