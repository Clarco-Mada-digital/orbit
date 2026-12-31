// ---------------------------------------------------------------------------
// Moteur d'Onda : ce qui tourne même quand l'app est cachée (Orbit garde sa
// page en vie).
//
//   • l'horloge : un passage toutes les 20 s (préparer en avance, prévenir à
//     l'heure, surveiller les liens, vérifier le lendemain) ;
//   • la récupération : liens (yt-dlp, audio ou vidéo), podcasts, fichiers
//     directs → dossier de l'app ; dossiers de l'ordinateur → lus sur place ;
//   • la surveillance : les nouveautés d'un lien rapatriées d'elles-mêmes ;
//   • la conservation : rien n'est gardé plus longtemps que voulu.
// La LECTURE est dans player.js.
// ---------------------------------------------------------------------------
import { call } from './host.js';
import { state, changed, save, newId, MAX_EPISODES, MAX_SHOWS } from './store.js';
import {
  mediaDescription, videoAt, normalizeShow, normalizeSettings, upcoming, matinaleShow, MATINALE_ID, chainablePairs, parseFeed, classifyUrl,
  applyFilters, pickItems, ymd, addDays, watchDue, newItems, trackId, parseOpml, buildOpml, retentionVictims, weatherSentence,
  safeUrl, isLocalAddress, emptyMemory, DAY_MS, POOL_SIZE, renewMs, renewWindow,
  isYoutube, youtubeFeedUrl, youtubeFeedFromHtml, parseYoutubeFeed, youtubeVideoId,
  voiceSignature, announceText, voiceKey, voiceFor,
} from './lib.js';
import { renderVoiceFile } from './studio.js';

const TICK = 20_000;
const RETRY = 10 * 60_000;
const jobs = new Map(); // clé de passage → Promise
const sourceCache = new Map(); // showId → { at, sig, result }
const deferred = new Map(); // clé → { show, occ, until }
const recordings = new Map(); // clé → épisode
const poolAt = new Map(); // showId → dernier remplissage de la réserve
let tools = { ffmpeg: false };
let focus = { playing: false };
let timer = null;
let housekeepAt = 0;
let player = null; // injecté par app.js (évite un import circulaire)

export const setPlayer = (p) => {
  player = p;
};
export const allShows = () => {
  const m = matinaleShow(state.settings);
  return m ? [...state.shows, m] : state.shows;
};
export const showById = (id) => allShows().find((s) => s.id === id) || null;
export const episodeById = (id) => state.episodes.find((e) => e.id === id) || null;
export const hasFfmpeg = () => tools.ffmpeg;
export const focusState = () => focus;

// ── Sources ──────────────────────────────────────────────────────────────────
const basename = (url) => {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() || '').replace(/\.[a-z0-9]{2,4}$/i, '') || url;
  } catch {
    return url;
  }
};

