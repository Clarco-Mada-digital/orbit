// ---------------------------------------------------------------------------
// Lecteur d'Onda — joue dans la fenêtre d'Orbit (jamais dans une page).
//
// Une file d'éléments :
//   episode : un fichier récupéré (onda-media://episode/<id>) — reprise à la
//             seconde, vitesse, saut des silences, volume égalisé ;
//   stream  : une radio en direct, jusqu'à une heure donnée ;
//   speech  : un texte lu par la voix d'Orbit (Ma matinale) ;
//   filler  : de la musique entre deux émissions, jusqu'à une heure donnée.
// Quand une émission se termine et que la suivante est proche, le lecteur
// propose (ou applique, selon le réglage) de la musique pour enchaîner.
// ---------------------------------------------------------------------------
import { useOndaStore, ondaCall, refreshOnda } from './ondaStore';
import { normalizeGain, skipTarget, MATINALE_ID, matinaleIntro } from './onda';
import { airFocusState, stopFocusBoost } from './airFocusHost';

let audio = null;
let item = null;
let queue = [];
let fillerEngine = null;
let fillerAudio = null;
let fadeTimer = null;
let untilTimer = null;
let lastSaved = 0;
let musicIndex = Math.floor(Math.random() * 1000);
let sleepTimer = null;
let sleepAtEnd = false;

const store = () => useOndaStore.getState();
const settings = () => store().data?.settings || {};
const episodeById = (id) => (store().data?.episodes || []).find((e) => e.id === id);
const showById = (id) => {
  const d = store().data;
  if (!d) return null;
  if (id === MATINALE_ID) return d.matinale;
  return (d.shows || []).find((s) => s.id === id) || null;
};

function el() {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = 'auto';
  audio.preservesPitch = true;
  audio.addEventListener('timeupdate', onTime);
  audio.addEventListener('ended', () => finishItem(true));
  audio.addEventListener('error', () => {
    if (!item) return;
    publish({ error: 'Lecture impossible : le fichier ou le flux ne répond pas.' });
    finishItem(false);
  });
  audio.addEventListener('loadedmetadata', () => publish({ duration: Number.isFinite(audio.duration) ? audio.duration : 0 }));
  audio.addEventListener('play', () => publish({ playing: true }));
  audio.addEventListener('pause', () => publish({ playing: false }));
  return audio;
}

function publish(patch = {}) {
  store().setPlayer({
    item: item ? { ...item } : null,
    queue: queue.map((q) => ({ kind: q.kind, title: q.title })),
    position: audio && item && item.kind !== 'filler' ? audio.currentTime || 0 : 0,
    ...patch,
  });
  updateMediaSession();
}

