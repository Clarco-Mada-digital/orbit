// ---------------------------------------------------------------------------
// Traitement du texte malgache pour les voix MG-Voca — LOGIQUE PURE.
//
// Transposition en JavaScript de `mg_text.py` (mg-voca, fork de tiny-voca,
// Apache 2.0 — https://github.com/n4ze3m/tiny-voca ; modèle
// darioooooo0o/malagasy-tts-mgvoca). Voir THIRD_PARTY_NOTICES.md.
//
// Le malgache s'écrit presque comme il se prononce : un jeton = une lettre du
// texte normalisé, plus un trait « accent tonique » calculé par règles (accent
// grave explicite, sinon l'avant-dernière voyelle, ou l'antépénultième devant
// une finale faible -ka, -tra, -na). Les nombres sont dits en malgache (unités
// d'abord : 21 = iraika amby roapolo).
//
// Le modèle vérifie l'empreinte de ce traitement (`frontendIdentityJson`,
// hachée en SHA-256 par l'appelant) : elle doit rester IDENTIQUE à celle du
// Python, octet pour octet — sinon la voix est refusée.
// ---------------------------------------------------------------------------

export const FRONTEND_VERSION = 'mg-4';
const PAD = '<pad>';
const BOS = '<bos>';
const EOS = '<eos>';
const SP = '<sp>';
const UNK = '<unk>';
const SPECIALS = [PAD, BOS, EOS, SP, UNK];
const PUNCTUATION = [',', '.', '?', '!', ';', ':', '"', "'", '(', ')', '—', '…'];
const VOWELS = ['a', 'e', 'i', 'y', 'o', 'ô', 'u'];
const CONSONANTS = ['b', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm', 'n', 'ñ', 'p', 'r', 's', 't', 'v', 'z', 'c', 'q', 'w', 'x'];
const PHONES = [...CONSONANTS, ...VOWELS];
export const SYMBOLS = [...SPECIALS, ...PUNCTUATION, ...PHONES];
const SYMBOL_TO_ID = new Map(SYMBOLS.map((s, i) => [s, i]));
const PHONE_SET = new Set(PHONES);
const VOWEL_SET = new Set(VOWELS);
const LETTERS = {
  ...Object.fromEntries(PHONES.map((c) => [c, [c, 0]])),
  'à': ['a', 1], 'á': ['a', 1], 'â': ['a', 0], 'ä': ['a', 0], 'è': ['e', 1], 'é': ['e', 0], 'ê': ['e', 0],
  'ë': ['e', 0], 'ì': ['i', 1], 'í': ['i', 1], 'î': ['i', 0], 'ï': ['i', 0], 'ỳ': ['y', 1], 'ý': ['y', 1],
  'ò': ['o', 1], 'ó': ['o', 1], 'ö': ['o', 0], 'ù': ['u', 1], 'ú': ['u', 1], 'û': ['u', 0], 'ü': ['u', 0],
  'ç': ['s', 0], 'ŋ': ['ñ', 0],
};
const QUOTES = {
  '‘': "'", '’': "'", '‚': "'", '‛': "'", '`': "'", '´': "'",
  '“': '"', '”': '"', '„': '"', '‟': '"', '«': '"', '»': '"',
  '–': '—', '―': '—', '[': '(', '{': '(', ']': ')', '}': ')',
};
const WEAK_ENDINGS = ['ka', 'tra', 'na'];
const ABBREV = { atoa: 'Andriamatoa', rtoa: 'Ramatoa', rtsk: 'Ramatoakely', dr: 'Dokotera', pr: 'Profesora' };
const ABBREV_KEEP_DOT = { sns: 'sy ny sisa' };
const RESPELL = {
  'paramètres': 'paramètra', 'paramètre': 'paramètra', parametres: 'paramètra', wifi: 'waify', 'wi-fi': 'waify',
  bluetooth: 'blotota', email: 'imely', 'e-mail': 'imely', mail: 'mely', whatsapp: 'watsapy', facebook: 'fesboky',
  messenger: 'mesenjera', mvola: 'emvola', orange: 'oranjy', money: 'mony', airtel: 'ertely', telma: 'telma',
  'crédit': 'kredy', credit: 'kredy', code: 'kaody', pin: 'piny', promo: 'pirômô', panier: 'panie',
  ok: 'okey', okay: 'okey', internet: 'internety', application: 'aplikasiô', app: 'apy', mode: 'môda',
  bonjour: 'bonjora', merci: 'mersy', taxi: 'taksy', gps: 'jy py esy', sms: 'esy emy esy', pdf: 'py dy efa',
  selfie: 'selfy', video: 'vidéo', 'vidéo': 'videô', photo: 'fôtô', contact: 'kôntakta', menu: 'meny',
  kg: 'kilao', km: 'kilometatra', cm: 'santimetatra', mn: 'minitra',
};

// ── Empreinte (doit égaler celle du Python) ──────────────────────────────────
// json.dumps(..., sort_keys=True, ensure_ascii=False) : séparateurs « , » et
// « : » suivis d'une espace.
function pyJson(v) {
  if (Array.isArray(v)) return `[${v.map(pyJson).join(', ')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}: ${pyJson(v[k])}`).join(', ')}}`;
  return JSON.stringify(v);
}
const sortedItems = (o) => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
export function frontendIdentityJson() {
  return pyJson({
    frontend_version: FRONTEND_VERSION,
    symbols: SYMBOLS,
    letters: sortedItems(LETTERS),
    weak_endings: WEAK_ENDINGS,
    respell: sortedItems(RESPELL),
    abbrev: sortedItems(ABBREV),
    abbrev_keep: sortedItems(ABBREV_KEEP_DOT),
  });
}

// ── Nombres (unités d'abord) ─────────────────────────────────────────────────
const UNITS = ['aotra', 'iray', 'roa', 'telo', 'efatra', 'dimy', 'enina', 'fito', 'valo', 'sivy'];
const UNITS_JOIN = ['', 'iraika', 'roa', 'telo', 'efatra', 'dimy', 'enina', 'fito', 'valo', 'sivy'];
const TENS = ['', 'folo', 'roapolo', 'telopolo', 'efapolo', 'dimampolo', 'enimpolo', 'fitopolo', 'valopolo', 'sivifolo'];
const HUNDREDS = ['', 'zato', 'roanjato', 'telonjato', 'efajato', 'dimanjato', 'eninjato', 'fitonjato', 'valonjato', 'sivinjato'];
const MONTHS = ['Janoary', 'Febroary', 'Martsa', 'Aprily', 'Mey', 'Jona', 'Jolay', 'Aogositra', 'Septambra', 'Oktobra', 'Novambra', 'Desambra'];

export function numberWords(n) {
  if (n < 10) return UNITS[n];
  const parts = [];
  const u = n % 10;
  const t = Math.floor(n / 10) % 10;
  const h = Math.floor(n / 100) % 10;
  let low;
  if (t === 1 && u) low = `${UNITS_JOIN[u]} ambin'ny folo`;
  else low = [u && (t || h || n >= 1000) ? UNITS_JOIN[u] : u ? UNITS[u] : '', TENS[t]].filter(Boolean).join(' amby ');
  if (low) parts.push(low);
  if (h) parts.push(HUNDREDS[h]);
  const rest = Math.floor(n / 1000);
  const big = [];
  if (rest) {
    const k = rest % 10;
    if (k) big.push(k === 1 ? 'arivo' : `${UNITS[k]} arivo`);
    for (const [value, word] of [[10, 'alina'], [100, 'hetsy']]) {
      const d = Math.floor(rest / value) % 10;
      if (d) big.push(`${d > 1 ? UNITS[d] : 'iray'} ${word}`);
    }
    const m = Math.floor(n / 10 ** 6);
    if (m) big.push(`${numberWords(m)} tapitrisa`);
  }
  const joined = n < 1000 ? parts.join(' amby ') : parts.join(' sy ');
  return [joined, ...big].filter(Boolean).join(' sy ');
}

