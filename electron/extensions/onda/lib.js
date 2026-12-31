// ---------------------------------------------------------------------------
// Onda — logique PURE (sans DOM ni Orbit), testée par `node --test`
// (test/onda-extension.test.js).
//
// Une ÉMISSION dit QUOI écouter et QUAND :
//   • une SOURCE : plusieurs liens (YouTube, Facebook, SoundCloud… — chaînes,
//     playlists ou vidéos —, fichiers audio, flux RSS), un podcast, un dossier
//     de l'ordinateur ou une radio en direct ;
//   • une RÈGLE de choix, reprise d'Ondaria : par date dans le titre (avec
//     décalage pour les rediffusions), par numéro d'épisode, au hasard sans
//     répétition, le plus récent, le plus ancien, alphabétique, toujours le
//     même, ou seulement du nouveau — avec filtres (mots-clés, âge), rythme
//     (nouveau à chaque passage, le même toute la journée, le même N fois) et
//     solution de repli si rien ne correspond ;
//   • un HORAIRE : jours et heures, heures différentes selon le jour, dates
//     précises, période de validité ;
//   • un DÉPART : demander, lancer tout seul, après ce qui joue, ou en file.
//
// Les fichiers ne sont gardés que le temps choisi. L'ANTENNE (facultative) fait
// tourner de la musique en continu selon des rotations (voir plus bas).
// ---------------------------------------------------------------------------

export const SOURCE_KINDS = ['links', 'rss', 'folder', 'stream', 'voice'];
export const PICK_MODES = ['new', 'newest', 'date', 'sequence', 'random', 'oldest', 'alpha', 'fixed'];
export const ADVANCES = ['each', 'daily', 'every'];
// Mode « par date » : où lire la date d'un épisode, et dans quel ordre.
export const DATE_SOURCES = ['title-first', 'published-first', 'title', 'published'];
export const MISSING = ['skip', 'newest', 'random', 'fallback', 'show'];
export const STARTS = ['ask', 'auto', 'after', 'queue'];
export const FILLERS = ['ask', 'generated', 'music', 'stream', 'none'];
// Catégories, comme dans Ondaria : ce qu'on récupère n'est pas toujours une
// émission. Une source « Musique » sert entre deux émissions ; un « Jingle »
// peut passer juste avant une émission. Seules les émissions ont forcément un
// horaire.
export const CATEGORIES = ['show', 'music', 'jingle', 'other'];
export const CATEGORY_LABEL = { show: 'Émission', music: 'Musique', jingle: 'Jingle', other: 'Autre' };
// Réserve gardée prête, par source, pour la musique et les jingles.
export const POOL_SIZE = { music: 6, jingle: 3 };
export const RETENTIONS = ['listened', '1d', '3d', '7d', '30d'];
export const MAX_URLS = 12;
export const DAY_MS = 86400000;
const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)(\?|#|$)/i;

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const clampInt = (v, min, max, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
// Caractères de contrôle (sauts de ligne compris) remplacés par une espace.
export const text = (v, max) =>
  Array.from(String(v ?? ''), (ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch)).join('').trim().slice(0, max);
const isHm = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
// « 7:05 », « 7h05 », « 07:05 », « 7h » → « 07:05 » ; sinon null.
export const toHm = (v) => {
  const m = String(v || '').trim().match(/^(\d{1,2})\s*[:hH]\s*(\d{2})?$/);
  if (!m) return null;
  const out = `${m[1].padStart(2, '0')}:${m[2] || '00'}`;
  return isHm(out) ? out : null;
};
const isYmd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const isStamp = (v) => /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
const stamps = (list, max) => [...new Set((Array.isArray(list) ? list : []).filter(isStamp))].sort().slice(-max);

export function safeUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    return u.href;
  } catch {
    return null;
  }
}

// Adresse du réseau local (localhost, 10.x, 192.168.x, 172.16-31.x, 169.254.x,
// .local, IPv6 locale). L'assistant n'y envoie pas Onda : une page piégée ne
// doit pas pouvoir lui faire sonder le réseau de l'utilisateur.
export function isLocalAddress(url) {
  const href = safeUrl(url);
  if (!href) return false;
  const host = new URL(href).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (host === '::1' || /^f[cd][0-9a-f]{2}:/.test(host) || host.startsWith('fe80:')) return true;
  const ip = host.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return a === 127 || a === 10 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

// Nature probable d'une adresse : 'stream' (direct), 'rss', 'file' (audio
// direct) ou 'media' (page YouTube & co, passée à yt-dlp).
export function classifyUrl(url) {
  const href = safeUrl(url);
  if (!href) return null;
  const u = new URL(href);
  const p = u.pathname.toLowerCase();
  if (/\.(m3u8?|pls)$/.test(p) || /(^|\.)(icecast|shoutcast|radio)|:8000$|:8080$/.test(u.host) || /\/(live|stream)(\.|\/|$)/.test(p)) return 'stream';
  if (/(\.rss|\.xml|\/feed\/?|\/rss\/?|podcast.*\.xml|\/feeds?\/)/.test(p) || /feeds?\./.test(u.host)) return 'rss';
  if (AUDIO_EXT.test(p)) return 'file';
  return 'media';
}

// ── Direct YouTube ou Facebook ───────────────────────────────────────────────
export function liveSite(url) {
  const host = siteOf(url).replace(/^web\./, '');
  if (/(^|\.)youtube\.com$|^youtu\.be$/.test(host)) return 'youtube';
  if (/(^|\.)facebook\.com$|^fb\.watch$/.test(host)) return 'facebook';
  return null;
}

// Ce qu'il faut lire : une vidéo précise ({ id }), ou la page qui dit quel est
// le direct du moment ({ page }) — chaîne YouTube, page Facebook, lien court.
export function liveTarget(url) {
  const site = liveSite(url);
  if (!site) return null;
  const u = new URL(url);
  if (site === 'youtube') {
    const id = youtubeVideoId(url);
    if (id) return { site, id };
    const base = u.pathname.match(/^\/(@[^/]+|(?:channel|c|user)\/[^/]+)/)?.[1];
    return base ? { site, page: `https://www.youtube.com/${base}/live` } : null;
  }
  const id = u.pathname.match(/\/(?:videos|reel)\/(?:[^/]+\/)?(\d{8,})/)?.[1] || (/^\d{8,}$/.test(u.searchParams.get('v') || '') ? u.searchParams.get('v') : null);
  if (id) return { site, id };
  if (u.pathname === '/profile.php' && /^\d+$/.test(u.searchParams.get('id') || '')) return { site, page: `https://www.facebook.com/${u.searchParams.get('id')}/live` };
  const name = u.pathname.match(/^\/(?:pages\/[^/]+\/|people\/[^/]+\/)?([^/]+)/)?.[1];
  if (!name) return null;
  // Lien de partage : la page où il mène dit de quelle vidéo il s'agit.
  if (siteOf(url) === 'fb.watch' || ['share', 'watch', 'story.php'].includes(name)) return { site, page: u.href };
  return { site, page: `https://www.facebook.com/${name}/live` };
}

// Le direct en cours d'après cette page ; null s'il n'y en a pas.
export function liveInPage(site, html) {
  const text = String(html || '');
  const id = site === 'youtube'
    ? text.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/)?.[1]
    : (text.match(/"currently_live_video":\{"id":"(\d{8,})"/) || text.match(/"id":"(\d{8,})"[^{}]{0,400}?"(?:broadcast_status":"LIVE"|is_live_streaming":true)/))?.[1];
  return id ? { site, id } : null;
}

// Le site, pour l'afficher (« youtube.com », « soundcloud.com »).
export function siteOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\.|^m\./, '');
  } catch {
    return '';
  }
}

// ── Réglages ─────────────────────────────────────────────────────────────────
export const DEFAULT_SETTINGS = {
  userName: '',
  notify: true,
  gapMinutes: 20,
  filler: 'ask',
  jingleBefore: false,
  fillerStream: '',
  musicFolderId: '',
  musicFolderName: '',
  chains: {}, // { 'showA>showB': true|false } — réponse mémorisée
  retention: 'listened',
  maxDiskMb: 2000,
  prefetchMinutes: 60,
  watchMinutes: 180,
  speed: 1,
  // Vidéo : 'theater' (cinéma), 'pip' (vignette déplaçable), 'hidden' (son seul).
  videoMode: 'theater',
  videoPos: null, // place de la vignette : { right, bottom }
  skipSilence: false,
  normalize: true,
  respectFocus: true,
  autoChain: true,
  missed: true,
  volume: 0.9,
  checkAt: '20:00', // vérification du lendemain (vide = jamais)
  matinale: {
    enabled: false,
    at: '07:30',
    days: [1, 2, 3, 4, 5],
    city: '',
    lat: null,
    lon: null,
    showIds: [],
    musicMinutes: 0,
    autoplay: false,
  },
  antenna: null, // voir normalizeAntenna
  // Voix d'Onda (Orbit 1.27.0 et plus) : `lang` = une voix installée dans
  // cette langue ; `voice` = une voix précise. Les deux vides : la voix choisie
  // dans Orbit. Français par défaut : les textes d'Onda (Ma matinale, l'heure)
  // sont en français, quelle que soit la voix d'Orbit.
  voice: { voice: '', lang: 'fr' },
  // Une voix par usage (Onda 2.10) ; null = la voix d'Onda ci-dessus.
  // Une source « Voix » (jingle) peut aussi avoir la sienne (`voice.voice`).
  voiceFor: { matinale: null, announce: null, jingle: null },
};

export const VOICE_USAGES = ['matinale', 'announce', 'jingle'];

