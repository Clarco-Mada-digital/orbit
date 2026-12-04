// ---------------------------------------------------------------------------
// Onda — tes émissions, à l'heure. Logique PURE (sans Electron ni DOM),
// partagée par le processus principal (electron/onda.js) et l'interface.
//
// Une « émission » (show) dit QUOI écouter (un podcast, une chaîne YouTube,
// une radio en direct…) et QUAND (jours + heure, ou une date). Onda récupère
// l'épisode en avance, prévient à l'heure, et le lit au clic — ce n'est pas
// une radio : rien ne tourne en continu, et les épisodes ne sont gardés que le
// temps choisi.
// ---------------------------------------------------------------------------

export const SOURCE_TYPES = ['rss', 'media', 'stream', 'file'];
export const PICK_MODES = ['latest', 'today', 'new'];
export const FILLERS = ['ask', 'generated', 'folder', 'stream', 'none'];
export const RETENTIONS = ['listened', '1d', '3d', '7d', '30d'];
const DAY_MS = 86400000;
const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)(\?|#|$)/i;

const clampInt = (v, min, max, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
// Caractères de contrôle (sauts de ligne compris) remplacés par une espace.
const text = (v, max) =>
  Array.from(String(v ?? ''), (ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch)).join('').trim().slice(0, max);
const isHm = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
// « 7:05 », « 7h05 », « 07:05 » → « 07:05 » ; sinon null.
const toHm = (v) => {
  const m = String(v || '').trim().match(/^(\d{1,2})\s*[:hH]\s*(\d{2})?$/);
  if (!m) return null;
  const out = `${m[1].padStart(2, '0')}:${m[2] || '00'}`;
  return isHm(out) ? out : null;
};
const isYmd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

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

// Devine le type de source d'une adresse. Un podcast se reconnaît souvent à
// son adresse ; sinon le processus principal regarde le Content-Type.
export function classifySource(url) {
  const href = safeUrl(url);
  if (!href) return null;
  const u = new URL(href);
  const p = u.pathname.toLowerCase();
  if (/\.(m3u8?|pls)$/.test(p) || /(^|\.)(icecast|shoutcast|radio)|:8000$|:8080$/.test(u.host) || /\/(live|stream)(\.|\/|$)/.test(p)) {
    return 'stream';
  }
  if (/(\.rss|\.xml|\/feed\/?|\/rss\/?|podcast.*\.xml|\/feeds?\/)/.test(p) || /feeds?\./.test(u.host)) return 'rss';
  if (AUDIO_EXT.test(p)) return 'file';
  return 'media';
}

// ── Réglages ─────────────────────────────────────────────────────────────────
export const DEFAULT_SETTINGS = {
  notify: true,
  gapMinutes: 20,
  filler: 'ask',
  fillerStream: '',
  musicFolder: '',
  chains: {}, // { 'showA>showB': true|false } — réponse mémorisée
  retention: 'listened',
  maxDiskMb: 2000,
  prefetchMinutes: 60,
  speed: 1,
  skipSilence: false,
  normalize: true,
  respectFocus: true,
  autoChain: true,
  missed: true,
  volume: 0.9,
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
};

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
    notify: s.notify !== false,
    gapMinutes: clampInt(s.gapMinutes, 0, 120, d.gapMinutes),
    filler: FILLERS.includes(s.filler) ? s.filler : d.filler,
    fillerStream: safeUrl(s.fillerStream) || '',
    musicFolder: typeof s.musicFolder === 'string' ? s.musicFolder.slice(0, 1000) : '',
    chains,
    retention: RETENTIONS.includes(s.retention) ? s.retention : d.retention,
    maxDiskMb: clampInt(s.maxDiskMb, 100, 100000, d.maxDiskMb),
    prefetchMinutes: clampInt(s.prefetchMinutes, 5, 24 * 60, d.prefetchMinutes),
    speed: [0.8, 1, 1.1, 1.25, 1.5, 1.75, 2].includes(Number(s.speed)) ? Number(s.speed) : 1,
    skipSilence: s.skipSilence === true,
    normalize: s.normalize !== false,
    respectFocus: s.respectFocus !== false,
    autoChain: s.autoChain !== false,
    missed: s.missed !== false,
    volume: Number.isFinite(Number(s.volume)) ? Math.min(1, Math.max(0, Number(s.volume))) : d.volume,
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
  };
}