export function ordinal(n) {
  if (n === 1) return 'voalohany';
  const w = numberWords(n);
  return 'aeiouy'.includes(w[0]) ? `fah${w}` : `faha${w}`;
}

// Bornes de mot à la manière de Python (\b sur du texte Unicode).
const W = '[\\p{L}\\p{N}_]';
const B0 = `(?<!${W})`;
const B1 = `(?!${W})`;
const re = (src, flags = 'gu') => new RegExp(src, flags);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const digits = (s) => [...s].map((c) => UNITS[Number(c)]).join(' ');

function dateWords(all, d0, m0, y0) {
  const d = Number(d0);
  const mo = Number(m0);
  if (!(d >= 1 && d <= 31 && mo >= 1 && mo <= 12)) return all;
  const y = y0 ? Number(y0) + (y0.length === 2 ? 2000 : 0) : null;
  const day = d === 1 ? 'voalohany' : numberWords(d);
  return `${day} ${MONTHS[mo - 1]}${y !== null ? ` ${numberWords(y)}` : ''}`;
}

export function expandNumbers(text) {
  let s = text;
  s = s.replace(re(`${B0}0\\d{2}(?: \\d{2,3}){2,4}${B1}`), (all) =>
    all.split(/\s+/).map((g) => (g.startsWith('0') ? digits(g) : numberWords(Number(g)))).join(', '));
  s = s.replace(re(`${B0}faha-?\\s?(\\d+)${B1}`, 'giu'), (_, n) => ordinal(Number(n)));
  s = s.replace(re(`${B0}(${Object.keys(ABBREV).join('|')})\\.?(?=\\s|$)`, 'giu'), (_, a) => ABBREV[a.toLowerCase()]);
  s = s.replace(re(`${B0}(${Object.keys(ABBREV_KEEP_DOT).join('|')})${B1}`, 'giu'), (_, a) => ABBREV_KEEP_DOT[a.toLowerCase()]);
  s = s.replace(re(`${B0}(?:Ar|MGA)\\.?\\s?(\\d[\\d .,]*\\d|\\d)`), (_, n) => `${n} Ar`);
  s = s.replace(re(`${B0}\\d{1,3}(?:[ .]\\d{3})+${B1}`), (all) => all.replace(/[ .]/g, ''));
  s = s.replace(re(`${B0}(\\d{1,2})[/.](\\d{1,2})[/.](\\d{2}|\\d{4})${B1}`), dateWords);
  s = s.replace(re(`(\\d)\\s?(?:Ar|MGA)${B1}`), '$1 ariary');
  s = s.replace(/(\d{1,2})[:h](\d{2})/g, (_, h, m) => `${numberWords(Number(h))} ora sy ${numberWords(Number(m))} minitra`);
  s = s.replace(/(\d+)\s?%/g, (_, n) => `${numberWords(Number(n))} isan-jato`);
  return s.replace(/\d+(?:[.,]\d+)?/g, (all) => {
    const v = all.replace(/ /g, '');
    if (v.includes(',') || v.includes('.')) {
      const [a, b] = v.split(/[.,](.*)/s);
      return `${numberWords(Number(a))} faingo ${digits(b)}`;
    }
    return v.length <= 12 ? numberWords(Number(v)) : digits(v);
  });
}