async function fetchFeed(url) {
  const res = await call('net', 'fetch', { url, accept: 'application/rss+xml, application/xml, text/xml, */*' });
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status || '?'}`);
  const feed = parseFeed(res.text);
  if (!feed.items.length && !/<rss|<feed/i.test(res.text.slice(0, 2000))) throw new Error('ce n’est pas un flux de podcast');
  return feed;
}

// Dates YouTube : yt-dlp liste à plat, sans dates ; le flux RSS de la chaîne
// (ou de la playlist) les donne. Adresse du flux retenue, page lue une fois.
const ytFeeds = new Map(); // adresse du lien → adresse du flux (ou null)
async function youtubeMetadata(url) {
  let feed = ytFeeds.get(url);
  if (feed === undefined) {
    feed = youtubeFeedUrl(url);
    if (!feed) {
      const page = await call('net', 'fetch', { url, maxBytes: 5 * 1024 * 1024 });
      feed = page.ok ? youtubeFeedFromHtml(page.text) : null;
    }
    ytFeeds.set(url, feed);
  }
  if (!feed) return new Map();
  const res = await call('net', 'fetch', { url: feed, maxBytes: 1024 * 1024 });
  return new Map(res.ok ? parseYoutubeFeed(res.text).map((e) => [e.id, e]) : []);
}

async function listLink(url, scan, descriptions) {
  const kind = classifyUrl(url);
  if (kind === 'file') return [{ key: url, title: basename(url), url, published: 0, via: 'direct' }];
  if (kind === 'stream') return [];
  if (kind === 'rss') return (await fetchFeed(url)).items;
  // Orbit rend 50 éléments par page ; plus loin, on lit page après page (`start`).
  // Un Orbit plus ancien ignore `start` et renvoie la première page : les
  // doublons sont écartés et la lecture s'arrête, sans rien casser.
  let res = await call('media', 'list', { url, limit: Math.min(50, scan), start: 1 });
  if (res.ok) {
    const seenUrls = new Set(res.items.map((i) => i.url));
    for (let start = 51; res.items.length < scan && start <= scan && res.items.length >= start - 1; start += 50) {
      const more = await call('media', 'list', { url, limit: Math.min(50, scan - start + 1), start });
      const fresh = more.ok ? more.items.filter((i) => !seenUrls.has(i.url)) : [];
      if (!fresh.length) break;
      for (const i of fresh) seenUrls.add(i.url);
      res = { ...res, items: [...res.items, ...fresh] };
    }
  }
  if (res.ok) {
    // YouTube : les dates de publication viennent du flux RSS de la chaîne.
    const metadata = isYoutube(url) && (descriptions || res.items.some(i => !i.published))
      ? await youtubeMetadata(url).catch(() => new Map()) : new Map();
    // Sans date : on garde l'ordre de la page (le plus récent d'abord).
    const now = Date.now();
    return res.items.map((i, n) => ({
      key: i.url,
      title: i.title,
      description: String(i.description || (descriptions && metadata.get(youtubeVideoId(i.url))?.description) || '').slice(0, 6000),
      url: i.url,
      published: i.published || metadata.get(youtubeVideoId(i.url))?.published || 0,
      order: n,
      duration: i.duration || 0,
      image: i.image || '',
      via: 'media',
      guessedDate: !i.published && !metadata.has(youtubeVideoId(i.url)) ? now - n * 1000 : 0,
    }));
  }
  // yt-dlp n'y voit rien : peut-être un flux RSS sans indice dans l'adresse.
  const probe = await call('net', 'probe', { url });
  if (probe.ok && /xml|rss|atom/i.test(probe.type)) return (await fetchFeed(url)).items;
  if (probe.ok && /^audio\//i.test(probe.type) && !/mpegurl|scpls/i.test(probe.type)) return [{ key: url, title: basename(url), url, published: 0, via: 'direct' }];
  throw new Error(res.error || 'aucun audio trouvé');
}

// Tous les éléments que propose la source d'une émission (avant filtres).
// → { items, errors: [{ url, error }], title }
export async function resolveSource(source, { cacheKey = null, maxAge = 5 * 60_000 } = {}) {
  const descriptions = source.filters?.searchIn === 'all' || source.formatRules?.some(r => r.contains && r.searchIn !== 'title');
  // Renouvellement : on regarde plus loin dans la liste.
  const scan = source.renew?.enabled ? source.renew.depth || 50 : source.filters?.scan || 15;
  const sig = JSON.stringify([source.kind, source.urls, source.folderId, scan, descriptions]);
  const cached = cacheKey && sourceCache.get(cacheKey);
  if (cached && cached.sig === sig && Date.now() - cached.at < maxAge) return cached.result;
  const result = { items: [], errors: [], title: '' };
  if (source.kind === 'folder') {
    const res = await call('folders', 'list', { id: source.folderId, depth: 3 });
    if (!res.ok) result.errors.push({ url: source.folderName, error: res.error });
    else result.items = res.files.map((f) => ({ key: f.rel, title: f.name.replace(/\.[a-z0-9]{2,4}$/i, ''), rel: f.rel, published: f.mtime, size: f.size, via: 'folder' }));
  } else if (source.kind === 'rss') {
    try {
      const feed = await fetchFeed(source.urls[0]);
      result.items = feed.items;
      result.title = feed.title;
    } catch (err) {
      result.errors.push({ url: source.urls[0], error: String(err.message || err) });
    }
  } else if (source.kind === 'links') {
    // Trois liens à la fois au plus : yt-dlp est gourmand.
    const lists = [];
    const queue = source.urls.map((url, i) => ({ url, i }));
    await Promise.all([0, 1, 2].map(async () => {
      while (queue.length) {
        const { url, i } = queue.shift();
        try {
          lists[i] = await listLink(url, scan, descriptions);
        } catch (err) {
          result.errors.push({ url, error: String(err.message || err).slice(0, 200) });
          lists[i] = [];
        }
      }
    }));
    const seen = new Set();
    lists.forEach((list, link) => {
      for (const item of list || []) {
        if (seen.has(trackId(item))) continue;
        seen.add(trackId(item));
        result.items.push({ ...item, link });
      }
    });
  }
  if (cacheKey) sourceCache.set(cacheKey, { at: Date.now(), sig, result });
  // Pochette de la source (podcast, chaîne) : gardée pour l'affichage.
  const image = result.items.find((i) => i.image)?.image;
  if (cacheKey && image && state.images[cacheKey] !== image) {
    state.images[cacheKey] = image;
    changed();
  }
  return result;
}

// Ce qui passe les filtres de l'émission.
export async function candidates(show, opts) {
  const res = await resolveSource(show.source, { cacheKey: show.id, ...opts });
  const banned = new Set(state.banned[show.id] || []);
  let items = applyFilters(res.items, show.source.filters).filter((i) => !banned.has(i.key));
  // Une émission (pas une réserve : celle-ci découpe elle-même) renouvelée :
  // on ne regarde qu'une tranche de la liste, qui change avec le temps.
  const renew = show.source.renew;
  if (renew?.enabled && !isPoolShow(show) && show.source.mode !== 'date' && show.source.mode !== 'fixed') {
    renewIfDue(show, false);
    items = renewWindow(items, renew, state.renewals[show.id]?.step || 0);
  }
  return { ...res, items };
}

// ── Renouvellement ───────────────────────────────────────────────────────────
// Le délai écoulé, on passe à la tranche suivante de la liste. `purge` : on
// retire aussi la réserve actuelle (sauf ce qui joue ou attend).
function renewIfDue(show, purge, force = false) {
  const renew = show.source.renew;
  if (!renew?.enabled) return false;
  const rec = state.renewals[show.id] || (state.renewals[show.id] = { at: Date.now(), step: 0 });
  if (!force && Date.now() - rec.at < renewMs(renew)) return false;
  if (purge) {
    const busy = new Set([player?.playingEpisodeId?.(), ...(player?.queuedEpisodeIds?.() || [])]);
    for (const e of state.episodes.filter((x) => x.showId === show.id && x.origin === 'pool' && !busy.has(x.id))) removeEpisode(e.id, false);
  }
  state.memory[show.id] = emptyMemory();
  sourceCache.delete(show.id);
  Object.assign(rec, { at: Date.now(), step: rec.step + 1 });
  changed();
  return true;
}

// Pour l'affichage : où en est le renouvellement de cette source.
export function renewalInfo(show) {
  const renew = show?.source.renew;
  if (!renew?.enabled) return null;
  const rec = state.renewals[show.id] || { at: Date.now(), step: 0 };
  const slot = renew.from === 'rotate' ? rec.step % 3 : { start: 0, middle: 1, end: 2 }[renew.from] ?? -1;
  return { at: rec.at, next: rec.at + renewMs(renew), step: rec.step, part: ['le début', 'le milieu', 'la fin'][slot] || 'au hasard' };
}

// « Renouveler maintenant » : tranche suivante, sélection remplacée.
export function renewNow(show) {
  if (!show?.source.renew?.enabled) return false;
  renewIfDue(show, true, true);
  if (isPoolShow(show)) refillPools(true);
  return true;
}

// « Ne plus jamais jouer celui-ci » : la clé est écartée de la source.
export function banTrack(showId, key, episodeId = '') {
  if (!showId || !key) return false;
  const list = state.banned[showId] || (state.banned[showId] = []);
  if (!list.includes(key)) list.unshift(key);
  state.banned[showId] = list.slice(0, 500);
  for (const e of state.episodes.filter((x) => x.showId === showId && x.key === key && x.id !== episodeId)) removeEpisode(e.id, false);
  changed();
  return true;
}
export const unbanAll = (showId) => {
  delete state.banned[showId];
  changed();
};

// ── Épisodes ─────────────────────────────────────────────────────────────────
function addEpisode(fields) {
  const ep = {
    id: newId('e'),
    showId: null,
    occ: null,
    key: '',
    title: 'Épisode',
    url: '',
    src: null,
    duration: 0,
    size: 0,
    addedAt: Date.now(),
    listenedAt: 0,
    position: 0,
    pinned: false,
    status: 'downloading',
    progress: 0,
    error: '',
    origin: 'show',
    ...fields,
  };
  state.episodes.unshift(ep);
  if (state.episodes.length > MAX_EPISODES) {
    const extra = state.episodes.splice(MAX_EPISODES);
    for (const e of extra) if (e.src?.type === 'file') call('files', 'remove', { file: e.src.file });
  }
  changed();
  return ep;
}

async function analyse(ep) {
  if (!tools.ffmpeg || ep.src?.type !== 'file') return;
  const res = await call('files', 'analyse', { file: ep.src.file });
  if (!res.ok) return;
  const e = episodeById(ep.id);
  if (!e) return;
  e.analysis = { meanDb: res.meanDb, silences: res.silences };
  if (res.duration) e.duration = Math.round(res.duration);
  changed();
}

async function downloadInto(ep, item) {
  if (item.via === 'folder') {
    Object.assign(ep, { src: { type: 'folder', folderId: item.folderId, rel: item.rel }, size: 0, status: 'ready', progress: 1 });
    changed();
    return ep;
  }
  let video = item.video === true || ep.video === true;
  const via = item.via === 'media' ? 'media' : 'direct';
  let res = await call('files', 'download', { url: item.url, via, name: ep.id, jobId: ep.id, mode: video ? 'video' : 'audio' });
  // Pas de vidéo lisible pour ce lien (YouTube ne propose souvent plus l'image
  // et le son ensemble ; Orbit < 1.25.5 ne savait pas les assembler) : le son
  // seul plutôt que rien.
  if (!res.ok && video && /format is not available|requested format/i.test(String(res.error || ''))) {
    video = false;
    res = await call('files', 'download', { url: item.url, via, name: ep.id, jobId: ep.id, mode: 'audio' });
    if (res.ok) res.note = 'vidéo indisponible pour ce lien : son seul';
  }
  const e = episodeById(ep.id) || ep;
  if (!res.ok) {
    Object.assign(e, { status: 'error', error: String(res.error || 'échec').slice(0, 300) });
    changed();
    throw new Error(e.error);
  }
  Object.assign(e, { video, note: res.note || '', src: { type: 'file', file: res.file }, size: res.size, status: 'ready', error: '', progress: 1 });
  changed();
  analyse(e);
  return e;
}

const sameTrack = (e, show, item) => e.showId === show.id && trackId(e) === trackId(item);

// Un élément choisi → un épisode prêt (réutilise ce que la surveillance a déjà
// rapatrié). L'horaire et la surveillance peuvent vouloir le même épisode au
// même moment : l'un après l'autre, le second retrouve celui du premier.
const fetching = new Map(); // émission + épisode → Promise
function materialize(show, item, occ, origin = 'show') {
  const lock = `${show.id}|${trackId(item)}`;
  const turn = (fetching.get(lock) || Promise.resolve()).catch(() => {}).then(() => materializeNow(show, item, occ, origin));
  fetching.set(lock, turn);
  const release = () => fetching.get(lock) === turn && fetching.delete(lock);
  turn.then(release, release);
  return turn;
}

async function materializeNow(show, item, occ, origin) {
  const at = occ?.at ?? Date.now();
  // Une seule page, celle de l’épisode retenu. Aucun appel pour une règle de titre.
  if (item.via === 'media' && !item.description && safeUrl(item.url) && !isLocalAddress(item.url) &&
      show.source.formatRules?.some(r => r.contains && r.searchIn !== 'title')) {
    const page = await call('net', 'fetch', { url: item.url, maxBytes: 2 * 1024 * 1024, accept: 'text/html' });
    if (page.ok) item.description = mediaDescription(page.text);
  }
  const video = item.via === 'media' && videoAt(show.source, at, item);
  const ready = state.episodes.find(e => sameTrack(e, show, item) && e.status === 'ready'
    // La surveillance n'a pas d'heure de passage : le format déjà là convient.
    && (origin === 'watch' || Boolean(e.video) === video));
  if (ready) {
    if (item.description) ready.description = item.description;
    if (occ) {
      if (!ready.occ) ready.occ = occ.key;
      else if (ready.occ !== occ.key && !(ready.alsoOcc ||= []).includes(occ.key)) ready.alsoOcc.push(occ.key);
    }
    changed();
    return ready;
  }
  // Un essai raté du même épisode : le nouveau le remplace.
  for (const e of state.episodes.filter((x) => x.status === 'error' && sameTrack(x, show, item))) removeEpisode(e.id, false);
  const ep = addEpisode({
    showId: show.id,
    published: item.published || 0,
    occ: occ?.key || null,
    key: item.key,
    title: item.title,
    description: item.description || '',
    url: item.url || '',
    image: item.image || '',
    duration: item.duration || 0,
    via: item.via,
    video,
    origin,
  });
  const done = await downloadInto(ep, { ...item, video, folderId: show.source.folderId });
  dropWatchedTwins();
  return done;
}

// Une copie venue de la surveillance ne reste pas à côté du même épisode
// récupéré pour un passage (autre format, ou doublon d'une version d'avant).
function dropWatchedTwins() {
  const busy = new Set([player?.playingEpisodeId?.(), ...(player?.queuedEpisodeIds?.() || [])]);
  const twins = state.episodes.filter((e) => e.origin === 'watch' && !e.occ && !e.position && !e.pinned && !busy.has(e.id)
    && state.episodes.some((o) => o.id !== e.id && o.status === 'ready' && o.origin !== 'watch' && o.showId === e.showId && trackId(o) === trackId(e)));
  for (const e of twins) removeEpisode(e.id, false);
  return twins.length;
}

// « Une seule publication par jour » : l'épisode du jour, d'où qu'il vienne
// (horaire ou surveillance). Sans date de publication, seule une nouveauté
// trouvée par la surveillance est datée : du jour de son arrivée.
const publishedOn = (e, day) => (e.published || e.origin === 'watch') && ymd(new Date(e.published || e.addedAt)) === day;
const oneADay = (show) => show.source.watch.enabled && show.source.watch.onePerDay;
export const foundToday = (show, day = ymd(new Date())) =>
  state.episodes.some((e) => e.showId === show.id && ['ready', 'downloading'].includes(e.status) && publishedOn(e, day))
  || state.watch[show.id]?.foundDay === day;

// Épisodes d'un passage (y compris ceux repris d'un passage plus tôt le même jour).
const episodesOf = (key) => state.episodes.filter((e) => (e.occ === key || e.alsoOcc?.includes(key)) && e.status !== 'error');

// Prépare le(s) épisode(s) d'un passage — une seule fois, même demandé deux.
export function prepare(show, occ, { final = true } = {}) {
  if (jobs.has(occ.key)) return jobs.get(occ.key);
  const existing = episodesOf(occ.key);
  if (existing.length) return Promise.resolve(existing);
  const day = ymd(new Date(occ.at));
  // Pour une rediffusion, conserver les titres même si le format change.
  let repeat = null;
  const once = oneADay(show) && (show.source.mode === 'new' || show.source.mode === 'newest');
  if (show.source.mode === 'date' || show.source.advance === 'daily' || once) {
    const same = state.episodes.filter((e) => e.showId === show.id && e.day === day && e.status !== 'error' && e.occ !== occ.key
      // Un seul épisode par jour : le second passage le rediffuse, sans aller
      // chercher un ancien. Un épisode de la veille, lui, laisse la place.
      && (!once || show.source.advance === 'daily' || publishedOn(e, day) || (!e.published && state.watch[show.id]?.foundDay !== day)));
    if (same.length) {
      const firstOcc = same[0].occ;
      const group = same.filter(e => e.occ === firstOcc || e.alsoOcc?.includes(firstOcc));
      const media = e => e.via ? e.via === 'media' : show.source.kind === 'links' && classifyUrl(e.url) === 'media';
      const convert = e => media(e) && Boolean(e.video) !== videoAt(show.source, occ.at, e);
      repeat = group.map(e => ({ episode: e, convert: convert(e) }));
    }
  }
  const job = (async () => {
    if (repeat) {
      const out = [];
      try {
        for (const { episode, convert } of repeat) {
          if (convert) {
            const ep = await materialize(show, { ...episode, via: 'media' }, occ);
            ep.day = day;
            out.push(ep);
          } else {
            if (!(episode.alsoOcc ||= []).includes(occ.key)) episode.alsoOcc.push(occ.key);
            out.push(episode);
          }
        }
        state.checks[occ.key] = { status: 'ok', titles: out.map(e => e.title), reused: true, at: Date.now() };
      } catch (err) {
        state.checks[occ.key] = { status: 'error', reason: String(err.message || err), at: Date.now(), retryAt: Date.now() + RETRY };
      }
      return out;
    }
    // Une voix fabriquée : son fichier (fait une fois, refait s'il change).
    if (show.source.kind === 'voice') {
      const ep = await voiceEpisode(show);
      state.checks[occ.key] = ep ? { status: 'ok', titles: [show.name], at: Date.now() } : { status: 'error', reason: voiceError(show.id) || 'fabrication impossible', at: Date.now(), retryAt: Date.now() + RETRY };
      changed();
      return ep ? [ep] : [];
    }
    const { items, errors } = await candidates(show, { maxAge: final ? 60_000 : 5 * 60_000 });
    const res = pickItems(items, show.source, state.memory[show.id] || emptyMemory(), day, { final });
    if (!res.picks.length) {
      let reason = errors.length && !items.length
        ? `source injoignable : ${errors[0].error}`
        : res.reason === 'empty' ? 'la source ne propose rien (filtres trop stricts ?)' : show.source.mode === 'date' ? `pas d’épisode daté du ${addDays(day, show.source.dateOffset || 0)}` : 'rien de nouveau';
      // Une autre émission à la place (une seule : si elle n'a rien non plus,
      // rien ne passe).
      const alt = final ? replacementOf(show) : null;
      if (alt) {
        const out = await prepareReplacement(show, alt, occ, day, reason);
        if (out.length) return out;
        reason += ` ; « ${alt.name} » (remplaçant) : rien non plus`;
      }
      state.checks[occ.key] = { status: 'missing', reason, at: Date.now(), retryAt: Date.now() + RETRY };
      changed();
      return [];
    }
    state.memory[show.id] = res.memory;
    state.checks[occ.key] = { status: 'ok', titles: res.picks.map((p) => p.title), fallback: res.reason === 'fallback', at: Date.now() };
    const out = [];
    for (const item of res.picks) {
      try {
        const ep = await materialize(show, item, occ);
        ep.day = day;
        out.push(ep);
      } catch (err) {
        state.checks[occ.key] = { status: 'error', reason: String(err.message || err), at: Date.now(), retryAt: Date.now() + RETRY };
      }
    }
    changed();
    return out;
  })().finally(() => {
    jobs.delete(occ.key);
    changed();
  });
  jobs.set(occ.key, job);
  changed();
  job.catch((err) => console.warn('[onda]', show.name, err));
  return job;
}

// L'émission de remplacement choisie (jamais elle-même, ni un direct).
export function replacementOf(show) {
  if (show?.source?.missing !== 'show' || !show.source.fallbackShowId) return null;
  const alt = state.shows.find((s) => s.id === show.source.fallbackShowId);
  return alt && alt.id !== show.id && prefetchable(alt) ? alt : null;
}

// Ce que le remplaçant choisirait, selon SA règle et sa mémoire ; sans son
// propre repli.
async function replacementPick(alt, day, { dry = false } = {}) {
  const { items } = await candidates(alt, { maxAge: 60_000 }).catch(() => ({ items: [] }));
  return pickItems(items, { ...alt.source, missing: 'skip' }, state.memory[alt.id] || emptyMemory(), day, { final: true, ...(dry ? { rand: () => 0 } : {}) });
}

async function prepareReplacement(show, alt, occ, day, reason) {
  const res = await replacementPick(alt, day);
  if (!res.picks.length) return [];
  state.memory[alt.id] = res.memory;
  state.checks[occ.key] = { status: 'ok', titles: res.picks.map((p) => p.title), replacedBy: alt.name, reason, at: Date.now() };
  const out = [];
  for (const item of res.picks) {
    try {
      const ep = await materialize(alt, item, occ);
      ep.day = day;
      ep.replaces = show.id;
      out.push(ep);
    } catch (err) {
      state.checks[occ.key] = { status: 'error', reason: String(err.message || err), at: Date.now(), retryAt: Date.now() + RETRY };
    }
  }
  changed();
  return out;
}

// ── Surveillance des liens ───────────────────────────────────────────────────
async function runWatch(show) {
  const before = state.watch[show.id] || {};
  state.watch[show.id] = { ...before, at: Date.now() };
  save();
  try {
    const { watch, filters } = show.source;
    // Toute la liste, sans la tranche du renouvellement : elle change toute seule.
    const res = await resolveSource(show.source, { cacheKey: show.id, maxAge: 60_000 });
    const banned = new Set(state.banned[show.id] || []);
    const owned = new Set([
      ...(state.memory[show.id]?.played || []).map((key) => trackId({ key })),
      ...state.episodes.filter((e) => e.showId === show.id && e.status !== 'error').map(trackId),
    ]);
    // Première fois : ce qu'Onda possède déjà sert de repère.
    const seen = new Set([...(before.seen || []), ...owned]);
    const usable = applyFilters(res.items, filters).filter((i) => !banned.has(i.key));
    const isNew = new Set(newItems(res.items, seen).map((i) => i.key));
    const fresh = newItems(usable.filter((i) => isNew.has(i.key)), new Set());
    const wanted = fresh.slice(0, watch.onePerDay ? 1 : watch.max);
    const got = [];
    const waiting = new Set(); // à reprendre à la prochaine vérification
    if (!watch.onePerDay) for (const i of fresh.slice(watch.max)) waiting.add(trackId(i));
    for (const item of wanted) {
      try {
        await materialize(show, item, null, 'watch');
        got.push(item);
      } catch {
        waiting.add(trackId(item));
      }
    }
    const today = ymd(new Date());
    // Trouvé : plus rien à chercher avant demain. Un épisode daté d'hier ne
    // compte pas, celui d'aujourd'hui est encore attendu.
    const isToday = got.some((i) => !i.published || ymd(new Date(i.published)) === today);
    const listed = res.items.map(trackId).filter((id) => !waiting.has(id));
    state.watch[show.id] = {
      at: Date.now(),
      found: got.length,
      foundDay: isToday ? today : before.foundDay || '',
      seen: [...new Set([...listed, ...(before.seen || [])])].filter((id) => !waiting.has(id)).slice(0, 300),
      error: !res.items.length && res.errors.length ? res.errors[0].error : '',
    };
    if (got.length && state.settings.notify) {
      call('notify', 'show', {
        title: `${show.name} — ${got.length > 1 ? `${got.length} nouveautés` : 'nouveauté'}`,
        body: got.map((i) => i.title).join(' · ').slice(0, 280),
        tag: 'queue',
        silent: true,
      });
    }
  } catch (err) {
    state.watch[show.id] = { ...state.watch[show.id], error: String(err.message || err) };
  }
  changed();
}

export function watchNow(showId) {
  const show = showById(showId);
  if (!show) return Promise.resolve();
  const key = `watch:${show.id}`;
  if (!jobs.has(key)) jobs.set(key, runWatch(show).finally(() => jobs.delete(key)));
  return jobs.get(key);
}

// ── Réserve de musique et de jingles ─────────────────────────────────────────
// Une source « Musique » ou « Jingle » sans horaire n'est pas jouée à heure
// fixe : Onda en garde quelques morceaux prêts, joués entre deux émissions (ou
// juste avant une émission pour les jingles). Un dossier se lit sur place.
// « Autre » sans horaire (chroniques, pubs…) : une réserve pour l'antenne.
export const isPoolShow = (s) => Boolean(s) && (s.category === 'music' || s.category === 'jingle' || (s.category === 'other' && s.scheduled === false));
export const poolEpisodes = (category) =>
  state.episodes.filter((e) => e.status === 'ready' && e.origin === 'pool' && showById(e.showId)?.category === category);
export const poolSources = (category) => state.shows.filter((s) => s.enabled && s.category === category && isPoolShow(s));

// L'antenne se sert-elle de cette catégorie (ou de cette source) ?
const antennaUses = (category, id) => (state.settings.antenna?.rotations || [])
  .some((r) => r.steps.some((st) => st.kind === category && (!st.sourceId || st.sourceId === id)))
  || (category === 'jingle' && state.settings.antenna?.announce.enabled && state.settings.antenna.announce.jingle);

function poolWanted(show) {
  const s = state.settings;
  if (antennaUses(show.category, show.id)) return true;
  if (show.category === 'music') return s.filler === 'music' || s.filler === 'ask';
  if (show.category === 'jingle') return s.jingleBefore;
  return false;
}

// En continu, la réserve tourne plus vite : quelques morceaux de plus.
const ANTENNA_POOL = { music: 12, jingle: 4, other: 4 };
export const poolSize = (show) => (antennaUses(show.category, show.id) ? ANTENNA_POOL : POOL_SIZE)[show.category] || 3;

async function fillPool(show) {
  poolAt.set(show.id, Date.now());
  if (show.source.kind === 'voice') {
    await voiceEpisode(show);
    return;
  }
  if (show.source.kind === 'folder' || show.source.kind === 'stream') return;
  const size = poolSize(show);
  const renew = show.source.renew;
  renewIfDue(show, true);
  const mine = state.episodes.filter((e) => e.showId === show.id && e.origin === 'pool' && e.status !== 'error');
  const fresh = mine.filter((e) => !e.poolPlays);
  if (fresh.length >= size) return;
  const found = await candidates(show, { maxAge: 30 * 60_000 }).catch(() => ({ items: [] }));
  const items = renewWindow(found.items, renew, state.renewals[show.id]?.step || 0);
  const have = new Set(mine.map((e) => e.key));
  // La règle de la source décide (au hasard sans répétition, nouveautés…).
  let memory = state.memory[show.id] || emptyMemory();
  for (let n = fresh.length; n < size; n += 1) {
    const res = pickItems(items.filter((i) => !have.has(i.key)), { ...show.source, count: 1, advance: 'each' }, memory, ymd(new Date()), { final: true });
    if (!res.picks.length) break;
    memory = res.memory;
    have.add(res.picks[0].key);
    await materialize(show, res.picks[0], null, 'pool').catch(() => {});
  }
  state.memory[show.id] = memory;
  changed();
}

export function refillPools(force = false) {
  for (const show of state.shows) {
    if (!show.enabled || !isPoolShow(show) || !poolWanted(show)) continue;
    if (!force && Date.now() - (poolAt.get(show.id) || 0) < 30 * 60_000) continue;
    if (jobs.has(`pool:${show.id}`)) continue;
    const job = fillPool(show).finally(() => jobs.delete(`pool:${show.id}`));
    jobs.set(`pool:${show.id}`, job);
  }
}

// Un morceau à jouer maintenant : { url, title, episodeId? } ou null.
const folderCache = new Map(); // folderId → { at, files }
export async function nextPoolTrack(category, avoid = [], sourceId = '') {
  const sources = poolSources(category).filter((s) => !sourceId || s.id === sourceId);
  if (!sources.length) return null;
  const ids = new Set(sources.map((s) => s.id));
  const options = await poolOptions(category, sources, ids, avoid);
  // Tout a déjà tourné : on reprend, sans rejouer les tout derniers.
  if (!options.length && avoid.length) options.push(...await poolOptions(category, sources, ids, avoid.slice(-2)));
  if (!options.length) return null;
  // Tirage pondéré : ce qui n'a pas encore été joué passe d'abord.
  let r = Math.random() * options.reduce((t, o) => t + o.weight, 0);
  const pick = options.find((o) => (r -= o.weight) <= 0) || options[0];
  if (pick.type === 'episode') {
    const res = await call('files', 'url', { file: pick.e.src.file });
    if (!res.ok) return null;
    pick.e.poolPlays = (pick.e.poolPlays || 0) + 1;
    changed();
    setTimeout(() => refillPools(true), 5000);
    return { url: res.url, title: pick.e.title, key: pick.e.key, showId: pick.e.showId, image: pick.e.image || '', meanDb: pick.e.analysis?.meanDb };
  }
  const res = await call('folders', 'url', { id: pick.show.source.folderId, rel: pick.f.rel });
  return res.ok ? { url: res.url, title: pick.f.title, key: pick.f.rel, showId: pick.show.id } : null;
}

async function poolOptions(category, sources, ids, avoid) {
  const options = [];
  const banned = (id) => new Set(state.banned[id] || []);
  for (const e of poolEpisodes(category)) if (ids.has(e.showId) && !avoid.includes(e.key) && !banned(e.showId).has(e.key)) options.push({ type: 'episode', e, weight: e.poolPlays ? 1 : 3, showId: e.showId });
  for (const show of sources.filter((s) => s.source.kind === 'folder')) {
    let cached = folderCache.get(show.source.folderId);
    if (!cached || Date.now() - cached.at > 10 * 60_000) {
      const res = await call('folders', 'list', { id: show.source.folderId, depth: 3 });
      cached = { at: Date.now(), files: res.ok ? applyFilters(res.files.map((f) => ({ key: f.rel, title: f.name.replace(/\.[a-z0-9]{2,4}$/i, ''), rel: f.rel })), show.source.filters) : [] };
      folderCache.set(show.source.folderId, cached);
    }
    const out = banned(show.id);
    for (const f of cached.files) if (!avoid.includes(f.rel) && !out.has(f.rel)) options.push({ type: 'folder', show, f, weight: 1, showId: show.id });
  }
  return balanceSources(options, sources);
}

// Parts entre sources : si l'une a un poids (1 à 10), chaque source pèse ce
// poids, quel que soit son nombre de morceaux. Sans poids : au morceau (comme avant).
function balanceSources(options, sources) {
  if (!sources.some((s) => s.weight > 0)) return options;
  const total = new Map();
  for (const o of options) total.set(o.showId, (total.get(o.showId) || 0) + o.weight);
  const weightOf = (id) => sources.find((s) => s.id === id)?.weight || 5;
  return options.map((o) => ({ ...o, weight: (o.weight / total.get(o.showId)) * weightOf(o.showId) }));
}

// ── Voix fabriquées (Studio) ─────────────────────────────────────────────────
const voiceJobs = new Map(); // showId → Promise
export const voiceError = (id) => state.checks[`voice:${id}`]?.reason || '';
const voiceContext = () => ({ day: ymd(new Date()), station: state.settings.antenna.station, userName: state.settings.userName, voice: voiceKey(voiceFor(state.settings, 'jingle')) });
export const voiceText = (spec) => announceText(spec.text, Date.now(), state.settings.userName, state.settings.antenna.station);
export const voiceReady = (show) => state.episodes.find((e) => e.showId === show.id && e.status === 'ready' && e.key === voiceSignature(show.source.voice, voiceContext())) || null;
export const isMakingVoice = (id) => voiceJobs.has(id);

// Le fichier d'une source « Voix » : prêt, ou fabriqué maintenant.
export function voiceEpisode(show) {
  const ready = voiceReady(show);
  if (ready) return Promise.resolve(ready);
  if (voiceJobs.has(show.id)) return voiceJobs.get(show.id);
  const job = (async () => {
    const spec = show.source.voice;
    const sig = voiceSignature(spec, voiceContext());
    const res = await renderVoiceFile(spec, voiceText(spec), newId('v')).catch((err) => ({ ok: false, error: String(err?.message || err) }));
    if (!res.ok) {
      state.checks[`voice:${show.id}`] = { status: 'error', reason: res.error, unsupported: res.unsupported === true, at: Date.now() };
      changed();
      return null;
    }
    delete state.checks[`voice:${show.id}`];
    // L'ancienne version de ce jingle laisse la place.
    for (const e of state.episodes.filter((x) => x.showId === show.id)) removeEpisode(e.id, false);
    return addEpisode({
      showId: show.id, key: sig, title: show.name, origin: 'pool', status: 'ready', progress: 1,
      src: { type: 'file', file: res.file }, size: res.size, duration: res.duration, engine: res.engine,
    });
  })().finally(() => {
    voiceJobs.delete(show.id);
    changed();
  });
  voiceJobs.set(show.id, job);
  changed();
  return job;
}

// Écoute dans l'éditeur : le vrai fichier, fabriqué à part. → { ok, url } | { ok: false, error }
export async function previewVoice(rawSpec) {
  const spec = normalizeShow({ name: 'Essai', category: 'jingle', source: { kind: 'voice', voice: rawSpec } })?.source.voice;
  if (!spec) return { ok: false, error: 'texte vide' };
  const res = await renderVoiceFile(spec, voiceText(spec), `essai${Date.now().toString(36)}`);
  if (!res.ok) return res;
  const url = await call('files', 'url', { file: res.file });
  setTimeout(() => call('files', 'remove', { file: res.file }), 10 * 60_000);
  return url.ok ? { ok: true, url: url.url, duration: res.duration, engine: res.engine } : { ok: false, error: url.error };
}

// Onda 2.0 avait UN dossier de musique dans ses réglages : il devient une
// source « Musique ».
function migrateMusicFolder() {
  const s = state.settings;
  if (!s.musicFolderId) return;
  if (!state.shows.some((x) => x.source.folderId === s.musicFolderId)) {
    const show = normalizeShow({ name: s.musicFolderName || 'Ma musique', category: 'music', color: '#8b5cf6', source: { kind: 'folder', folderId: s.musicFolderId, folderName: s.musicFolderName, mode: 'random' } }, () => newId('s'));
    if (show) state.shows.push(show);
  }
  state.settings = normalizeSettings({ ...s, musicFolderId: '', musicFolderName: '' });
  changed();
}

// ── Magnétoscope ─────────────────────────────────────────────────────────────
async function record(show, occ) {
  if (recordings.has(occ.key)) return;
  const ep = addEpisode({
    showId: show.id,
    occ: occ.key,
    key: occ.key,
    title: `${show.name} — ${new Date(occ.at).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}`,
    url: show.source.urls[0],
    origin: 'recording',
    duration: show.duration * 60,
  });
  recordings.set(occ.key, ep);
  changed();
  const res = await call('files', 'record', { url: show.source.urls[0], seconds: show.duration * 60, name: ep.id, jobId: ep.id });
  recordings.delete(occ.key);
  const e = episodeById(ep.id);
  if (!e) return;
  if (res.ok) {
    Object.assign(e, { src: { type: 'file', file: res.file }, size: res.size, status: 'ready', progress: 1 });
    if (state.settings.notify) call('notify', 'show', { title: 'Onda — enregistrement prêt', body: e.title, tag: `episode:${e.id}` });
    analyse(e);
  } else Object.assign(e, { status: 'error', error: String(res.error || 'échec').slice(0, 300) });
  changed();
}

export function stopRecording(key) {
  const ep = recordings.get(key);
  if (ep) call('files', 'cancel', { jobId: ep.id });
}

// ── L'heure est venue ────────────────────────────────────────────────────────
async function due(show, occ, { force = false } = {}) {
  state.notified[occ.key] = Date.now();
  save();
  if (show.record) {
    record(show, occ);
    return;
  }
  // Air Focus joue : on attend la fin du Boost (au plus 3 h).
  if (!force && state.settings.respectFocus && focus.playing && show.start !== 'auto') {
    deferred.set(occ.key, { show, occ, until: Date.now() + 3 * 3600_000 });
    return;
  }
  let episodes = [];
  if (show.id !== MATINALE_ID && show.source.kind !== 'stream') {
    episodes = await prepare(show, occ, { final: true }).catch(() => []);
    // La préparation en cours n'était qu'un essai (sans solution de repli) :
    // c'est l'heure, on retente pour de bon.
    if (!episodes.length) episodes = await prepare(show, occ, { final: true }).catch(() => []);
  }
  player?.onDue(show, occ, episodes);
}

export const prefetchable = (show) => show.id !== MATINALE_ID && !show.record && show.source.kind !== 'stream';

function tick() {
  const now = Date.now();
  const s = state.settings;
  for (const occ of upcoming(allShows(), now - 60_000, now + 2 * DAY_MS)) {
    const show = showById(occ.showId);
    if (!show) continue;
    const prefetchAt = occ.at - s.prefetchMinutes * 60_000;
    if (prefetchable(show) && prefetchAt <= now && !jobs.has(occ.key) && !episodesOf(occ.key).length) {
      const check = state.checks[occ.key];
      if (!check || (check.retryAt && check.retryAt <= now)) prepare(show, occ, { final: false }).catch(() => {});
    }
    // La matinale prépare les épisodes de ses émissions.
    if (show.id === MATINALE_ID && prefetchAt <= now && !state.notified[`${occ.key}:prep`]) {
      state.notified[`${occ.key}:prep`] = now;
      for (const id of s.matinale.showIds) {
        const inner = state.shows.find((x) => x.id === id);
        // Même clé que matinalePlan : préparé ici, rejoué tel quel à l'heure.
        if (inner && prefetchable(inner)) prepare(inner, { ...occ, key: `${MATINALE_ID}@${ymd(new Date(occ.at))}:${id}`, showId: id }).catch(() => {});
      }
    }
    if (!state.notified[occ.key] && occ.at <= now) due(show, occ);
  }
  for (const [key, d] of deferred) {
    if (!focus.playing || now > d.until) {
      deferred.delete(key);
      due(d.show, d.occ, { force: true });
    }
  }
  // Surveillance des liens.
  const today = ymd(new Date(now));
  for (const show of state.shows) {
    if (!show.enabled || !show.source.watch.enabled) continue;
    if (watchDue(show.source.watch, state.watch[show.id]?.at, now, s.watchMinutes, foundToday(show, today))) watchNow(show.id);
  }
  // Vérification du lendemain, chaque soir.
  const nowHm = new Date(now).toTimeString().slice(0, 5);
  if (s.checkAt && nowHm >= s.checkAt && state.lastEvening !== today) {
    state.lastEvening = today;
    checkTomorrow();
  }
  refillPools();
  if (now - housekeepAt > 3600_000) {
    housekeepAt = now;
    cleanup();
  }
  state.lastCheck = now;
  save();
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
  call('notify', 'show', { title: 'Onda — émissions manquées', body: `Pendant l'absence d'Orbit : ${names.join(', ')}. Elles t'attendent dans Onda.`, tag: 'missed' });
  for (const o of missed) {
    const show = showById(o.showId);
    if (show && prefetchable(show)) prepare(show, o).catch(() => {});
  }
  changed();
}