function normalizeDays(days, fallback) {
  if (!Array.isArray(days)) return fallback;
  return [...new Set(days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
}

// ── Émissions ────────────────────────────────────────────────────────────────
export function normalizeShow(raw, idFactory = () => `s${Date.now().toString(36)}`) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const url = safeUrl(s.source?.url ?? s.url);
  if (!url) return null;
  const type = SOURCE_TYPES.includes(s.source?.type ?? s.type) ? (s.source?.type ?? s.type) : classifySource(url);
  const name = text(s.name, 80);
  if (!name) return null;
  const date = isYmd(s.date) ? s.date : null;
  const days = normalizeDays(s.days, []);
  if (!date && !days.length) return null;
  return {
    id: /^[\w-]{1,40}$/.test(String(s.id || '')) ? s.id : idFactory(),
    name,
    source: { type, url },
    pick: PICK_MODES.includes(s.pick) ? s.pick : 'latest',
    days: date ? [] : days,
    date,
    at: toHm(s.at) || '08:00',
    duration: clampInt(s.duration, 1, 600, type === 'stream' ? 60 : 30),
    enabled: s.enabled !== false,
    autoplay: s.autoplay === true,
    record: type === 'stream' && s.record === true,
    color: /^#[0-9a-f]{6}$/i.test(String(s.color || '')) ? s.color : '#0ea5e9',
  };
}

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function atOn(day, hm) {
  const [h, m] = hm.split(':').map(Number);
  const d = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0);
  return d.getTime();
}