// Voix d'Onda, nettoyée. Absente (avant Onda 2.9) : le défaut, en français.
export function normalizeVoicePref(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS.voice };
  const voice = String(raw.voice || '');
  const lang = String(raw.lang || '').toLowerCase();
  return {
    voice: /^[A-Za-z0-9][\w.-]{0,119}(?:#\d{1,4})?$/.test(voice) ? voice : '',
    lang: /^[a-z]{2,3}$/.test(lang) ? lang : '',
  };
}

// Voix d'un usage : `null` (absente, ou non-objet) = la voix d'Onda.
const optionalVoice = (raw) => (raw && typeof raw === 'object' ? normalizeVoicePref(raw) : null);

export function normalizeVoiceFor(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return Object.fromEntries(VOICE_USAGES.map((u) => [u, optionalVoice(r[u])]));
}

// La voix qui parle pour un usage : celle de la source (jingle), sinon celle
// de l'usage, sinon celle d'Onda.
export function voiceFor(settings, usage, own = null) {
  return optionalVoice(own) || optionalVoice(settings?.voiceFor?.[usage]) || normalizeVoicePref(settings?.voice);
}

// « modèle#n » → { model, speaker } (speaker : null sans numéro).
export function splitVoiceId(id) {
  const m = /^(.*?)(?:#(\d{1,4}))?$/.exec(String(id || ''));
  return { model: m[1], speaker: m[2] === undefined ? null : Number(m[2]) };
}

// Locuteurs d'une voix de `tts.voices` : [{ value, label }] — vide si elle
// n'en a qu'un. 256 au plus (certains modèles en ont des centaines).
export function speakerOptions(voice) {
  const n = Math.min(256, Number(voice?.speakers) || 1);
  if (n < 2) return [];
  const names = Array.isArray(voice.speakerNames) ? voice.speakerNames : [];
  return Array.from({ length: n }, (_, i) => {
    const name = String(names[i] || '').trim();
    return { value: i, label: name ? name.charAt(0).toUpperCase() + name.slice(1) : `Locuteur ${i + 1}` };
  });
}

// Clé d'une voix pour la signature des fichiers fabriqués (locuteur compris).
export function voiceKey(pref) {
  const v = normalizeVoicePref(pref);
  if (v.voice) return `voice:${v.voice}`;
  return v.lang ? `lang:${v.lang}` : 'orbit';
}

// Paramètres de l'outil `tts` d'Orbit pour cette voix : rien pour la voix
// d'Orbit. Une version d'Orbit plus ancienne ignore ces paramètres.
export function voiceParams(pref) {
  const v = normalizeVoicePref(pref);
  const out = {};
  if (v.voice) out.voice = v.voice;
  if (v.lang) out.lang = v.lang;
  return out;
}

// Choix proposés pour la voix d'Onda, à partir de `tts.voices` d'Orbit :
// [{ value, label, group?, pref }]. `value` encode le choix pour un <select>.
export function voiceChoices(voices = [], langName = (l) => l) {
  const list = (Array.isArray(voices) ? voices : []).filter((v) => v && typeof v.id === 'string');
  const out = [{ value: 'orbit', label: 'Voix choisie dans Orbit', pref: { voice: '', lang: '' } }];
  const langs = [...new Set(['fr', ...list.map((v) => String(v.lang || '').toLowerCase()).filter((l) => /^[a-z]{2,3}$/.test(l))])];
  for (const lang of langs) {
    out.push({ value: `lang:${lang}`, label: langName(lang), group: 'Par langue (la voix installée)', pref: { voice: '', lang } });
  }
  for (const v of list) {
    const lang = /^[a-z]{2,3}$/.test(String(v.lang || '')) ? v.lang : '';
    const details = [lang ? langName(lang) : '', v.country, v.quality].filter(Boolean).join(' · ');
    out.push({ value: `voice:${v.id}`, label: `${v.name || v.id}${details ? ` (${details})` : ''}`, group: 'Voix précise', pref: normalizeVoicePref({ voice: v.id, lang }) });
  }
  return out;
}

// Valeur du <select> pour une voix enregistrée (sans le locuteur, choisi à part).
export function voiceChoiceValue(pref) {
  const v = normalizeVoicePref(pref);
  if (v.voice) return `voice:${splitVoiceId(v.voice).model}`;
  return v.lang ? `lang:${v.lang}` : 'orbit';
}

export function normalizeDays(days, fallback = []) {
  if (!Array.isArray(days)) return fallback;
  return [...new Set(days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
}

const normalizeTimes = (list, max = 8) =>
  [...new Set((Array.isArray(list) ? list : [list]).map(toHm).filter(Boolean))].sort().slice(0, max);

export function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULT_SETTINGS;
  const m = s.matinale && typeof s.matinale === 'object' ? s.matinale : {};
  const chains = {};
  if (s.chains && typeof s.chains === 'object') {
    for (const [k, v] of Object.entries(s.chains).slice(0, 200)) {
      if (/^[\w-]{1,40}>[\w-]{1,40}$/.test(k) && typeof v === 'boolean') chains[k] = v;
    }
  }
  return {
    userName: text(s.userName, 40),
    notify: s.notify !== false,
    gapMinutes: clampInt(s.gapMinutes, 0, 120, d.gapMinutes),
    // « folder » (Onda 2.0) : le dossier est devenu une source « Musique ».
    filler: s.filler === 'folder' ? 'music' : FILLERS.includes(s.filler) ? s.filler : d.filler,
    jingleBefore: s.jingleBefore === true,
    fillerStream: safeUrl(s.fillerStream) || '',
    musicFolderId: /^d[0-9a-f]{10}$/.test(String(s.musicFolderId || '')) ? s.musicFolderId : '',
    musicFolderName: text(s.musicFolderName, 120),
    chains,
    retention: RETENTIONS.includes(s.retention) ? s.retention : d.retention,
    maxDiskMb: clampInt(s.maxDiskMb, 100, 100000, d.maxDiskMb),
    prefetchMinutes: clampInt(s.prefetchMinutes, 5, 24 * 60, d.prefetchMinutes),
    watchMinutes: clampInt(s.watchMinutes, 15, 7 * 24 * 60, d.watchMinutes),
    speed: [0.8, 1, 1.1, 1.25, 1.5, 1.75, 2].includes(Number(s.speed)) ? Number(s.speed) : 1,
    videoMode: ['theater', 'pip', 'hidden'].includes(s.videoMode) ? s.videoMode : 'theater',
    videoPos: s.videoPos && Number.isFinite(Number(s.videoPos.right)) && Number.isFinite(Number(s.videoPos.bottom))
      ? { right: Math.max(0, Math.min(10000, Math.round(Number(s.videoPos.right)))), bottom: Math.max(0, Math.min(10000, Math.round(Number(s.videoPos.bottom)))) }
      : null,
    skipSilence: s.skipSilence === true,
    normalize: s.normalize !== false,
    respectFocus: s.respectFocus !== false,
    autoChain: s.autoChain !== false,
    missed: s.missed !== false,
    volume: Number.isFinite(Number(s.volume)) ? Math.min(1, Math.max(0, Number(s.volume))) : d.volume,
    checkAt: s.checkAt === '' ? '' : toHm(s.checkAt) || d.checkAt,
    matinale: {
      enabled: m.enabled === true,
      at: toHm(m.at) || d.matinale.at,
      days: normalizeDays(m.days, d.matinale.days),
      city: text(m.city, 80),
      lat: Number.isFinite(Number(m.lat)) && m.lat !== null ? Number(m.lat) : null,
      lon: Number.isFinite(Number(m.lon)) && m.lon !== null ? Number(m.lon) : null,
      showIds: Array.isArray(m.showIds) ? m.showIds.filter((id) => /^[\w-]{1,40}$/.test(id)).slice(0, 8) : [],
      musicMinutes: clampInt(m.musicMinutes, 0, 60, 0),
      autoplay: m.autoplay === true,
    },
    antenna: normalizeAntenna(s.antenna),
    voice: normalizeVoicePref(s.voice),
    voiceFor: normalizeVoiceFor(s.voiceFor),
  };
}

// ── Émissions ────────────────────────────────────────────────────────────────
// Ancienne forme (Onda 1, intégrée à Orbit) : { source: { type, url }, pick,
// days, date, at, autoplay }. Lue telle quelle, convertie à l'enregistrement.
function fromV1(s) {
  const type = s.source?.type ?? s.type;
  const url = s.source?.url ?? s.url;
  const kind = type === 'rss' ? 'rss' : type === 'stream' ? 'stream' : 'links';
  const mode = s.pick === 'today' ? 'date' : s.pick === 'latest' ? 'newest' : 'new';
  return {
    ...s,
    source: { kind, urls: [url], mode },
    schedule: { days: s.date ? [] : s.days, dates: s.date ? [s.date] : [], times: [s.at] },
    start: s.autoplay ? 'auto' : 'ask',
  };
}

export const MAX_FORMAT_RULES = 16;

function formatRules(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_FORMAT_RULES).flatMap(rule => {
    if (typeof rule?.video !== 'boolean' || !Array.isArray(rule.days)) return [];
    const days = normalizeDays(rule.days);
    const from = toHm(rule.from);
    const until = toHm(rule.until);
    if ((rule.days.length && !days.length) || (rule.from && !from) || (rule.until && !until)) return [];
    const searchIn = ['description', 'all'].includes(rule.searchIn) ? rule.searchIn : 'title';
    return [{ days, from: from || '', until: until || '', video: rule.video,
      searchIn, contains: text(rule.contains, 300) }];
  });
}

// Heure locale du passage, même si la préparation a lieu la veille.
// Une plage de nuit appartient au jour où elle commence.
export function videoAt(source, at, item = {}) {
  const date = new Date(at);
  const hm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  for (const rule of source.formatRules || []) {
    const { days, from, until } = rule;
    let day = date.getDay();
    if (from && until && from > until) {
      if (hm >= until && hm < from) continue;
      if (hm < until) day = (day + 6) % 7;
    } else if (from !== until && ((from && hm < from) || (until && hm >= until))) continue;
    if (days.length && !days.includes(day)) continue;
    const terms = words(rule.contains).map(fold).filter(Boolean);
    if (terms.length) {
      const fields = rule.searchIn === 'all' ? [item.title, item.description] : [item[rule.searchIn || 'title']];
      const values = fields.map(value => fold(value).replace(/\s+/g, ' '));
      if (!terms.some(term => values.some(value => value.includes(term.replace(/\s+/g, ' '))))) continue;
    }
    return rule.video;
  }
  return source.video === true;
}

// ── Renouvellement d'une réserve (musique, jingles…) ─────────────────────────
// Garder la sélection un temps, puis la remplacer en piochant ailleurs dans la
// liste des liens (début, milieu, fin), pour ne pas retomber sur les mêmes.
export const RENEW_UNITS = { hours: 3600_000, days: DAY_MS, weeks: 7 * DAY_MS };
export const RENEW_FROM = ['rotate', 'start', 'middle', 'end', 'random'];
function normalizeRenew(raw, kind) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: r.enabled === true && (kind === 'links' || kind === 'rss'),
    every: clampInt(r.every, 1, 365, 1),
    unit: RENEW_UNITS[r.unit] ? r.unit : 'days',
    from: RENEW_FROM.includes(r.from) ? r.from : 'rotate',
    // Éléments examinés par lien (50 par page ; au-delà, Orbit ≥ 1.30.0).
    depth: [50, 100, 200, 300].includes(Number(r.depth)) ? Number(r.depth) : 50,
  };
}
export const renewMs = (renew) => (renew?.every || 1) * (RENEW_UNITS[renew?.unit] || DAY_MS);