// ── Semaine : ce qui va passer, ce qui manque ────────────────────────────────
// Sans rien télécharger : on regarde ce que chaque source propose et ce que la
// règle choisirait (sans toucher à sa mémoire).
export async function checkWeek(days = 7) {
  const now = Date.now();
  const occs = upcoming(allShows(), now - 3600_000, now + days * DAY_MS);
  const rows = {};
  const memo = new Map();
  for (const occ of occs) {
    const show = showById(occ.showId);
    if (!show) continue;
    if (show.id === MATINALE_ID) {
      rows[occ.key] = { status: 'ok', titles: ['Météo + tes émissions'] };
      continue;
    }
    if (show.source.kind === 'stream') {
      rows[occ.key] = { status: 'live', titles: [show.record ? 'Enregistrement du direct' : 'En direct'] };
      continue;
    }
    const ready = episodesOf(occ.key);
    if (ready.length) {
      rows[occ.key] = { status: 'ready', titles: ready.map((e) => e.title) };
      continue;
    }
    const day = ymd(new Date(occ.at));
    const target = addDays(day, show.source.dateOffset || 0);
    if (show.source.mode === 'date' && target > ymd(new Date(now))) {
      rows[occ.key] = { status: 'later', titles: [], reason: `l’épisode du ${target} sera cherché le jour même` };
      continue;
    }
    if (!memo.has(show.id)) memo.set(show.id, await candidates(show, { maxAge: 10 * 60_000 }).catch((err) => ({ items: [], errors: [{ error: String(err.message || err) }] })));
    const { items, errors } = memo.get(show.id);
    const res = pickItems(items, show.source, state.memory[show.id] || emptyMemory(), day, { final: true, rand: () => 0 });
    const alt = res.picks.length ? null : replacementOf(show);
    const altPick = alt ? await replacementPick(alt, day, { dry: true }) : null;
    if (res.picks.length) rows[occ.key] = { status: res.reason === 'fallback' ? 'fallback' : 'ok', titles: res.picks.map((p) => p.title) };
    else if (altPick?.picks.length) rows[occ.key] = { status: 'fallback', titles: altPick.picks.map((p) => `${alt.name} : ${p.title}`), reason: `remplaçant : ${alt.name}` };
    else {
      rows[occ.key] = {
        status: 'missing',
        titles: [],
        reason: errors.length && !items.length ? `source injoignable : ${errors[0].error}` : show.source.mode === 'date' ? `aucun épisode daté du ${target}` : 'aucun épisode ne correspond',
      };
    }
  }
  state.week = { at: Date.now(), rows };
  changed();
  return state.week;
}