function baseVolume(ep) {
  const s = settings();
  const v = Number.isFinite(s.volume) ? s.volume : 0.9;
  const gain = s.normalize !== false && ep?.analysis ? normalizeGain(ep.analysis.meanDb) : 1;
  return Math.min(1, v * gain);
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

function onTime() {
  if (!item || item.kind !== 'episode') return;
  const t = audio.currentTime;
  const ep = episodeById(item.id);
  if (settings().skipSilence && ep?.analysis?.silences?.length) {
    const target = skipTarget(ep.analysis.silences, t);
    if (target !== null) audio.currentTime = target;
  }
  const now = Date.now();
  if (now - lastSaved > 10000) {
    lastSaved = now;
    ondaCall('progress', { id: item.id, position: t });
  }
  store().setPlayer({ position: t });
}

// Une autre source sonne déjà ? On coupe le Boost Air Focus : deux musiques
// en même temps, c'est du bruit.
function quietOthers() {
  try {
    if (airFocusState().playing) stopFocusBoost(1.5);
  } catch {
    /* Air Focus absent */
  }
}

// ── Éléments ─────────────────────────────────────────────────────────────────
async function startPlain(next, { fadeIn = false } = {}) {
  stopFiller(0.6);
  clearTimeout(untilTimer);
  item = next;
  publish({ error: null, ask: null, duration: 0, position: 0 });
  if (!item) {
    publish({ playing: false });
    return;
  }
  quietOthers();
  const media = el();
  if (item.kind === 'episode') {
    const ep = episodeById(item.id);
    if (!ep || ep.status !== 'ready') {
      publish({ error: 'Épisode pas encore prêt.' });
      return finishItem(false);
    }
    media.src = `onda-media://episode/${encodeURIComponent(ep.id)}`;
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
    if (fadeIn) fadeTo(media, vol, 20);
    return;
  }
  if (item.kind === 'stream') {
    const res = await ondaCall('resolveStream', { url: item.url });
    media.src = res?.url || item.url;
    media.playbackRate = 1;
    media.volume = fadeIn ? 0 : baseVolume(null);
    await media.play().catch(() => publish({ playing: false }));
    if (fadeIn) fadeTo(media, baseVolume(null), 20);
    if (item.until) untilTimer = setTimeout(() => fadeTo(media, 0, 4, () => finishItem(true)), Math.max(0, item.until - Date.now()));
    return;
  }
  if (item.kind === 'speech') {
    media.pause();
    publish({ playing: true });
    await speak(item.text);
    return finishItem(true);
  }
  if (item.kind === 'filler') {
    media.pause();
    await startFiller(item.mode, item.until);
  }
}

function finishItem(completed) {
  const done = item;
  // Minuterie « fin de l'épisode » : on s'arrête là.
  if (sleepAtEnd && completed) {
    clearSleep();
    stop();
    return;
  }
  if (done?.kind === 'episode' && completed) {
    ondaCall('listened', { id: done.id, playingId: null }).then(refreshOnda);
  }
  if (queue.length) {
    const next = queue.shift();
    startItem(next);
    return;
  }
  item = null;
  publish({ playing: false });
  if (completed && done?.occKey) offerChain(done);
}

function speak(text) {
  const tts = window.electronAPI?.tts;
  if (!tts?.speak) return Promise.resolve();
  return new Promise((resolve) => {
    let started = false;
    let off = () => {};
    const end = () => {
      off();
      clearTimeout(guard);
      resolve();
    };
    const guard = setTimeout(end, 90000);
    off = tts.onSpeaking?.((speaking) => {
      if (speaking) started = true;
      else if (started) end();
    }) || (() => {});
    tts.speak(text).then((res) => {
      if (res && res.success === false) end();
    }).catch(end);
  });
}

// ── Musique entre deux émissions ─────────────────────────────────────────────
async function startFiller(mode, until) {
  const stopAt = Math.max(Date.now() + 5000, Number(until) || Date.now() + 10 * 60000);
  publish({ playing: true });
  if (mode === 'generated') {
    await import('../../electron/extensions/air-focus/lib.js');
    await import('../../electron/extensions/air-focus/engine.js');
    const cfg = globalThis.AirFocus.normalizeConfig({ levels: { binaural: 0, ambient: 0, music: 0.7 }, masterVolume: settings().volume ?? 0.9 });
    fillerEngine = globalThis.AirFocusEngine.create(cfg);
    const styles = ['lofi', 'piano', 'ambient'];
    await fillerEngine.start({ hz: 8, ambient: 'none', music: styles[Math.floor(Math.random() * styles.length)], band: 'alpha' });
  } else {
    fillerAudio = new Audio();
    fillerAudio.volume = 0;
    if (mode === 'stream' && settings().fillerStream) {
      const res = await ondaCall('resolveStream', { url: settings().fillerStream });
      fillerAudio.src = res?.url || settings().fillerStream;
    } else {
      const nextTrack = () => {
        musicIndex += 1;
        fillerAudio.src = `onda-media://music/${musicIndex}`;
        fillerAudio.play().catch(() => {});
      };
      fillerAudio.addEventListener('ended', nextTrack);
      musicIndex += Math.floor(Math.random() * 50);
      fillerAudio.src = `onda-media://music/${musicIndex}`;
    }
    await fillerAudio.play().catch(() => {});
    fadeTo(fillerAudio, Math.min(1, (settings().volume ?? 0.9) * 0.7), 3);
  }
  untilTimer = setTimeout(() => finishItem(true), Math.max(0, stopAt - Date.now()));
}

function stopFiller(fade = 1) {
  if (fillerEngine) {
    fillerEngine.stopNodes(fade);
    const engine = fillerEngine;
    setTimeout(() => engine.ctx?.close?.(), fade * 1000 + 500);
    fillerEngine = null;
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
        a.src = '';
      }
    }, fade * 100);
  }
}

function fillerMode() {
  const s = settings();
  if (s.filler === 'folder' || (s.filler === 'ask' && store().data?.musicCount)) return store().data?.musicCount ? 'folder' : 'generated';
  if (s.filler === 'stream' && s.fillerStream) return 'stream';
  return 'generated';
}