// La tranche de la liste utilisée à ce tour : un tiers (début, milieu ou fin).
// `step` : numéro du renouvellement ; « rotate » enchaîne début → milieu → fin.
export function renewWindow(items, renew, step = 0, rand = Math.random) {
  const list = items || [];
  if (!renew?.enabled || list.length < 6) return list;
  const part = Math.ceil(list.length / 3);
  const slot = renew.from === 'rotate' ? Math.abs(step) % 3 : renew.from === 'start' ? 0 : renew.from === 'middle' ? 1 : renew.from === 'end' ? 2 : Math.floor(rand() * 3);
  return list.slice(slot * part, slot * part + part);
}

export function normalizeSource(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const kind = SOURCE_KINDS.includes(src.kind) ? src.kind : 'links';
  const urls = [...new Set((Array.isArray(src.urls) ? src.urls : []).map(safeUrl).filter(Boolean))].slice(0, kind === 'links' ? MAX_URLS : 1);
  const f = src.filters && typeof src.filters === 'object' ? src.filters : {};
  const w = src.watch && typeof src.watch === 'object' ? src.watch : {};
  return {
    kind,
    urls,
    video: kind === 'links' && src.video === true,
    formatRules: kind === 'links' ? formatRules(src.formatRules) : [],
    folderId: kind === 'folder' && /^d[0-9a-f]{10}$/.test(String(src.folderId || '')) ? src.folderId : '',
    folderName: kind === 'folder' ? text(src.folderName, 120) : '',
    voice: kind === 'voice' ? normalizeVoiceSpec(src.voice) : null,
    mode: PICK_MODES.includes(src.mode) ? src.mode : 'new',
    dateOffset: clampInt(src.dateOffset, -30, 30, 0),
    dateFrom: DATE_SOURCES.includes(src.dateFrom) ? src.dateFrom : 'title-first',
    count: clampInt(src.count, 1, 6, 1),
    advance: ADVANCES.includes(src.advance) ? src.advance : 'each',
    advanceEvery: clampInt(src.advanceEvery, 2, 50, 3),
    loop: src.loop !== false,
    fixedKey: text(src.fixedKey, 600),
    missing: MISSING.includes(src.missing) ? src.missing : 'skip',
    fallbackUrl: safeUrl(src.fallbackUrl) || '',
    // « Une autre émission à la place » : l'émission de remplacement.
    fallbackShowId: /^[\w-]{1,40}$/.test(String(src.fallbackShowId || '')) ? src.fallbackShowId : '',
    renew: normalizeRenew(src.renew, kind),
    filters: {
      include: text(f.include, 300),
      exclude: text(f.exclude, 300),
      searchIn: f.searchIn === 'all' ? 'all' : 'title',
      maxAgeDays: clampInt(f.maxAgeDays, 0, 3650, 0),
      minMinutes: clampInt(f.minMinutes, 0, 600, 0),
      maxMinutes: clampInt(f.maxMinutes, 0, 1440, 0),
      scan: clampInt(f.scan, 3, 50, 15),
    },
    watch: {
      enabled: w.enabled === true && (kind === 'links' || kind === 'rss'),
      everyMinutes: clampInt(w.everyMinutes, 0, 7 * 24 * 60, 0), // 0 = réglage général
      days: normalizeDays(w.days, []),
      from: toHm(w.from) || '',
      until: toHm(w.until) || '',
      onePerDay: w.onePerDay === true,
      max: clampInt(w.max, 1, 10, 3),
    },
  };
}

export function normalizeShow(raw, idFactory = () => `s${Date.now().toString(36)}`) {
  let s = raw && typeof raw === 'object' ? raw : {};
  if (s.source && !s.source.kind && (s.source.type || s.source.url)) s = fromV1(s);
  const name = text(s.name, 80);
  if (!name) return null;
  const source = normalizeSource(s.source);
  if (source.kind === 'folder' ? !source.folderId : source.kind === 'voice' ? !source.voice : !source.urls.length) return null;
  const sc = s.schedule && typeof s.schedule === 'object' ? s.schedule : {};
  const dayTimes = {};
  if (sc.dayTimes && typeof sc.dayTimes === 'object') {
    for (const [k, v] of Object.entries(sc.dayTimes)) {
      const d = Number(k);
      if (Number.isInteger(d) && d >= 0 && d <= 6) {
        const t = normalizeTimes(v);
        if (t.length) dayTimes[d] = t;
      }
    }
  }
  const schedule = {
    days: normalizeDays(sc.days, []),
    dates: [...new Set((Array.isArray(sc.dates) ? sc.dates : []).filter(isYmd))].sort().slice(0, 60),
    times: normalizeTimes(sc.times),
    dayTimes,
    from: isYmd(sc.from) ? sc.from : '',
    until: isYmd(sc.until) ? sc.until : '',
    // Exceptions posées depuis le calendrier : un passage retiré (skip), ou
    // un passage unique ajouté ailleurs (once). « AAAA-MM-JJTHH:MM ».
    skip: stamps(sc.skip, 200),
    once: stamps(sc.once, 60),
  };
  const hasDayTimes = Object.keys(dayTimes).length > 0;
  // Une voix fabriquée est un jingle (ou « autre » : message, annonce…).
  let category = CATEGORIES.includes(s.category) ? s.category : 'show';
  if (source.kind === 'voice' && category !== 'other') category = 'jingle';
  // Une émission a toujours un horaire ; une musique ou un jingle seulement si
  // on le veut (sinon : une réserve, jouée entre deux émissions).
  const scheduled = category === 'show' || s.scheduled === true;
  if (!hasDayTimes && !schedule.times.length) schedule.times = ['08:00'];
  if (scheduled && !hasDayTimes && !schedule.days.length && !schedule.dates.length && !schedule.once.length) return null;
  const start = STARTS.includes(s.start) ? s.start : 'ask';
  return {
    id: /^[\w-]{1,40}$/.test(String(s.id || '')) ? s.id : idFactory(),
    name,
    category,
    scheduled,
    color: /^#[0-9a-f]{6}$/i.test(String(s.color || '')) ? s.color : '#0ea5e9',
    enabled: s.enabled !== false,
    video: s.video === true,
    // Part de cette source de musique face aux autres (0 = au prorata de ses morceaux).
    weight: clampInt(s.weight, 0, 10, 0),
    source,
    schedule,
    start,
    duration: clampInt(s.duration, 1, 600, source.kind === 'stream' ? 60 : 30),
    record: source.kind === 'stream' && s.record === true && !liveSite(source.urls[0]),
  };
}

// ── Horaire ──────────────────────────────────────────────────────────────────
function atOn(day, hm) {
  const [h, m] = hm.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0).getTime();
}