async function checkTomorrow() {
  const week = await checkWeek(2);
  const tomorrow = ymd(new Date(Date.now() + DAY_MS));
  const missing = Object.entries(week.rows).filter(([key, r]) => r.status === 'missing' && key.includes(`@${tomorrow}`));
  if (!missing.length) return;
  const names = [...new Set(missing.map(([key]) => showById(key.split('@')[0])?.name).filter(Boolean))];
  call('notify', 'show', {
    title: `Onda — demain, ${missing.length > 1 ? `${missing.length} émissions n’ont` : 'une émission n’a'} rien à jouer`,
    body: `${names.join(', ')} : à vérifier dans Onda (Semaine).`,
    tag: 'week',
  });
}

// ── Conservation ─────────────────────────────────────────────────────────────
export async function cleanup(playingId = player?.playingEpisodeId?.()) {
  const twins = dropWatchedTwins();
  const now = Date.now();
  const keep = [playingId, ...(player?.queuedEpisodeIds?.() || [])];
  for (const o of upcoming(allShows(), now, now + DAY_MS)) for (const e of episodesOf(o.key)) keep.push(e.id);
  // Encore un passage aujourd'hui : l'épisode du jour reste (même écouté), il
  // resservira sans être retéléchargé.
  const today = ymd(new Date(now));
  const endOfDay = new Date(new Date(now).setHours(23, 59, 59, 999)).getTime();
  const laterToday = new Set(upcoming(allShows(), now, endOfDay).map((o) => o.showId));
  for (const e of state.episodes) if (e.day === today && laterToday.has(e.showId)) keep.push(e.id);
  // Réserve : les morceaux les plus récents de chaque source restent ; les
  // autres (déjà joués, remplacés) partent.
  const poolExtra = [];
  for (const show of state.shows.filter(isPoolShow)) {
    const mine = state.episodes.filter((e) => e.showId === show.id && e.origin === 'pool' && e.status === 'ready')
      .sort((a, b) => (a.poolPlays || 0) - (b.poolPlays || 0) || b.addedAt - a.addedAt);
    const size = poolSize(show) + 2;
    mine.slice(0, size).forEach((e) => keep.push(e.id));
    poolExtra.push(...mine.slice(size).map((e) => e.id));
  }
  // Réserve d'une source supprimée ou devenue émission.
  for (const e of state.episodes) if (e.origin === 'pool' && !isPoolShow(showById(e.showId))) poolExtra.push(e.id);
  const victims = [...retentionVictims(state.episodes.filter((e) => e.origin !== 'pool' || keep.includes(e.id)), state.settings, now, keep), ...poolExtra];
  for (const e of state.episodes) if (e.status === 'error' && now - e.addedAt > DAY_MS) victims.push(e.id);
  for (const id of victims) removeEpisode(id, false);
  // Fichiers sans fiche (téléchargement interrompu, ancienne version…).
  const listed = await call('files', 'list');
  if (listed.ok) {
    const used = new Set(state.episodes.filter((e) => e.src?.type === 'file').map((e) => e.src.file));
    const busy = new Set(state.episodes.filter((e) => e.status === 'downloading').map((e) => e.id));
    for (const f of listed.files) {
      const id = f.file.replace(/\..*$/, '');
      if (!used.has(f.file) && !busy.has(id) && now - f.mtime > 3600_000) call('files', 'remove', { file: f.file });
    }
  }
  if (victims.length || twins) changed();
}