export const occurrenceKey = (showId, at) => {
  const d = new Date(at);
  return `${showId}@${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// Passages d'une émission entre `from` et `to` (ms), dans l'ordre.
export function occurrencesOf(show, from, to) {
  if (!show?.enabled) return [];
  const out = [];
  if (show.date) {
    const [y, mo, d] = show.date.split('-').map(Number);
    const at = atOn(new Date(y, mo - 1, d), show.at);
    if (at >= from && at < to) out.push({ showId: show.id, at, key: occurrenceKey(show.id, at), duration: show.duration });
    return out;
  }
  const start = new Date(from);
  for (let i = 0; i <= Math.ceil((to - from) / DAY_MS) + 1; i += 1) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    if (!show.days.includes(day.getDay())) continue;
    const at = atOn(day, show.at);
    if (at >= from && at < to) out.push({ showId: show.id, at, key: occurrenceKey(show.id, at), duration: show.duration });
  }
  return out;
}

export function upcoming(shows, from, to) {
  return (shows || [])
    .flatMap((show) => occurrencesOf(show, from, to))
    .sort((a, b) => a.at - b.at);
}

// Ma matinale : une émission « virtuelle », programmée comme les autres.
export const MATINALE_ID = 'matinale';
export function matinaleShow(settings) {
  const m = settings?.matinale;
  if (!m?.enabled || !m.days.length) return null;
  return {
    id: MATINALE_ID, name: 'Ma matinale', source: { type: 'matinale', url: '' }, pick: 'latest',
    days: m.days, date: null, at: m.at, duration: 20, enabled: true, autoplay: m.autoplay, record: false, color: '#f59e0b',
  };
}

// Deux passages assez proches pour être enchaînés, comme à la radio : la fin
// estimée du premier et le début du second sont séparés de 0 à `gapMinutes`.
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

export function parseFeed(xml) {
  const src = String(xml || '').slice(0, 5 * 1024 * 1024);
  const title = tag(src.split(/<item[\s>]|<entry[\s>]/i)[0], 'title');
  const blocks = src.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  const items = [];
  for (const block of blocks.slice(0, 200)) {
    const enclosure = attr(block, 'enclosure', 'url') || attr(block, 'media:content', 'url')
      || (block.match(/<link[^>]*rel=["']enclosure["'][^>]*href=["']([^"']+)["']/i) || [])[1] || '';
    const audio = safeUrl(enclosure);
    if (!audio) continue;
    const published = Date.parse(tag(block, 'pubDate') || tag(block, 'published') || tag(block, 'updated') || tag(block, 'dc:date'));
    items.push({
      title: tag(block, 'title').slice(0, 200) || 'Épisode',
      audio,
      guid: (tag(block, 'guid') || tag(block, 'id') || audio).slice(0, 500),
      published: Number.isFinite(published) ? published : 0,
      duration: parseDuration(tag(block, 'itunes:duration')),
    });
  }
  items.sort((a, b) => b.published - a.published);
  return { title: title.slice(0, 120), items };
}

// Date écrite dans un titre ou un nom de fichier, comme dans Ondaria :
// 2026-12-01, 01/12/2026, 01122026, 20261201, « 1er décembre 2026 ».
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MONTHS_EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
export function dateInText(value) {
  const s = String(value || '').toLowerCase();
  const ok = (y, m, d) => (y > 1990 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : null);
  let m = s.match(/(\d{4})[-_./](\d{1,2})[-_./](\d{1,2})/);
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = s.match(/(\d{1,2})[-_./](\d{1,2})[-_./](\d{4})/);
  if (m) return ok(+m[3], +m[2], +m[1]);
  m = s.match(/(\d{1,2})(?:er)?\s+([a-zéû]+)\s+(\d{4})/);
  if (m) {
    const idx = MONTHS.indexOf(m[2]) >= 0 ? MONTHS.indexOf(m[2]) : MONTHS_EN.indexOf(m[2]);
    if (idx >= 0) return ok(+m[3], idx + 1, +m[1]);
  }
  m = s.match(/(?:^|\D)(\d{8})(?:\D|$)/);
  if (m) {
    const v = m[1];
    return ok(+v.slice(0, 4), +v.slice(4, 6), +v.slice(6, 8)) || ok(+v.slice(4, 8), +v.slice(2, 4), +v.slice(0, 2));
  }
  return null;
}

// Quel épisode pour ce passage ?
//   latest : le plus récent ;
//   today  : celui du jour (date dans le titre, sinon date de publication) ;
//   new    : le plus récent jamais récupéré.
export function pickEpisode(items, pick, day, seen = []) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return null;
  if (pick === 'today') {
    const target = typeof day === 'string' ? day : ymd(new Date(day));
    return list.find((i) => dateInText(i.title) === target)
      || list.find((i) => i.published && ymd(new Date(i.published)) === target)
      || null;
  }
  if (pick === 'new') {
    const known = new Set(seen);
    return list.find((i) => !known.has(i.guid)) || null;
  }
  return list[0];
}

// OPML (abonnements exportés par une autre app de podcasts) → [{ title, url }].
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

// Émissions podcast → OPML, pour les reprendre ailleurs.
export function buildOpml(shows) {
  const lines = (shows || [])
    .filter((s) => s?.source?.type === 'rss')
    .map((s) => `    <outline type="rss" text="${xmlEscape(s.name)}" title="${xmlEscape(s.name)}" xmlUrl="${xmlEscape(s.source.url)}"/>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>Onda</title></head>\n  <body>\n${lines.join('\n')}\n  </body>\n</opml>\n`;
}

// Liste .m3u / .pls d'une webradio → première adresse de flux.
export function parsePlaylist(body) {
  for (const line of String(body || '').split(/\r?\n/)) {
    const v = line.replace(/^File\d+=/i, '').trim();
    if (/^https?:\/\//i.test(v)) return safeUrl(v);
  }
  return null;
}

// ── Lecture intelligente ─────────────────────────────────────────────────────
// Sortie de `ffmpeg -af silencedetect,volumedetect -f null -`.
export function parseAnalysis(stderr) {
  const out = { duration: 0, meanDb: null, silences: [] };
  const s = String(stderr || '');
  const dur = s.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (dur) out.duration = +dur[1] * 3600 + +dur[2] * 60 + +dur[3];
  const mean = s.match(/mean_volume:\s*(-?\d+(?:\.\d+)?) dB/);
  if (mean) out.meanDb = Number(mean[1]);
  let start = null;
  for (const line of s.split(/\r?\n/)) {
    const a = line.match(/silence_start:\s*(-?\d+(?:\.\d+)?)/);
    if (a) start = Math.max(0, Number(a[1]));
    const b = line.match(/silence_end:\s*(\d+(?:\.\d+)?)/);
    if (b && start !== null) {
      out.silences.push([start, Number(b[1])]);
      start = null;
    }
  }
  out.silences = out.silences.filter(([a, b]) => b - a >= 1.2).slice(0, 2000);
  return out;
}

// Volume relatif pour ramener un épisode au niveau des autres. On ne fait
// qu'ATTÉNUER (un élément <audio> ne monte pas au-dessus de 1) : les épisodes
// trop forts sont baissés vers -20 dB de moyenne.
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
// cours de lecture ou attendu par un passage à venir.
export function retentionVictims(episodes, settings, now, keepIds = []) {
  const keep = new Set(keepIds);
  const list = (episodes || []).filter((e) => e && e.status === 'ready' && !e.pinned && !keep.has(e.id));
  const victims = new Set();
  const days = { '1d': 1, '3d': 3, '7d': 7, '30d': 30 }[settings.retention];
  for (const e of list) {
    if (settings.retention === 'listened' && e.listenedAt && now - e.listenedAt > 3600000) victims.add(e.id);
    else if (days && now - (e.addedAt || 0) > days * DAY_MS) victims.add(e.id);
    else if (e.listenedAt && now - e.listenedAt > 7 * DAY_MS) victims.add(e.id);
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

// ── Ma matinale : la météo en une phrase ─────────────────────────────────────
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
export function matinaleIntro(now, weather, names = []) {
  const d = new Date(now);
  const hour = d.getHours();
  const hello = hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';
  let s = `${hello}. Nous sommes ${DAYS_FR[d.getDay()]} ${d.getDate() === 1 ? '1er' : d.getDate()} ${MONTHS[d.getMonth()]}, il est ${hour} heures${d.getMinutes() ? ` ${d.getMinutes()}` : ''}.`;
  if (weather) s += ` ${weather}`;
  if (names.length) s += ` Au programme : ${names.join(', puis ')}.`;
  return s;
}