export const occurrenceKey = (showId, at) => {
  const d = new Date(at);
  return `${showId}@${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// Heures de passage d'une émission un jour donné.
export function timesOn(show, day) {
  if (show.scheduled === false) return [];
  const sc = show.schedule;
  const key = ymd(day);
  const out = new Set(regularTimesOn(show, day));
  for (const st of sc.skip || []) if (st.startsWith(key)) out.delete(st.slice(11));
  for (const st of sc.once || []) if (st.startsWith(key)) out.add(st.slice(11));
  return [...out].sort();
}

// Les heures que donne la règle seule, sans les exceptions du calendrier.
function regularTimesOn(show, day) {
  const sc = show.schedule;
  const key = ymd(day);
  if (sc.from && key < sc.from) return [];
  if (sc.until && key > sc.until) return [];
  const dow = day.getDay();
  const out = new Set();
  if (Object.keys(sc.dayTimes || {}).length) for (const t of sc.dayTimes[dow] || []) out.add(t);
  else if (sc.days.includes(dow)) for (const t of sc.times) out.add(t);
  if (sc.dates.includes(key)) for (const t of sc.times.length ? sc.times : ['08:00']) out.add(t);
  return [...out];
}

// Passages d'une émission entre `from` et `to` (ms), dans l'ordre.
export function occurrencesOf(show, from, to) {
  if (!show?.enabled) return [];
  const out = [];
  const start = new Date(from);
  const days = Math.ceil((to - from) / DAY_MS) + 1;
  for (let i = 0; i <= days; i += 1) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    for (const t of timesOn(show, day)) {
      const at = atOn(day, t);
      if (at >= from && at < to) out.push({ showId: show.id, at, key: occurrenceKey(show.id, at), duration: show.duration });
    }
  }
  return out;
}

export function upcoming(shows, from, to) {
  return (shows || []).flatMap((show) => occurrencesOf(show, from, to)).sort((a, b) => a.at - b.at);
}

// ── Calendrier : déplacer, retirer un passage ────────────────────────────────
// Un passage vient soit de la RÈGLE (jours et heures), soit d'une exception
// « une seule fois ». Le déplacer peut viser ce seul passage, chaque jour de
// la semaine identique (tous les mardis à 8:00), ou toutes les occurrences de
// cette heure. Ces fonctions rendent une COPIE de l'émission, jamais modifiée
// sur place : l'interface peut annuler en reprenant l'ancienne.
export const stampOf = (at) => {
  const d = new Date(at);
  return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const hmOf = (at) => stampOf(at).slice(11);
const cloneShow = (show) => JSON.parse(JSON.stringify(show));

// D'où vient ce passage, et donc ce qu'on peut déplacer avec lui.
export function moveScopes(show, at, toAt = at) {
  const sc = show.schedule;
  const stamp = stampOf(at);
  if ((sc.once || []).includes(stamp)) return ['one'];
  const day = new Date(at);
  const regular = regularTimesOn(show, day).includes(hmOf(at));
  if (!regular) return ['one'];
  const weekly = Object.keys(sc.dayTimes || {}).length ? (sc.dayTimes[day.getDay()] || []).includes(hmOf(at)) : sc.days.includes(day.getDay());
  if (!weekly) return ['one'];
  const scopes = ['one', 'weekday'];
  // « Toutes les heures pareilles » : seulement si le jour ne change pas et
  // que cette heure revient vraiment d'autres jours.
  const sameDay = ymd(new Date(toAt)) === ymd(day);
  const others = Object.keys(sc.dayTimes || {}).length
    ? Object.values(sc.dayTimes).filter((t) => t.includes(hmOf(at))).length > 1
    : sc.days.length > 1 && sc.times.includes(hmOf(at));
  if (sameDay && others) scopes.push('all');
  return scopes;
}

// Les jours et heures en table « heures selon le jour », pour toucher un seul jour.
function perDayTable(sc) {
  if (Object.keys(sc.dayTimes || {}).length) return Object.fromEntries(Object.entries(sc.dayTimes).map(([d, t]) => [d, [...t]]));
  return Object.fromEntries(sc.days.map((d) => [d, [...sc.times]]));
}

export function moveOccurrence(show, fromAt, toAt, scope = 'one') {
  const next = cloneShow(show);
  const sc = next.schedule;
  sc.skip = [...(sc.skip || [])];
  sc.once = [...(sc.once || [])];
  const from = stampOf(fromAt);
  const to = stampOf(toAt);
  if (from === to) return next;
  if (scope === 'one') {
    if (sc.once.includes(from)) sc.once = sc.once.filter((x) => x !== from);
    else sc.skip.push(from);
    // Revenir à un passage de la règle qu'on avait retiré : on lève le retrait.
    if (sc.skip.includes(to)) sc.skip = sc.skip.filter((x) => x !== to);
    else if (!regularTimesOn(next, new Date(toAt)).includes(hmOf(toAt))) sc.once.push(to);
  } else if (scope === 'weekday') {
    const table = perDayTable(sc);
    const fromDow = new Date(fromAt).getDay();
    const toDow = new Date(toAt).getDay();
    table[fromDow] = (table[fromDow] || []).filter((t) => t !== hmOf(fromAt));
    table[toDow] = [...new Set([...(table[toDow] || []), hmOf(toAt)])].sort();
    sc.dayTimes = Object.fromEntries(Object.entries(table).filter(([, t]) => t.length));
    sc.days = Object.keys(sc.dayTimes).map(Number).sort();
    if (sc.dates.length && !sc.times.length) sc.times = [hmOf(toAt)];
  } else if (scope === 'all') {
    const swap = (list) => [...new Set(list.map((t) => (t === hmOf(fromAt) ? hmOf(toAt) : t)))].sort();
    sc.times = swap(sc.times);
    for (const d of Object.keys(sc.dayTimes || {})) sc.dayTimes[d] = swap(sc.dayTimes[d]);
  }
  // Une exception qui retombe sur la règle ne sert plus à rien.
  sc.once = sc.once.filter((st) => !regularTimesOn(next, new Date(`${st.slice(0, 10)}T12:00`)).includes(st.slice(11)));
  return normalizeShow(next) || show;
}

// Ne pas passer ce jour-là (le reste de l'horaire ne change pas). `null` :
// c'était son dernier passage — à l'interface de proposer la suppression.
export function skipOccurrence(show, at) {
  const next = cloneShow(show);
  const sc = next.schedule;
  const st = stampOf(at);
  if ((sc.once || []).includes(st)) sc.once = sc.once.filter((x) => x !== st);
  else sc.skip = [...new Set([...(sc.skip || []), st])];
  return normalizeShow(next);
}

// Ajuste la durée (pas de 5 min, entre 5 min et 10 h).
export const snapDuration = (minutes) => Math.min(600, Math.max(5, Math.round(minutes / 5) * 5));

// Passages qui se chevauchent un même jour : chacun reçoit une colonne,
// et le nombre de colonnes de son groupe (calendrier).
export function layoutLanes(items) {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  let group = [];
  let groupEnd = 0;
  const flush = () => {
    const lanes = [];
    for (const it of group) {
      let lane = lanes.findIndex((end) => end <= it.start);
      if (lane < 0) lane = lanes.push(0) - 1;
      lanes[lane] = it.end;
      out.push({ ...it, lane });
    }
    for (const it of out.slice(-group.length)) it.lanes = lanes.length;
    group = [];
  };
  for (const it of sorted) {
    if (group.length && it.start >= groupEnd) flush();
    groupEnd = group.length ? Math.max(groupEnd, it.end) : it.end;
    group.push(it);
  }
  if (group.length) flush();
  return out;
}

// Résumé lisible d'un horaire : « Lun–Ven à 7:00 », « Sam 9:00, Dim 10:30 ».
const DAY_SHORT = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
export function scheduleSummary(show) {
  if (show.scheduled === false) return show.category === 'jingle' ? 'Avant les émissions (sans horaire)' : 'Entre deux émissions (sans horaire)';
  const sc = show.schedule;
  const hm = (t) => t.replace(/^0/, '');
  const dayTimes = Object.entries(sc.dayTimes || {});
  let s;
  if (dayTimes.length) {
    s = dayTimes.sort(([a], [b]) => ((+a + 6) % 7) - ((+b + 6) % 7)).map(([d, t]) => `${DAY_SHORT[d]} ${t.map(hm).join(', ')}`).join(' · ');
  } else {
    const days = sc.days;
    const at = sc.times.map(hm).join(', ');
    let label = '';
    if (days.length === 7) label = 'Tous les jours';
    else if (days.join() === '1,2,3,4,5') label = 'Lun–Ven';
    else if (days.join() === '0,6') label = 'Week-end';
    else if (days.length) label = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAY_SHORT[d]).join(' ');
    s = label ? `${label} à ${at}` : '';
    if (sc.dates.length) s = `${s ? `${s} · ` : ''}${sc.dates.length === 1 ? `le ${frDate(sc.dates[0])}` : `${sc.dates.length} dates`} à ${at}`;
  }
  if (sc.until) s += ` · jusqu’au ${frDate(sc.until)}`;
  const extra = (sc.once || []).length;
  const off = (sc.skip || []).length;
  if (extra) s = `${s ? `${s} · ` : ''}${extra === 1 ? `le ${frDate(sc.once[0].slice(0, 10))} à ${hm(sc.once[0].slice(11))}` : `${extra} passages ponctuels`}`;
  if (off) s += ` · ${off} passage${off > 1 ? 's' : ''} retiré${off > 1 ? 's' : ''}`;
  return s;
}
const frDate = (v) => {
  const [y, m, d] = v.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
};

// Ma matinale : une émission « virtuelle », programmée comme les autres.
export const MATINALE_ID = 'matinale';
export function matinaleShow(settings) {
  const m = settings?.matinale;
  if (!m?.enabled || !m.days.length) return null;
  return {
    id: MATINALE_ID,
    name: 'Ma matinale',
    category: 'show',
    scheduled: true,
    color: '#f59e0b',
    enabled: true,
    source: { kind: 'matinale', urls: [] },
    schedule: { days: m.days, dates: [], times: [m.at], dayTimes: {}, from: '', until: '' },
    start: m.autoplay ? 'auto' : 'ask',
    duration: 20,
    record: false,
  };
}

// Deux passages assez proches pour être enchaînés : la fin estimée du premier
// et le début du second sont séparés de 0 à `gapMinutes`.
export function chainablePairs(occurrences, gapMinutes, durations = {}) {
  const pairs = [];
  for (let i = 0; i < occurrences.length - 1; i += 1) {
    const a = occurrences[i];
    const b = occurrences[i + 1];
    const end = a.at + (durations[a.key] ?? a.duration) * 60000;
    const gap = b.at - end;
    if (gap >= 0 && gap <= gapMinutes * 60000 && a.showId !== b.showId) {
      pairs.push({ from: a, to: b, gapMs: gap, chainKey: `${a.showId}>${b.showId}` });
    }
  }
  return pairs;
}

// ── Podcasts (RSS / Atom) ────────────────────────────────────────────────────
const decode = (s) =>
  String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&')
    .trim();

const tag = (block, name) => {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decode(m[1]) : '';
};
const attr = (block, name, attribute) => {
  const m = block.match(new RegExp(`<${name}\\s[^>]*${attribute}\\s*=\\s*["']([^"']+)["']`, 'i'));
  return m ? decode(m[1]) : '';
};

export function parseDuration(value) {
  const v = String(value || '').trim();
  if (!v) return 0;
  if (/^\d+$/.test(v)) return Number(v);
  const parts = v.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

// Image d'un bloc RSS : itunes:image, media:thumbnail, <image><url>.
const imageOf = (block) =>
  safeUrl(attr(block, 'itunes:image', 'href') || attr(block, 'media:thumbnail', 'url') || (block.match(/<image[^>]*>\s*<url>([^<]+)<\/url>/i) || [])[1] || '') || '';

export function parseFeed(xml) {
  const src = String(xml || '').slice(0, 5 * 1024 * 1024);
  const head = src.split(/<item[\s>]|<entry[\s>]/i)[0];
  const title = tag(head, 'title');
  const feedImage = imageOf(head);
  const blocks = src.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  const items = [];
  for (const block of blocks.slice(0, 300)) {
    const enclosure = attr(block, 'enclosure', 'url') || attr(block, 'media:content', 'url')
      || (block.match(/<link[^>]*rel=["']enclosure["'][^>]*href=["']([^"']+)["']/i) || [])[1] || '';
    const audio = safeUrl(enclosure);
    if (!audio) continue;
    const published = Date.parse(tag(block, 'pubDate') || tag(block, 'published') || tag(block, 'updated') || tag(block, 'dc:date'));
    items.push({
      title: tag(block, 'title').slice(0, 200) || 'Épisode',
      url: audio,
      key: (tag(block, 'guid') || tag(block, 'id') || audio).slice(0, 500),
      published: Number.isFinite(published) ? published : 0,
      duration: parseDuration(tag(block, 'itunes:duration')),
      description: tag(block, 'description').slice(0, 400) || tag(block, 'itunes:summary').slice(0, 400),
      episode: Number(tag(block, 'itunes:episode')) || 0,
      image: imageOf(block) || feedImage,
      via: 'direct',
    });
  }
  items.sort((a, b) => b.published - a.published);
  return { title: title.slice(0, 120), image: feedImage, items };
}

// ── Dates et numéros dans les titres ─────────────────────────────────────────
// Date écrite dans un titre ou un nom de fichier, comme dans Ondaria :
// 2026-12-01, 01/12/2026, 01.12.26, 01122026, 20261201, « 1er décembre 2026 »,
// « December 1, 2026 ».
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MONTHS_EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
// Malgache (titres des émissions de Madagascar : « 05 Desambra 2026 »).
const MONTHS_MG = ['janoary', 'febroary', 'martsa', 'aprily', 'mey', 'jona', 'jolay', 'aogositra', 'septambra', 'oktobra', 'novambra', 'desambra'];
const monthIndex = (name) => {
  const n = String(name || '').toLowerCase().replace(/\.$/, '');
  if (n.length < 3) return -1;
  const fr = MONTHS.findIndex((m) => m.startsWith(n) || m.normalize('NFD').replace(/[\u0300-\u036f]/g, '').startsWith(n));
  if (fr >= 0) return fr;
  const en = MONTHS_EN.findIndex((m) => m.startsWith(n));
  if (en >= 0) return en;
  return MONTHS_MG.findIndex((m) => m.startsWith(n));
};
export function dateInText(value, refYear = new Date().getFullYear()) {
  const s = String(value || '').toLowerCase();
  const ok = (y, m, d) => (y > 1990 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : null);
  let m = s.match(/(\d{4})[-_./](\d{1,2})[-_./](\d{1,2})/);
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = s.match(/(\d{1,2})[-_./](\d{1,2})[-_./](\d{4})/);
  if (m) return ok(+m[3], +m[2], +m[1]);
  m = s.match(/(?:^|\D)(\d{1,2})[-_./](\d{1,2})[-_./](\d{2})(?:\D|$)/);
  if (m) return ok(2000 + +m[3], +m[2], +m[1]);
  m = s.match(/(\d{1,2})(?:er)?\s+([a-zéûè.]+)\s+(\d{4})/);
  if (m && monthIndex(m[2]) >= 0) return ok(+m[3], monthIndex(m[2]) + 1, +m[1]);
  m = s.match(/([a-z.]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/);
  if (m && monthIndex(m[1]) >= 0) return ok(+m[3], monthIndex(m[1]) + 1, +m[2]);
  m = s.match(/(?:^|\D)(\d{8})(?:\D|$)/);
  if (m) {
    const v = m[1];
    return ok(+v.slice(0, 4), +v.slice(4, 6), +v.slice(6, 8)) || ok(+v.slice(4, 8), +v.slice(2, 4), +v.slice(0, 2));
  }
  // Sans année : l'année en cours. « 1er décembre », « 5 déc. », « 05/12 ».
  m = s.match(/(?:^|[\s(«"'-])(\d{1,2})(?:er)?\s+([a-zéûè]{3,})\.?(?=[\s,.;:!?)»"'-]|$)/);
  if (m && monthIndex(m[2]) >= 0) return ok(refYear, monthIndex(m[2]) + 1, +m[1]);
  m = s.match(/(?:^|[^\d/.:-])(\d{1,2})\/(\d{1,2})(?![\d/.:])/);
  if (m && +m[2] <= 12) return ok(refYear, +m[2], +m[1]);
  return null;
}

// Numéro d'épisode : « épisode 12 », « ep. 12 », « #12 », « E12 », « S02E05 »,
// « partie 3 », « 012 - titre ». 0 si aucun.
export function numberInText(value) {
  const s = String(value || '').toLowerCase();
  let m = s.match(/s(\d{1,2})\s*e(\d{1,3})/);
  if (m) return +m[1] * 1000 + +m[2];
  m = s.match(/(?:fizarana(?:\s+faha-?)?|faha-|épisode|episode|ép\.?|ep\.?|partie|part|chapitre|chapter|n°|no\.?|#|\be)\s*(\d{1,4})/);
  if (m) return +m[1];
  m = s.match(/^\s*(\d{1,4})(?:\s*[-_.)]|\s)/);
  if (m && !dateInText(s)) return +m[1];
  return 0;
}

// ── Filtres ──────────────────────────────────────────────────────────────────
const words = (v) => String(v || '').toLowerCase().split(',').map((w) => w.trim()).filter(Boolean);
// Minuscules, sans accents, et toutes les apostrophes (’ ‘ ʼ ` ´) égales à ' :
// « Mofon’aina » tapé sur un téléphone trouve « Mofon'aina ».
const fold = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'");