export function removeEpisode(id, notify = true) {
  const i = state.episodes.findIndex((e) => e.id === id);
  if (i < 0) return false;
  const [ep] = state.episodes.splice(i, 1);
  if (ep.status === 'downloading') call('files', 'cancel', { jobId: ep.id });
  if (ep.src?.type === 'file') call('files', 'remove', { file: ep.src.file });
  if (notify) changed();
  return true;
}

export const diskBytes = () => state.episodes.reduce((s, e) => s + (e.src?.type === 'file' ? e.size || 0 : 0), 0);

// ── Actions ──────────────────────────────────────────────────────────────────
export function saveShow(raw) {
  const clean = normalizeShow(raw, () => newId('s'));
  if (!clean) return { ok: false, error: 'émission incomplète : nom, source et horaire sont nécessaires' };
  const i = state.shows.findIndex((s) => s.id === clean.id);
  if (i >= 0) {
    // Source changée : la mémoire du choix repart de zéro.
    if (JSON.stringify(state.shows[i].source.urls) !== JSON.stringify(clean.source.urls) || state.shows[i].source.folderId !== clean.source.folderId) {
      delete state.memory[clean.id];
      delete state.watch[clean.id];
    }
    state.shows[i] = clean;
  } else if (state.shows.length >= MAX_SHOWS) return { ok: false, error: 'trop d’émissions' };
  else state.shows.push(clean);
  sourceCache.delete(clean.id);
  state.week = null;
  changed();
  if (clean.source.kind === 'voice' && clean.enabled) voiceEpisode(clean);
  return { ok: true, show: clean };
}