const RESPELL_RE = re(
  `(?<![\\p{L}\\p{N}_-])(${Object.keys(RESPELL).sort().sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?![\\p{L}\\p{N}_-])`,
  'giu',
);
export const respell = (text) => text.replace(RESPELL_RE, (w) => RESPELL[w.toLowerCase()] ?? w);

export function normalizeText(text) {
  let s = String(text).normalize('NFKC').normalize('NFC');
  s = [...s].map((c) => QUOTES[c] ?? c).join('');
  s = s.replace(/\.{3,}/g, '…');
  s = s.replace(/-{2,}|\s-\s/g, '—');
  s = expandNumbers(s);
  s = respell(s);
  return s.replace(/\s+/g, ' ').trim();
}

function wordStress(letters) {
  if (letters.some(([, s]) => s)) return letters.map(([, s]) => s);
  const toks = letters.map(([t]) => t);
  const nuclei = toks.map((t, i) => (VOWEL_SET.has(t) ? i : -1)).filter((i) => i >= 0);
  const out = toks.map(() => 0);
  if (nuclei.length < 2) return out;
  const word = toks.join('');
  let pick = -2;
  if (nuclei.length >= 3 && WEAK_ENDINGS.some((e) => word.endsWith(e))) pick = -3;
  out[nuclei[nuclei.length + pick]] = 1;
  return out;
}

export class NothingToPronounce extends Error {}

const WORDS_RE = re(`[\\p{L}\\p{M}]+(?:['-][\\p{L}\\p{M}]+)*|[${PUNCTUATION.map(escapeRe).join('')}]`);
const stripMarks = (c) => c.normalize('NFD').replace(/\p{M}/gu, '');

// Texte → { ids, stress } pour le modèle MG-Voca.
export function phonemize(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('texte vide');
  const norm = normalizeText(text);
  const symbols = [BOS];
  const stress = [0];
  for (const w of norm.match(WORDS_RE) || []) {
    if (PUNCTUATION.includes(w)) {
      if (symbols[symbols.length - 1] !== w) {
        symbols.push(w);
        stress.push(0);
      }
      continue;
    }
    const last = symbols[symbols.length - 1];
    if (PHONE_SET.has(last) || last === UNK) {
      symbols.push(SP);
      stress.push(0);
    }
    const letters = [];
    for (const ch of w.toLowerCase()) {
      if (ch === "'" || ch === '-') continue;
      const tok = LETTERS[ch] || LETTERS[stripMarks(ch)];
      if (tok) letters.push(tok);
    }
    const st = wordStress(letters);
    letters.forEach(([t], i) => {
      symbols.push(t);
      stress.push(st[i]);
    });
  }
  symbols.push(EOS);
  stress.push(0);
  if (!symbols.some((s) => PHONE_SET.has(s))) throw new NothingToPronounce('rien à prononcer');
  return { symbols, ids: symbols.map((s) => SYMBOL_TO_ID.get(s)), stress };
}