export function applyFilters(items, filters = {}, now = Date.now()) {
  const include = words(filters.include).map(fold);
  const exclude = words(filters.exclude).map(fold);
  const maxAge = Number(filters.maxAgeDays) || 0;
  const minSec = (Number(filters.minMinutes) || 0) * 60;
  const maxSec = (Number(filters.maxMinutes) || 0) * 60;
  return (items || []).filter((i) => {
    const hay = fold(filters.searchIn === 'all' ? `${i.title} ${i.description || ''}` : i.title);
    if (include.length && !include.some((w) => hay.includes(w))) return false;
    if (exclude.some((w) => hay.includes(w))) return false;
    // L'âge : 1 = publié aujourd'hui (depuis minuit).
    if (maxAge && i.published) {
      const today = new Date(now);
      const limit = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (maxAge - 1)).getTime();
      if (i.published < limit) return false;
    }
    if (i.duration && minSec && i.duration < minSec) return false;
    if (i.duration && maxSec && i.duration > maxSec) return false;
    return true;
  });
}

// ── Le choix ─────────────────────────────────────────────────────────────────
// Mémoire d'une émission (ce qui a déjà été pris) :
//   { played: [clés], cursor: n, last: { keys, day, count } }
export const emptyMemory = () => ({ played: [], cursor: 0, last: null });

function normalizeMemory(m) {
  return {
    played: Array.isArray(m?.played) ? m.played.slice(0, 500) : [],
    cursor: Number.isInteger(m?.cursor) && m.cursor >= 0 ? m.cursor : 0,
    last: m?.last && Array.isArray(m.last.keys) ? m.last : null,
  };
}

const byNewest = (a, b) => (b.published || 0) - (a.published || 0);
const byOldest = (a, b) => (a.published || 0) - (b.published || 0) || a.order - b.order;

// Ordre « d'épisode » : numéro si les titres en portent, sinon date, sinon
// ordre d'origine inversé (une playlist liste souvent du plus ancien au plus
// récent ; une chaîne, l'inverse — d'où la date d'abord).
function sequenceOrder(items) {
  const numbered = items.filter((i) => (i.episode || numberInText(i.title)) > 0);
  if (numbered.length >= Math.max(2, items.length / 2)) {
    return [...items].sort((a, b) => (a.episode || numberInText(a.title) || 1e9) - (b.episode || numberInText(b.title) || 1e9));
  }
  if (items.some((i) => i.published)) return [...items].sort(byOldest);
  return [...items];
}

export function addDays(dayYmd, n) {
  const [y, m, d] = dayYmd.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + n));
}

// Dates d'un épisode : celle écrite dans son titre, celle de sa publication.
export const itemDates = (i) => ({
  title: dateInText(i.title),
  published: i.published ? ymd(new Date(i.published)) : null,
});

// Correspondance avec la date cherchée, selon la priorité choisie : 2 = par la
// source prioritaire, 1 = par l'autre (repli), 0 = non. Un titre qui porte une
// AUTRE date n'écarte pas un épisode publié le jour même (date mal lue, titre
// qui annonce la date suivante…) : il passe simplement après.
export function dateScore(item, target, from = 'title-first') {
  const { title, published } = itemDates(item);
  const t = title === target;
  const p = published === target;
  if (from === 'title') return t ? 2 : 0;
  if (from === 'published') return p ? 2 : 0;
  if (from === 'published-first') return p ? 2 : t ? 1 : 0;
  return t ? 2 : p ? 1 : 0;
}