// Un passage déplacé depuis le calendrier garde ce qui était déjà prêt pour
// lui (épisode téléchargé, vérification) : sans ça, Onda le re-téléchargerait.
export function moveOccurrenceData(oldKey, newKey) {
  if (!oldKey || !newKey || oldKey === newKey) return;
  for (const e of state.episodes) {
    if (e.occ === oldKey) e.occ = newKey;
    if (e.alsoOcc?.includes(oldKey)) e.alsoOcc = e.alsoOcc.map((k) => (k === oldKey ? newKey : k));
  }
  if (state.checks[oldKey]) {
    state.checks[newKey] = state.checks[oldKey];
    delete state.checks[oldKey];
  }
}

export function deleteShow(id) {
  state.shows = state.shows.filter((s) => s.id !== id);
  state.settings.matinale.showIds = state.settings.matinale.showIds.filter((x) => x !== id);
  // Plus de remplaçant ni d'étape d'antenne vers une source disparue.
  for (const s of state.shows) if (s.source.fallbackShowId === id) s.source = { ...s.source, fallbackShowId: '', missing: 'skip' };
  for (const r of state.settings.antenna.rotations) r.steps = r.steps.map((st) => (st.sourceId === id ? { ...st, sourceId: '' } : st));
  delete state.memory[id];
  delete state.watch[id];
  changed();
  cleanup();
}