// Fin d'une émission : la suivante est-elle assez proche pour enchaîner ?
function offerChain(done) {
  const d = store().data;
  const pair = (d?.pairs || []).find((p) => p.from.key === done.occKey && p.to.at > Date.now());
  if (!pair) return;
  const s = settings();
  const remembered = s.chains?.[pair.chainKey];
  if (s.filler === 'none' || remembered === false) return;
  if (remembered === true || s.filler !== 'ask') {
    chainTo(pair);
    return;
  }
  publish({ ask: { pair, minutes: Math.max(1, Math.round((pair.to.at - Date.now()) / 60000)), title: showById(pair.to.showId)?.name || 'l’émission suivante' } });
}

export function answerChain(answer) {
  const ask = store().player.ask;
  if (!ask) return;
  publish({ ask: null });
  if (answer === 'always' || answer === 'never') ondaCall('chain', { chainKey: ask.pair.chainKey, value: answer === 'always' }).then(refreshOnda);
  if (answer === 'yes' || answer === 'always') chainTo(ask.pair);
}

function chainTo(pair) {
  const next = pair.to;
  queue = [];
  startItem({ kind: 'filler', mode: fillerMode(), until: next.at, title: 'Musique d’enchaînement' });
  // À l'heure, l'émission suivante démarre toute seule (si réglé ainsi).
  if (settings().autoChain !== false) queue.push({ kind: 'occurrence', occ: next, title: showById(next.showId)?.name || 'Émission' });
  publish();
}

// ── Commandes publiques ──────────────────────────────────────────────────────
export function playEpisode(id, opts = {}) {
  const ep = episodeById(id);
  queue = [];
  return startItem({ kind: 'episode', id, title: ep?.title || 'Épisode', occKey: opts.occKey || ep?.occurrence || null, showId: ep?.showId || null }, opts);
}

export async function playOccurrence(occ, opts = {}) {
  const show = showById(occ.showId);
  if (!show) return;
  if (show.id === MATINALE_ID) return playMatinale(opts);
  if (show.source.type === 'stream') {
    queue = [];
    return startItem({ kind: 'stream', url: show.source.url, title: show.name, until: occ.at + show.duration * 60000, occKey: occ.key, showId: show.id }, opts);
  }
  let epId = occ.episodeId || (store().data?.episodes || []).find((e) => e.occurrence === occ.key && e.status === 'ready')?.id;
  if (!epId) {
    publish({ error: `Récupération de « ${show.name} »…` });
    const res = await ondaCall('fetchNow', { showId: show.id });
    await refreshOnda();
    epId = res?.episodeId;
  }
  if (!epId) {
    publish({ error: `« ${show.name} » : aucun épisode disponible pour l’instant.` });
    return;
  }
  queue = [];
  return startItem({ kind: 'episode', id: epId, title: episodeById(epId)?.title || show.name, occKey: occ.key, showId: show.id }, opts);
}

export async function playMatinale(opts = {}) {
  const res = await ondaCall('matinale');
  if (!res?.ok) return;
  const names = res.episodes.map((e) => e.show);
  const items = [{ kind: 'speech', text: matinaleIntro(Date.now(), res.weather, names), title: 'Ma matinale' }];
  for (const e of res.episodes) {
    if (e.id) items.push({ kind: 'episode', id: e.id, title: e.show });
    else if (e.stream) items.push({ kind: 'stream', url: e.stream, title: e.show, until: Date.now() + e.minutes * 60000 });
  }
  if (res.musicMinutes) items.push({ kind: 'filler', mode: fillerMode(), until: null, minutes: res.musicMinutes, title: 'Musique' });
  const first = items.shift();
  queue = items.map((q) => (q.kind === 'filler' ? { ...q, until: Date.now() + q.minutes * 60000 } : q));
  return startItem(first, opts);
}

// Assistant / palette : « joue <nom> » → prochain passage (ou le plus récent)
// de l'émission dont le nom ressemble le plus.
export async function playByName(name) {
  const data = await refreshOnda();
  if (!data || data.reason) return { ok: false, reason: 'the Onda extension is not enabled in Orbit' };
  const q = String(name || '').trim().toLowerCase();
  if (q === 'matinale' || q === 'ma matinale') {
    if (!data.matinale) return { ok: false, reason: 'Ma matinale is not configured' };
    playMatinale();
    return { ok: true, title: 'Ma matinale' };
  }
  const show = data.shows.find((s) => s.name.toLowerCase() === q) || data.shows.find((s) => s.name.toLowerCase().includes(q));
  if (!show) return { ok: false, reason: `no show named “${name}”; shows: ${data.shows.map((s) => s.name).join(', ') || 'none'}` };
  const now = Date.now();
  const occ = data.upcoming.filter((o) => o.showId === show.id).sort((a, b) => Math.abs(a.at - now) - Math.abs(b.at - now))[0]
    || { key: `${show.id}@now-${now}`, showId: show.id, at: now, episodeId: null };
  await playOccurrence(occ);
  return { ok: true, title: show.name };
}