// Choisit le(s) élément(s) d'un passage. `items` : candidats déjà filtrés,
// chacun { key, title, url?, published, … }. `day` : AAAA-MM-JJ du passage.
// `rand` : générateur [0, 1) (tests). `final` : dernier essai — la solution de
// repli s'applique (avant, on réessaiera plus tard : l'épisode du jour peut
// être publié en retard).
// → { picks: [item], memory, reason: 'ok'|'kept'|'fallback'|'none'|'empty' }
export function pickItems(items, source, memoryIn, day, { rand = Math.random, final = true } = {}) {
  const memory = normalizeMemory(memoryIn);
  const list = (items || []).map((i, order) => ({ ...i, order }));
  const count = Math.max(1, source.count || 1);
  const keyed = new Map(list.map((i) => [i.key, i]));

  // Rythme : le même toute la journée, ou N passages de suite.
  const last = memory.last;
  if (last && source.mode !== 'date') {
    const keep = (source.advance === 'daily' && last.day === day) || (source.advance === 'every' && (last.count || 1) < source.advanceEvery);
    const again = last.keys.map((k) => keyed.get(k)).filter(Boolean);
    if (keep && again.length) {
      return { picks: again, memory: { ...memory, last: { ...last, day, count: (last.count || 1) + 1 } }, reason: 'kept' };
    }
  }

  if (!list.length) return fallback('empty');

  const played = new Set(memory.played);
  let picks = [];
  let cursor = memory.cursor;
  switch (source.mode) {
    case 'date': {
      const target = addDays(day, source.dateOffset || 0);
      const from = source.dateFrom || 'title-first';
      picks = list
        .map((i) => ({ i, score: dateScore(i, target, from) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || byNewest(a.i, b.i))
        .map((x) => x.i);
      break;
    }
    case 'sequence':
    case 'alpha': {
      const ordered = source.mode === 'alpha' ? [...list].sort((a, b) => a.title.localeCompare(b.title, 'fr', { numeric: true })) : sequenceOrder(list);
      for (let n = 0; n < count; n += 1) {
        if (cursor >= ordered.length) {
          if (!source.loop) break;
          cursor = 0;
        }
        if (ordered[cursor]) picks.push(ordered[cursor]);
        cursor += 1;
      }
      break;
    }
    case 'random': {
      let pool = list.filter((i) => !played.has(i.key));
      // Tout est passé : on recommence (sans reprendre aussitôt le dernier).
      if (!pool.length && source.loop !== false) {
        for (const i of list) played.delete(i.key);
        pool = list.filter((i) => !(last?.keys || []).includes(i.key));
        if (!pool.length) pool = list;
      }
      pool = [...pool];
      while (picks.length < count && pool.length) picks.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
      break;
    }
    case 'oldest':
      picks = [...list].sort(byOldest);
      break;
    case 'newest':
      picks = [...list].sort(byNewest);
      if (!list.some((i) => i.published)) picks = [...list];
      break;
    case 'fixed':
      picks = [list.find((i) => i.key === source.fixedKey) || list[0]];
      break;
    case 'new':
    default: {
      const ordered = list.some((i) => i.published) ? [...list].sort(byNewest) : list;
      picks = ordered.filter((i) => !played.has(i.key));
      break;
    }
  }
  picks = picks.filter(Boolean).slice(0, count);
  if (!picks.length) return fallback('none');

  for (const p of picks) played.add(p.key);
  return {
    picks: picks.map(({ order: _order, ...i }) => i),
    memory: {
      played: [...picks.map((p) => p.key), ...[...played].filter((k) => !picks.some((p) => p.key === k))].slice(0, 500),
      cursor,
      last: { keys: picks.map((p) => p.key), day, count: 1 },
    },
    reason: 'ok',
  };

  function fallback(reason) {
    if (!final) return { picks: [], memory, reason };
    const pool = list.length ? list : [];
    let pick = null;
    if (source.missing === 'newest' && pool.length) pick = [...pool].sort(byNewest)[0];
    else if (source.missing === 'random' && pool.length) pick = pool[Math.floor(rand() * pool.length)];
    else if (source.missing === 'fallback' && source.fallbackUrl) {
      pick = { key: `fallback:${source.fallbackUrl}`, title: 'Remplacement', url: source.fallbackUrl, via: classifyUrl(source.fallbackUrl) === 'media' ? 'media' : 'direct' };
    }
    if (!pick) return { picks: [], memory, reason };
    const { order: _order, ...clean } = pick;
    return { picks: [clean], memory, reason: 'fallback' };
  }
}

// Explication d'une règle, pour l'éditeur et la semaine.
export function pickSummary(source) {
  const off = source.dateOffset || 0;
  const label = {
    new: 'le dernier épisode pas encore écouté',
    newest: 'le plus récent',
    date: off === 0 ? 'l’épisode daté du jour' : off < 0 ? `l’épisode daté de J${off} (rediffusion)` : `l’épisode daté de J+${off}`,
    sequence: 'l’épisode suivant (1, 2, 3…)',
    random: 'un épisode au hasard, sans répétition',
    oldest: 'le plus ancien',
    alpha: 'le suivant par ordre alphabétique',
    fixed: 'toujours le même',
  }[source.mode] || '';
  const n = source.count > 1 ? `${source.count} épisodes : ` : '';
  const rhythm = source.advance === 'daily' ? ' — le même toute la journée' : source.advance === 'every' ? ` — le même ${source.advanceEvery} passages de suite` : '';
  return `${n}${label}${rhythm}`;
}

// Le même épisode sous deux adresses (chaîne, playlist, « short ») : une vidéo
// YouTube se reconnaît à son identifiant.
export const trackId = (item) => youtubeVideoId(item?.url || item?.key) || String(item?.key || '');

// Surveillance : ce qui est apparu dans la liste depuis la dernière fois.
// `seen` : ce qui y était déjà. Un élément inconnu placé APRÈS tous ceux déjà
// vus est un vieil épisode remonté dans la fenêtre, pas une nouveauté.
export function newItems(items, seen) {
  const date = (i) => i.published || i.guessedDate || 0;
  const groups = new Map(); // un lien à la fois : leurs dates ne se comparent pas toujours
  for (const i of items || []) {
    if (!groups.has(i.link)) groups.set(i.link, []);
    groups.get(i.link).push(i);
  }
  const out = [];
  for (const list of groups.values()) {
    const sorted = [...list].sort((a, b) => date(b) - date(a));
    const last = sorted.findLastIndex((i) => seen.has(trackId(i)));
    out.push(...(last < 0 ? sorted : sorted.slice(0, last)).filter((i) => !seen.has(trackId(i))));
  }
  return out.sort((a, b) => date(b) - date(a));
}

// Surveillance : la vérification est-elle due maintenant ?
export function watchDue(watch, lastAt, now, generalMinutes = 180, foundToday = false) {
  if (!watch?.enabled) return false;
  const d = new Date(now);
  if (watch.days?.length && !watch.days.includes(d.getDay())) return false;
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (watch.from && hm < watch.from) return false;
  if (watch.until && hm > watch.until) return false;
  if (watch.onePerDay && foundToday) return false;
  const every = (watch.everyMinutes || generalMinutes) * 60000;
  return !lastAt || now - lastAt >= every;
}

// ── OPML ─────────────────────────────────────────────────────────────────────
export function parseOpml(xml) {
  const out = [];
  const seen = new Set();
  for (const m of String(xml || '').slice(0, 2 * 1024 * 1024).matchAll(/<outline\b[^>]*>/gi)) {
    const tagText = m[0];
    const get = (name) => {
      const a = tagText.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
      return a ? decode(a[2] ?? a[3] ?? '') : '';
    };
    const url = safeUrl(get('xmlUrl'));
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ title: (get('title') || get('text') || url).slice(0, 120), url });
    if (out.length >= 200) break;
  }
  return out;
}

const xmlEscape = (v) => String(v ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);