export function resetMemory(id) {
  delete state.memory[id];
  changed();
}

export function saveSettings(patch) {
  state.settings = normalizeSettings({ ...state.settings, ...patch });
  changed();
  cleanup();
  return state.settings;
}

// Aperçu d'une source dans l'éditeur : ce qu'elle propose, ce que la règle
// choisirait aujourd'hui.
export async function preview(rawSource) {
  const show = normalizeShow({ name: 'Aperçu', source: rawSource, schedule: { days: [0, 1, 2, 3, 4, 5, 6], times: ['12:00'] } });
  if (!show) return { ok: false, error: 'source incomplète' };
  const res = await resolveSource(show.source, { cacheKey: null });
  const items = applyFilters(res.items, show.source.filters);
  const pick = pickItems(items, show.source, emptyMemory(), ymd(new Date()), { final: true, rand: () => 0 });
  return { ok: true, total: res.items.length, items: items.slice(0, 12), errors: res.errors, title: res.title, picks: pick.picks, reason: pick.reason };
}

export async function fetchNow(showId) {
  const show = showById(showId);
  if (!show || !prefetchable(show)) return { ok: false, error: 'rien à récupérer pour cette émission' };
  const now = Date.now();
  const occ = upcoming([show], now - 12 * 3600_000, now + 8 * DAY_MS).find((o) => o.at > now - 3 * 3600_000)
    || { showId, at: now, key: `${showId}@now-${now}`, duration: show.duration };
  delete state.checks[occ.key];
  const eps = await prepare(show, occ, { final: true });
  return eps.length ? { ok: true, episodeId: eps[0].id, occ } : { ok: false, error: state.checks[occ.key]?.reason || 'rien trouvé' };
}