export function enqueueEpisode(id) {
  const ep = episodeById(id);
  if (!item) return playEpisode(id);
  queue.push({ kind: 'episode', id, title: ep?.title || 'Épisode' });
  publish();
}

export function togglePause() {
  if (!item) return;
  if (item.kind === 'filler') return stop();
  const media = el();
  if (media.paused) media.play().catch(() => {});
  else {
    media.pause();
    if (item.kind === 'episode') ondaCall('progress', { id: item.id, position: media.currentTime });
  }
}

export function seekBy(seconds) {
  if (!item || item.kind !== 'episode') return;
  const media = el();
  media.currentTime = Math.max(0, Math.min((media.duration || 1e9) - 1, media.currentTime + seconds));
}

export function seekTo(seconds) {
  if (!item || item.kind !== 'episode') return;
  el().currentTime = Math.max(0, seconds);
}

export function setSpeed(speed) {
  if (audio) audio.playbackRate = speed;
}

export function setVolume(volume) {
  if (audio && item && item.kind !== 'filler') audio.volume = Math.min(1, Math.max(0, volume));
}

export function next() {
  if (!item) return;
  if (audio) audio.pause();
  finishItem(item.kind === 'episode' ? false : true);
}

// Minuterie de sommeil : arrêt en fondu au bout de N minutes, ou à la fin de
// ce qui joue (minutes = 'end'). 0 / null : annulée.
function clearSleep() {
  clearTimeout(sleepTimer);
  sleepTimer = null;
  sleepAtEnd = false;
  store().setPlayer({ sleepUntil: null, sleepAtEnd: false });
}

export function setSleep(minutes) {
  clearSleep();
  if (minutes === 'end') {
    sleepAtEnd = true;
    store().setPlayer({ sleepAtEnd: true });
    return;
  }
  const m = Number(minutes);
  if (!m) return;
  const until = Date.now() + m * 60000;
  store().setPlayer({ sleepUntil: until });
  sleepTimer = setTimeout(() => {
    clearSleep();
    const media = fillerAudio || audio;
    if (media && !media.paused) fadeTo(media, 0, 8, () => stop());
    else stop();
  }, m * 60000);
}

export function stop() {
  clearTimeout(sleepTimer);
  sleepTimer = null;
  sleepAtEnd = false;
  if (item?.kind === 'episode' && audio) ondaCall('progress', { id: item.id, position: audio.currentTime });
  queue = [];
  item = null;
  clearTimeout(untilTimer);
  clearInterval(fadeTimer);
  stopFiller(0.8);
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  publish({ playing: false, ask: null, sleepUntil: null, sleepAtEnd: false });
}

// Un élément « occurrence » dans la file (enchaînement) se résout au moment
// de jouer : l'épisode a pu être récupéré entre-temps.
function startItem(next, opts) {
  if (next?.kind === 'occurrence') {
    const occ = (store().data?.upcoming || []).find((o) => o.key === next.occ.key) || next.occ;
    return playOccurrence(occ, opts);
  }
  return startPlain(next, opts);
}

// ── Touches média ────────────────────────────────────────────────────────────
function updateMediaSession() {
  const media = typeof navigator !== 'undefined' ? navigator.mediaSession : null;
  if (!media) return;
  try {
    if (item && !airFocusState().playing) {
      if (typeof MediaMetadata !== 'undefined') media.metadata = new MediaMetadata({ title: item.title || 'Onda', artist: 'Onda' });
      media.playbackState = audio && !audio.paused ? 'playing' : 'paused';
      media.setActionHandler('play', () => togglePause());
      media.setActionHandler('pause', () => togglePause());
      media.setActionHandler('stop', () => stop());
      media.setActionHandler('seekforward', () => seekBy(30));
      media.setActionHandler('seekbackward', () => seekBy(-15));
      media.setActionHandler('nexttrack', () => next());
    }
  } catch {
    /* API partielle */
  }
}