export function buildOpml(shows) {
  const lines = (shows || [])
    .filter((s) => s?.source?.kind === 'rss' && s.source.urls[0])
    .map((s) => `    <outline type="rss" text="${xmlEscape(s.name)}" title="${xmlEscape(s.name)}" xmlUrl="${xmlEscape(s.source.urls[0])}"/>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>Onda</title></head>\n  <body>\n${lines.join('\n')}\n  </body>\n</opml>\n`;
}

// ── Lecture ──────────────────────────────────────────────────────────────────
// Volume relatif pour ramener un épisode au niveau des autres. On ne fait
// qu'ATTÉNUER (un élément <audio> ne monte pas au-dessus de 1).
export function normalizeGain(meanDb, target = -20) {
  if (!Number.isFinite(meanDb)) return 1;
  return Math.min(1, Math.max(0.25, 10 ** ((target - meanDb) / 20)));
}

// Dans un silence ? → où reprendre (un peu avant la fin du silence).
export function skipTarget(silences, t) {
  for (const [a, b] of silences || []) {
    if (t >= a + 0.3 && t < b - 0.4) return b - 0.25;
    if (a > t) break;
  }
  return null;
}

// ── Conservation ─────────────────────────────────────────────────────────────
// Épisodes à supprimer : écoutés (si « après écoute »), trop vieux, puis les
// plus anciens si le disque dépasse la limite. Jamais un épisode épinglé, en
// cours de lecture ou attendu par un passage à venir. Les fichiers d'un dossier
// de l'utilisateur ne sont jamais supprimés (on n'efface que la fiche).
export function retentionVictims(episodes, settings, now, keepIds = []) {
  const keep = new Set(keepIds);
  const list = (episodes || []).filter((e) => e && e.status === 'ready' && !e.pinned && !keep.has(e.id));
  const victims = new Set();
  const days = { '1d': 1, '3d': 3, '7d': 7, '30d': 30 }[settings.retention];
  for (const e of list) {
    if (settings.retention === 'listened' && e.listenedAt && now - e.listenedAt > 3600000) victims.add(e.id);
    else if (days && now - (e.addedAt || 0) > days * DAY_MS) victims.add(e.id);
    else if (e.listenedAt && now - e.listenedAt > 7 * DAY_MS) victims.add(e.id);
    // Pas écouté, pas attendu, rapatrié par la surveillance il y a longtemps.
    else if (!days && !e.listenedAt && now - (e.addedAt || 0) > 14 * DAY_MS) victims.add(e.id);
  }
  let total = (episodes || []).filter((e) => !victims.has(e.id)).reduce((s, e) => s + (e.size || 0), 0);
  const limit = settings.maxDiskMb * 1024 * 1024;
  const oldest = list
    .filter((e) => !victims.has(e.id))
    .sort((a, b) => (b.listenedAt ? 1 : 0) - (a.listenedAt ? 1 : 0) || (a.addedAt || 0) - (b.addedAt || 0));
  for (const e of oldest) {
    if (total <= limit) break;
    victims.add(e.id);
    total -= e.size || 0;
  }
  return [...victims];
}

// ── Ma matinale ──────────────────────────────────────────────────────────────
const WEATHER = [
  [0, 'un ciel dégagé'], [1, 'un ciel plutôt dégagé'], [2, 'quelques nuages'], [3, 'un ciel couvert'],
  [45, 'du brouillard'], [48, 'du brouillard givrant'], [51, 'de la bruine'], [53, 'de la bruine'], [55, 'une bruine soutenue'],
  [61, 'un peu de pluie'], [63, 'de la pluie'], [65, 'de fortes pluies'], [66, 'une pluie verglaçante'], [67, 'une pluie verglaçante'],
  [71, 'un peu de neige'], [73, 'de la neige'], [75, 'de fortes chutes de neige'], [77, 'des grains de neige'],
  [80, 'quelques averses'], [81, 'des averses'], [82, 'de violentes averses'], [85, 'des averses de neige'], [86, 'des averses de neige'],
  [95, 'des orages'], [96, 'des orages avec grêle'], [99, 'des orages avec grêle'],
];
export function weatherSentence(json, city) {
  const d = json?.daily;
  if (!d || !Array.isArray(d.weather_code)) return '';
  const code = Number(d.weather_code[0]);
  const label = (WEATHER.find(([c]) => c === code) || [0, 'un temps variable'])[1];
  const min = Math.round(Number(d.temperature_2m_min?.[0]));
  const max = Math.round(Number(d.temperature_2m_max?.[0]));
  const rain = Number(d.precipitation_probability_max?.[0]);
  let s = `Météo${city ? ` à ${city}` : ''} : ${label}`;
  if (Number.isFinite(min) && Number.isFinite(max)) s += `, de ${min} à ${max} degrés`;
  s += '.';
  if (Number.isFinite(rain) && rain >= 40) s += ` Risque de pluie : ${rain} pour cent, prends un parapluie.`;
  return s;
}

const DAYS_FR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
export function matinaleIntro(now, weather, names = [], userName = '') {
  const d = new Date(now);
  const hour = d.getHours();
  const hello = hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';
  let s = `${hello}${userName ? ` ${userName}` : ''}. Nous sommes ${DAYS_FR[d.getDay()]} ${d.getDate() === 1 ? '1er' : d.getDate()} ${MONTHS[d.getMonth()]}, il est ${hour} heures${d.getMinutes() ? ` ${d.getMinutes()}` : ''}.`;
  if (weather) s += ` ${weather}`;
  if (names.length) s += ` Au programme : ${names.join(', puis ')}.`;
  return s;
}

// ── Antenne ──────────────────────────────────────────────────────────────────
// De la musique en continu, comme une radio, selon des ROTATIONS : une suite
// d'étapes (musique ×3, jingle, l'heure, musique ×2…) rejouée en boucle. Une
// rotation peut avoir une plage (jours, heures) : celle qui convient à l'heure
// passe. Les émissions programmées passent à leur heure ; l'antenne reprend
// ensuite. L'annonce de l'heure se place entre deux morceaux (ou par-dessus la
// musique, qui baisse).
export const STEP_KINDS = ['music', 'jingle', 'other', 'time', 'weather'];
export const STEP_LABEL = { music: 'Musique', jingle: 'Jingle', other: 'Autre', time: 'L’heure', weather: 'La météo' };
export const MAX_ROTATIONS = 12;
export const MAX_STEPS = 30;
export const ANNOUNCE_EVERY = [60, 30, 15];
export const DEFAULT_ANNOUNCE_TEXT = 'Il est {heure}.';

const isWord = (v) => /^[\w-]{1,40}$/.test(String(v || ''));

function normalizeStep(raw) {
  const st = raw && typeof raw === 'object' ? raw : {};
  if (!STEP_KINDS.includes(st.kind)) return null;
  const spoken = st.kind === 'time' || st.kind === 'weather';
  return {
    kind: st.kind,
    count: spoken ? 1 : clampInt(st.count, 1, 10, 1),
    // Une source précise de la catégorie (vide : n'importe laquelle).
    sourceId: !spoken && isWord(st.sourceId) ? st.sourceId : '',
  };
}

export function normalizeRotation(raw, idFactory = () => `r${Date.now().toString(36)}`) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    id: isWord(r.id) ? r.id : idFactory(),
    name: text(r.name, 60) || 'Rotation',
    color: /^#[0-9a-f]{6}$/i.test(String(r.color || '')) ? r.color : '#8b5cf6',
    steps: (Array.isArray(r.steps) ? r.steps : []).map(normalizeStep).filter(Boolean).slice(0, MAX_STEPS),
    days: normalizeDays(r.days, []), // vide = tous les jours
    from: toHm(r.from) || '',
    until: toHm(r.until) || '',
  };
}

export const defaultRotation = (idFactory) => normalizeRotation({
  name: 'Toute la journée',
  steps: [{ kind: 'jingle' }, { kind: 'music', count: 3 }, { kind: 'time' }, { kind: 'music', count: 2 }],
}, idFactory);

// Jingles voix : un texte, un fond musical et des effets composés par Onda.
export const VOICE_BEDS = ['', 'lofi', 'piano', 'ambient'];
export const VOICE_FX = ['', 'whoosh', 'signature', 'carillon', 'ding'];
export const VOICE_TEMPLATES = [
  { name: 'Jingle d’antenne', text: '{station}. La musique qui t’accompagne.', bed: 'lofi', fxStart: 'whoosh', fxEnd: 'signature', pre: 0.6, post: 1.5 },
  { name: 'Identification', text: 'Tu écoutes {station}.', bed: '', fxStart: 'signature', fxEnd: '', pre: 0, post: 0 },
  { name: 'Le journal', text: '{station}, le journal. Nous sommes {jour}.', bed: 'ambient', fxStart: 'carillon', fxEnd: '', pre: 1, post: 1.5 },
  { name: 'Bonjour', text: 'Bonjour {nom} ! Belle journée sur {station}.', bed: 'piano', fxStart: 'ding', fxEnd: '', pre: 1, post: 2 },
  { name: 'Promo d’émission', category: 'other', text: 'Ne manque pas ton émission, chaque samedi à 10 heures, sur {station}.', bed: 'lofi', fxStart: 'whoosh', fxEnd: 'signature', pre: 1.5, post: 2 },
  { name: 'Dédicace', category: 'other', text: 'Joyeux anniversaire à …, de la part de toute l’équipe de {station} !', bed: 'piano', fxStart: 'signature', fxEnd: '', pre: 1.5, post: 3 },
  { name: 'Bonne nuit', text: 'Il est l’heure de se dire bonne nuit. {station} t’accompagne jusqu’au matin.', bed: 'ambient', fxStart: '', fxEnd: 'ding', pre: 2, post: 3 },
];

// Réglages d'une source « Voix » : un texte dit par la voix d'Orbit, posé sur
// un fond musical et des effets composés par Onda, fabriqué en fichier.
export function normalizeVoiceSpec(raw) {
  const v = raw && typeof raw === 'object' ? raw : {};
  const t = text(v.text, 400);
  if (!t) return null;
  const secs = (x, max) => Math.max(0, Math.min(max, Math.round((Number(x) || 0) * 10) / 10));
  return {
    text: t,
    bed: VOICE_BEDS.includes(v.bed) ? v.bed : '',
    fxStart: VOICE_FX.includes(v.fxStart) ? v.fxStart : '',
    fxEnd: VOICE_FX.includes(v.fxEnd) ? v.fxEnd : '',
    pre: secs(v.pre, 8),
    post: secs(v.post, 8),
    bedLevel: clampInt(v.bedLevel, 0, 100, 60), // %
    duck: clampInt(v.duck, 0, 100, 30), // % du fond pendant la voix
    voice: optionalVoice(v.voice), // null : la voix des jingles
  };
}

// Variables qui changent chaque jour : le fichier est refait le jour même.
export const voiceIsDaily = (spec) => /\{(jour|date|demain)\}/.test(spec?.text || '');

// Signature d'un fichier fabriqué : refait quand le texte, le mixage, le nom
// de l'antenne ou le jour (variables du jour) changent.
// `voice` : la voix des jingles (`voiceKey`) ; celle de la source passe
// avant. Changer de voix refait le fichier. Absente pour la voix d'Orbit :
// les signatures d'avant restent valables.
export function voiceSignature(spec, { day = '', station = '', userName = '', voice = '' } = {}) {
  if (!spec) return '';
  const { text: t, bed, fxStart, fxEnd, pre, post, bedLevel, duck } = spec;
  const key = spec.voice ? voiceKey(spec.voice) : voice;
  return `voice:${JSON.stringify([t, bed, fxStart, fxEnd, pre, post, bedLevel, duck, station, userName, voiceIsDaily(spec) ? day : '', ...(key && key !== 'orbit' ? [key] : [])])}`;
}