// « Écouter plus tard » : une adresse quelconque → l'audio dans la file.
export async function addLink(url, title = '', { origin = 'orbit' } = {}) {
  const href = safeUrl(url);
  if (!href) return { ok: false, error: 'adresse invalide' };
  if (origin === 'assistant' && isLocalAddress(href)) return { ok: false, error: 'les adresses du réseau local ne sont pas acceptées depuis l’assistant' };
  const kind = classifyUrl(href);
  if (kind === 'stream') return { ok: false, error: 'c’est un direct : écoute-le « Maintenant », ou crée une émission' };
  let item = { key: href, title: String(title || '').slice(0, 200) || href, url: href, via: kind === 'media' ? 'media' : 'direct' };
  if (kind === 'rss') {
    const feed = await fetchFeed(href).catch(() => null);
    if (!feed?.items.length) return { ok: false, error: 'ce flux ne contient aucun épisode' };
    item = { ...feed.items[0], title: `${feed.title ? `${feed.title} — ` : ''}${feed.items[0].title}` };
  }
  const ep = addEpisode({ key: item.key, title: item.title, url: item.url, image: item.image || '', origin: 'link' });
  if (!title && kind === 'media') {
    call('media', 'title', { url: href }).then((res) => {
      const e = episodeById(ep.id);
      if (res.ok && res.title && e) {
        e.title = res.title;
        changed();
      }
    });
  }
  downloadInto(ep, item).catch(() => {});
  return { ok: true, episodeId: ep.id };
}

export function retry(id) {
  const ep = episodeById(id);
  if (!ep || ep.status !== 'error' || !ep.url) return;
  Object.assign(ep, { status: 'downloading', error: '', progress: 0 });
  changed();
  downloadInto(ep, { key: ep.key, url: ep.url, via: classifyUrl(ep.url) === 'media' ? 'media' : 'direct', video: ep.video }).catch(() => {});
}

export function importOpml(xml) {
  const feeds = parseOpml(xml);
  const known = new Set(state.shows.flatMap((s) => s.source.urls));
  let added = 0;
  for (const f of feeds) {
    if (known.has(f.url) || state.shows.length >= MAX_SHOWS) continue;
    // Importés EN PAUSE : il reste à choisir l'heure de chacun.
    const show = normalizeShow({ name: f.title, source: { kind: 'rss', urls: [f.url], mode: 'new' }, schedule: { days: [1, 2, 3, 4, 5], times: ['08:00'] }, enabled: false }, () => newId('s'));
    if (show) {
      state.shows.push(show);
      known.add(f.url);
      added += 1;
    }
  }
  if (added) changed();
  return { found: feeds.length, added };
}

export const exportOpml = () => buildOpml(state.shows);

export function dismissMissed(key) {
  state.missed = key ? state.missed.filter((m) => m.key !== key) : [];
  changed();
}

export function setChain(chainKey, value) {
  state.settings.chains = { ...state.settings.chains, [chainKey]: value === true };
  changed();
}

export function progress(id, position) {
  const ep = episodeById(id);
  if (ep) {
    ep.position = Math.max(0, Number(position) || 0);
    save();
  }
}

export function listened(id) {
  const ep = episodeById(id);
  if (ep) {
    ep.listenedAt = Date.now();
    ep.position = 0;
  }
  changed();
  setTimeout(() => cleanup(), 2000);
}

export async function geocode(city) {
  const name = String(city || '').trim().slice(0, 80);
  if (!name) return { ok: false };
  const res = await call('net', 'fetch', { url: `https://geocoding-api.open-meteo.com/v1/search?count=1&language=fr&name=${encodeURIComponent(name)}`, maxBytes: 256 * 1024 });
  if (!res.ok) return { ok: false, error: res.error };
  try {
    const hit = JSON.parse(res.text)?.results?.[0];
    if (!hit) return { ok: false, error: 'ville introuvable' };
    return { ok: true, city: hit.name, country: hit.country || '', lat: hit.latitude, lon: hit.longitude };
  } catch {
    return { ok: false, error: 'réponse illisible' };
  }
}

// Ma matinale : texte d'ouverture (météo) + épisodes prêts de ses émissions.
// Météo du jour, dite par la voix (ville de Ma matinale) ; gardée 30 min.
let weatherCache = { at: 0, key: '', text: '' };
export const hasWeatherCity = () => Number.isFinite(state.settings.matinale.lat) && Number.isFinite(state.settings.matinale.lon);
export async function weatherNow() {
  const m = state.settings.matinale;
  if (!hasWeatherCity()) return '';
  const key = `${m.lat},${m.lon}`;
  if (weatherCache.key === key && Date.now() - weatherCache.at < 30 * 60_000) return weatherCache.text;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${m.lat}&longitude=${m.lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`;
  const res = await call('net', 'fetch', { url, maxBytes: 256 * 1024 });
  let text = '';
  try {
    if (res.ok) text = weatherSentence(JSON.parse(res.text), m.city);
  } catch {
    text = '';
  }
  if (text) weatherCache = { at: Date.now(), key, text };
  return text;
}

export async function matinalePlan() {
  const m = state.settings.matinale;
  const weather = await weatherNow();
  const now = Date.now();
  const today = ymd(new Date(now));
  const episodes = [];
  for (const id of m.showIds) {
    const show = state.shows.find((s) => s.id === id);
    if (!show) continue;
    if (show.source.kind === 'stream') {
      episodes.push({ stream: show.source.urls[0], show: show.name, minutes: show.duration });
      continue;
    }
    // La MÊME règle que l'émission à son heure (par date, nouveau…) : la
    // matinale ne joue pas autre chose que ce que l'émission aurait joué.
    const eps = prefetchable(show)
      ? await prepare(show, { showId: id, at: now, key: `${MATINALE_ID}@${today}:${id}`, duration: show.duration }, { final: true }).catch(() => [])
      : [];
    const ready = eps.find((e) => e.status === 'ready');
    if (ready) episodes.push({ id: ready.id, show: show.name });
  }
  return { weather, episodes, musicMinutes: m.musicMinutes, name: state.settings.userName };
}

// Vue calculée pour l'interface et le lecteur.
export function view() {
  const now = Date.now();
  const occs = upcoming(allShows(), now - 3 * 3600_000, now + 7 * DAY_MS).map((o) => ({
    ...o,
    episodes: episodesOf(o.key).map((e) => e.id),
    fetching: jobs.has(o.key),
    recording: recordings.has(o.key),
    check: state.checks[o.key] || null,
  }));
  const durations = {};
  for (const o of occs) {
    const ep = o.episodes.length ? episodeById(o.episodes[0]) : null;
    if (ep?.duration) durations[o.key] = Math.ceil(ep.duration / 60);
  }
  return {
    now,
    upcoming: occs,
    pairs: chainablePairs(occs.filter((o) => o.at > now - 3600_000), state.settings.gapMinutes, durations),
  };
}

// ── Démarrage ────────────────────────────────────────────────────────────────
export async function start() {
  const t = await call('media', 'tools');
  if (t.ok) tools = t;
  const f = await call('focus', 'state');
  if (f.ok) focus = f;
  migrateMusicFolder();
  detectMissed();
  tick();
  // Un seul minuteur, même si le démarrage est relancé.
  clearInterval(timer);
  timer = setInterval(tick, TICK);
}

export function onHostEvent(ev) {
  if (ev.type === 'focus') focus = ev.state || { playing: false };
  if (ev.type === 'resume') tick();
  if (ev.type === 'job') {
    const ep = episodeById(ev.jobId);
    if (ep && ev.total) {
      const p = Math.min(0.99, ev.received / ev.total);
      if (Math.abs(p - (ep.progress || 0)) > 0.02) {
        ep.progress = p;
        changed();
      }
    }
  }
}