// Fichier WAV 16 bits à partir de canaux Float32 [-1, 1] (mixage d'Onda).
export function encodeWav(channels, sampleRate) {
  const n = channels[0]?.length || 0;
  const ch = channels.length;
  const buf = new ArrayBuffer(44 + n * ch * 2);
  const v = new DataView(buf);
  const str = (o, x) => [...x].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * ch * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * ch * 2, true);
  v.setUint16(32, ch * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * ch * 2, true);
  let o = 44;
  for (let i = 0; i < n; i += 1) {
    for (let c = 0; c < ch; c += 1) {
      const x = Math.max(-1, Math.min(1, channels[c][i]));
      v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true);
      o += 2;
    }
  }
  return new Uint8Array(buf);
}

export function normalizeAntenna(raw) {
  const a = raw && typeof raw === 'object' ? raw : {};
  const an = a.announce && typeof a.announce === 'object' ? a.announce : {};
  let n = 0;
  const seen = new Set();
  const rotations = (Array.isArray(a.rotations) ? a.rotations : [])
    .map((r) => normalizeRotation(r, () => `r${(n += 1)}`))
    .filter((r) => !seen.has(r.id) && seen.add(r.id))
    .slice(0, MAX_ROTATIONS);
  return {
    // S'allume toute seule dans les plages des rotations.
    auto: a.auto === true,
    // Nom de l'antenne, dit par {station}.
    station: text(a.station, 60) || 'Onda',
    rotations,
    announce: {
      enabled: an.enabled === true,
      every: ANNOUNCE_EVERY.includes(Number(an.every)) ? Number(an.every) : 60,
      // 'between' : entre deux morceaux ; 'over' : à l'heure pile, par-dessus.
      mode: an.mode === 'over' ? 'over' : 'between',
      text: text(an.text, 200) || DEFAULT_ANNOUNCE_TEXT,
      jingle: an.jingle === true,
      from: toHm(an.from) || '',
      until: toHm(an.until) || '',
    },
  };
}

// Une plage { days, from, until } admet-elle ce moment ? Tout vide = toujours ;
// une plage peut passer minuit (22:00 → 02:00).
export function windowAllows(w, date) {
  if (!w) return true;
  const d = new Date(date);
  if (w.days?.length && !w.days.includes(d.getDay())) return false;
  const now = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const { from, until } = w;
  if (from && until) return from <= until ? now >= from && now < until : now >= from || now < until;
  if (from) return now >= from;
  if (until) return now < until;
  return true;
}

const specificity = (r) => (r.from || r.until ? 2 : 0) + (r.days?.length ? 1 : 0);

// La rotation qui passe à ce moment : la plus précise parmi celles qui
// l'admettent (une plage horaire l'emporte sur « toute la journée »).
export function activeRotation(antenna, date) {
  const list = (antenna?.rotations || []).filter((r) => r.steps.length && windowAllows(r, date));
  return list.sort((a, b) => specificity(b) - specificity(a))[0] || null;
}

// Les étapes à plat : « musique ×3 » → trois créneaux.
export function rotationSlots(rotation) {
  const out = [];
  for (const st of rotation?.steps || []) for (let i = 0; i < st.count; i += 1) out.push({ kind: st.kind, sourceId: st.sourceId });
  return out;
}

// Prochaine heure d'annonce passée (ms) : 14:00, 14:30… selon `every`.
export function announceSlot(now, every = 60) {
  const d = new Date(now);
  d.setSeconds(0, 0);
  d.setMinutes(Math.floor(d.getMinutes() / every) * every);
  return d.getTime();
}

// L'annonce est-elle due ? `windowMs` : retard toléré (entre deux morceaux, on
// attend la fin du morceau en cours).
export function announceDue(announce, lastAt, now, windowMs = 10 * 60000) {
  if (!announce?.enabled) return null;
  const at = announceSlot(now, announce.every);
  if (at <= (lastAt || 0) || now - at > windowMs) return null;
  if (!windowAllows({ from: announce.from, until: announce.until }, at)) return null;
  return at;
}

// « 14 heures 30 », « midi », « minuit et quart » — pour la voix.
export function spokenTime(date) {
  const d = new Date(date);
  const h = d.getHours();
  const m = d.getMinutes();
  const base = h === 0 ? 'minuit' : h === 12 ? 'midi' : `${h} heure${h > 1 ? 's' : ''}`;
  if (!m) return base;
  if (h === 0 || h === 12) return m === 15 ? `${base} et quart` : m === 30 ? `${base} et demie` : `${base} ${m}`;
  return `${base} ${m}`;
}

export function announceText(template, date, userName = '', station = 'Onda') {
  const d = new Date(date);
  const out = String(template || DEFAULT_ANNOUNCE_TEXT)
    .replaceAll('{heure}', spokenTime(d))
    .replaceAll('{station}', station || 'Onda')
    .replaceAll('{date}', `${DAYS_FR[d.getDay()]} ${d.getDate() === 1 ? '1er' : d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`)
    .replaceAll('{demain}', DAYS_FR[(d.getDay() + 1) % 7])
    .replaceAll('{nom}', userName || '')
    .replaceAll('{jour}', `${DAYS_FR[d.getDay()]} ${d.getDate() === 1 ? '1er' : d.getDate()} ${MONTHS[d.getMonth()]}`);
  // « {nom}, il est… » sans prénom : la virgule orpheline part.
  return out.replace(/\s+/g, ' ').replace(/^[\s,;:—–-]+/, '').replace(/\s+([,.])/g, '$1').trim();
}

// Résumé d'une rotation : « Musique ×3 · Jingle · L’heure ».
export function rotationSummary(rotation, sourceName = () => '') {
  return (rotation?.steps || []).map((st) => {
    const who = st.sourceId ? sourceName(st.sourceId) : '';
    return `${who || STEP_LABEL[st.kind]}${st.count > 1 ? ` ×${st.count}` : ''}`;
  }).join(' · ');
}

export function windowSummary(w) {
  const days = w.days?.length && w.days.length < 7 ? [...w.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAY_SHORT[d]).join(' ') : '';
  const hours = w.from || w.until ? `${w.from || '00:00'}–${w.until || '24:00'}` : '';
  return [days || (hours ? 'Tous les jours' : ''), hours].filter(Boolean).join(' · ') || 'Toujours';
}

// ── Affichage ────────────────────────────────────────────────────────────────
export const hm = (at) => new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
export function clock(s) {
  const t = Math.max(0, Math.round(s || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
export function untilLabel(at, now) {
  const min = Math.round((at - now) / 60000);
  if (min <= 0) return 'maintenant';
  if (min < 60) return `dans ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `dans ${h} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`;
  const d = Math.round(h / 24);
  return `dans ${d} jour${d > 1 ? 's' : ''}`;
}
export const megabytes = (b) => {
  const mb = (b || 0) / 1048576;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1).replace('.', ',')} Go` : `${Math.round(mb)} Mo`;
};

// Extrait les métadonnées sans monter la page distante dans le document.
export function mediaDescription(html) {
  for (const meta of String(html || '').match(/<meta\s[^>]{1,16000}>/gi) || []) {
    if (!/\s(?:property|name)\s*=\s*["'](?:og:|twitter:)?description["']/i.test(meta)) continue;
    const content = meta.match(/\scontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (content) return decode(content[1] || content[2]).slice(0, 6000);
  }
  return '';
}

// ── YouTube : dates de publication par le flux RSS ───────────────────────────
// yt-dlp liste une chaîne « à plat », sans dates. Le flux RSS public de la
// chaîne (ou de la playlist) les donne pour ses 15 dernières vidéos.
export function youtubeVideoId(url) {
  const m = String(url || '').match(/(?:[?&]v=|\/shorts\/|youtu\.be\/|\/live\/|\/embed\/)([\w-]{11})/);
  return m ? m[1] : null;
}

export function isYoutube(url) {
  try {
    return /(^|\.)(youtube\.com|youtu\.be)$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

// Adresse du flux sans rien télécharger : playlist ou identifiant de chaîne.
export function youtubeFeedUrl(url) {
  try {
    const u = new URL(url);
    const list = u.searchParams.get('list');
    if (list && /^[\w-]{10,}$/.test(list)) return `https://www.youtube.com/feeds/videos.xml?playlist_id=${list}`;
    const m = u.pathname.match(/\/channel\/(UC[\w-]{22})/);
    if (m) return `https://www.youtube.com/feeds/videos.xml?channel_id=${m[1]}`;
  } catch {
    /* adresse illisible */
  }
  return null;
}

// Dans la page d'une chaîne (@nom) : le lien RSS qu'elle annonce.
export function youtubeFeedFromHtml(html) {
  const s = String(html || '');
  const link = s.match(/<link[^>]+type="application\/rss\+xml"[^>]+href="(https:\/\/www\.youtube\.com\/feeds\/videos\.xml\?[^"]+)"/);
  if (link) return link[1].replace(/&amp;/g, '&');
  const id = s.match(/"(?:channelId|externalId)":"(UC[\w-]{22})"/);
  return id ? `https://www.youtube.com/feeds/videos.xml?channel_id=${id[1]}` : null;
}

// Flux RSS (Atom) de YouTube → [{ id, published, title }].
export function parseYoutubeFeed(xml) {
  const out = [];
  for (const block of String(xml || '').match(/<entry[\s>][\s\S]*?<\/entry>/gi) || []) {
    const id = (block.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/) || [])[1];
    const published = Date.parse((block.match(/<published>([^<]+)<\/published>/) || [])[1] || '');
    const description = tag(block, 'media:description').slice(0, 6000);
    if (id && Number.isFinite(published)) out.push({ id, published, title: tag(block, 'title'), ...(description && { description }) });
  }
  return out;
}
