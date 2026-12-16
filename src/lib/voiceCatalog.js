// ---------------------------------------------------------------------------
// Catalogue des voix neuronales locales — LOGIQUE PURE (sans Electron, sans
// dépendance), partagée par le processus principal (téléchargement, synthèse)
// et l'interface (recherche), testée par `node --test`.
//
// Les voix ne sont PAS une liste figée dans Orbit : elles sont découvertes sur
// Hugging Face (catalogue public), au plus une fois par jour quand on ouvre
// Réglages → Lecture vocale, ou sur « Actualiser ». Une nouvelle voix publiée
// apparaît donc sans mise à jour d'Orbit — tant que son FORMAT est connu :
//
//   • piper  : paires « langue_PAYS-nom-qualité.onnx » + « .onnx.json »
//              (catalogue officiel rhasspy/piper-voices et dépôts communautaires),
//              lues par le moteur Piper ; plusieurs locuteurs possibles ;
//   • mms    : modèles VITS de Meta (MMS-TTS, plus de 1 100 langues, usage
//              NON commercial) — format Hugging Face (onnx/ + vocab.json) ou
//              sherpa-onnx (model.onnx + tokens.txt, un dossier par langue) ;
//   • mgvoca : voix malgaches MG-Voca (une voix de femme, une d'homme).
//
// Aucun code distant n'est chargé : seulement des poids ONNX et du JSON/texte,
// vérifiés (taille, empreinte) au téléchargement.
// ---------------------------------------------------------------------------

export const HF = 'https://huggingface.co/';
export const PIPER_REPO = 'rhasspy/piper-voices';
export const MGVOCA_REPO = 'darioooooo0o/malagasy-tts-mgvoca';
export const MMS_MULTI_REPO = 'willwade/mms-tts-multilingual-models-onnx';
export const ENGINES = ['piper', 'mms', 'mgvoca'];
export const CHECK_INTERVAL_MS = 24 * 3600 * 1000;
export const MAX_MODEL_BYTES = 600 * 1024 * 1024;
// Recherches publiques sur Hugging Face (comme actucast) : noms de familles de
// modèles, jamais le texte lu.
export const SEARCHES = [
  { search: 'piper', sorts: ['lastModified', 'downloads'] },
  { search: 'mms-tts', sorts: ['downloads', 'lastModified'] },
  { search: 'mgvoca', sorts: ['lastModified'] },
];

const REPO_RE = /^[A-Za-z0-9][\w.-]{0,95}\/[A-Za-z0-9][\w.-]{0,95}$/;
const SHA40 = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const SAFE_PART = /^[\w-][\w.-]*$/;
export const isRepoId = (v) => REPO_RE.test(String(v || ''));
const safePath = (p) => typeof p === 'string' && p.length < 300 && p.split('/').every((part) => SAFE_PART.test(part));

// ISO 639-3 → 639-1 (pour rapprocher « mlg » et « mg », « fra » et « fr »…).
const LANG3 = {"aar":"aa","abk":"ab","ave":"ae","afr":"af","aka":"ak","amh":"am","arg":"an","ara":"ar","asm":"as","ava":"av","aym":"ay","aze":"az","bak":"ba","bel":"be","bul":"bg","bih":"bh","bis":"bi","bam":"bm","ben":"bn","bod":"bo","bre":"br","bos":"bs","cat":"ca","che":"ce","cha":"ch","cos":"co","cre":"cr","ces":"cs","chu":"cu","chv":"cv","cym":"cy","dan":"da","deu":"de","div":"dv","dzo":"dz","ewe":"ee","ell":"el","eng":"en","epo":"eo","spa":"es","est":"et","eus":"eu","fas":"fa","ful":"ff","fin":"fi","fij":"fj","fao":"fo","fra":"fr","fry":"fy","gle":"ga","gla":"gd","glg":"gl","grn":"gn","guj":"gu","glv":"gv","hau":"ha","heb":"he","hin":"hi","hmo":"ho","hrv":"hr","hat":"ht","hun":"hu","hye":"hy","her":"hz","ina":"ia","ind":"id","ile":"ie","ibo":"ig","iii":"ii","ipk":"ik","ido":"io","isl":"is","ita":"it","iku":"iu","jpn":"ja","jav":"jv","kat":"ka","kon":"kg","kik":"ki","kua":"kj","kaz":"kk","kal":"kl","khm":"km","kan":"kn","kor":"ko","kau":"kr","kas":"ks","kur":"ku","kom":"kv","cor":"kw","kir":"ky","lat":"la","ltz":"lb","lug":"lg","lim":"li","lin":"ln","lao":"lo","lit":"lt","lub":"lu","lav":"lv","mlg":"mg","mah":"mh","mri":"mi","mkd":"mk","mal":"ml","mon":"mn","mar":"mr","msa":"ms","mlt":"mt","mya":"my","nau":"na","nob":"nb","nde":"nd","nep":"ne","ndo":"ng","nld":"nl","nno":"nn","nor":"no","nbl":"nr","nav":"nv","nya":"ny","oci":"oc","oji":"oj","orm":"om","ori":"or","oss":"os","pan":"pa","pli":"pi","pol":"pl","pus":"ps","por":"pt","que":"qu","roh":"rm","run":"rn","ron":"ro","rus":"ru","kin":"rw","san":"sa","srd":"sc","snd":"sd","sme":"se","sag":"sg","sin":"si","slk":"sk","slv":"sl","smo":"sm","sna":"sn","som":"so","sqi":"sq","srp":"sr","ssw":"ss","sot":"st","sun":"su","swe":"sv","swa":"sw","tam":"ta","tel":"te","tgk":"tg","tha":"th","tir":"ti","tuk":"tk","tgl":"tl","tsn":"tn","ton":"to","tur":"tr","tso":"ts","tat":"tt","twi":"tw","tah":"ty","uig":"ug","ukr":"uk","urd":"ur","uzb":"uz","ven":"ve","vie":"vi","vol":"vo","wln":"wa","wol":"wo","xho":"xh","yid":"yi","yor":"yo","zha":"za","zho":"zh","zul":"zu","plt":"mg","swh":"sw","cmn":"zh","arb":"ar","pes":"fa","zsm":"ms","ekk":"et","lvs":"lv","npi":"ne","uzn":"uz","azj":"az"};
// Code de langue court : « mlg-script_latin » → « mg », « fr_FR » → « fr ».
export function langCode(raw) {
  const base = String(raw || '').toLowerCase().split(/[-_]/)[0];
  if (/^[a-z]{2}$/.test(base)) return base;
  return LANG3[base] || (/^[a-z]{3}$/.test(base) ? base : '');
}

// Petite empreinte stable (FNV-1a, 2 × 32 bits) pour les identifiants : pas
// de dépendance à node:crypto, le module sert aussi à l'interface.
export function shortHash(text) {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ (c + 0x9e37), 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}
export const modelIdOf = (repo, file) => `hf-${shortHash(`${repo}:${file}`)}`;

const licenseOf = (tags = []) => (tags.find((t) => String(t).startsWith('license:')) || '').slice(8) || '';
const NC = /(^|[^a-z])nc([^a-z]|$)|non[- ]?commercial/i;

// `loose` : résultat de recherche (ni taille ni empreinte) — un CANDIDAT,
// entièrement vérifié au téléchargement.
function fileEntry(f, as, loose = false) {
  if (loose && f && safePath(f.rfilename)) return { path: f.rfilename, size: 0, sha256: '', blob: '', as };
  if (!f || !safePath(f.rfilename) || !Number.isInteger(f.size) || f.size <= 0) return null;
  const sha256 = f.lfs?.sha256 && SHA256.test(f.lfs.sha256) ? f.lfs.sha256 : '';
  const blob = SHA40.test(String(f.blobId || '')) ? f.blobId : '';
  if (!sha256 && !blob) return null;
  // Gros fichier sans empreinte SHA-256 (hors LFS) : refusé.
  if (!sha256 && f.size > 4 * 1024 * 1024) return null;
  return { path: f.rfilename, size: f.size, sha256, blob, as };
}

function finish(model) {
  model.size = model.files.reduce((t, f) => t + f.size, 0);
  if (!model.files.length || model.size > MAX_MODEL_BYTES) return null;
  model.candidate = model.files.some((f) => !f.size);
  model.link = `${HF}${model.repo}`;
  model.nonCommercial = model.engine === 'mms' || NC.test(model.license || '');
  return model;
}

// ── Piper officiel (rhasspy/piper-voices) ────────────────────────────────────
// `meta` : /api/models/rhasspy/piper-voices?blobs=true ; `index` : voices.json
// de la même révision.
export function parsePiperIndex(meta, index) {
  const revision = meta?.sha;
  if (!SHA40.test(String(revision || '')) || !index || typeof index !== 'object') return [];
  const files = new Map((meta.siblings || []).map((f) => [f.rfilename, f]));
  const out = [];
  for (const [key, v] of Object.entries(index)) {
    if (!/^[a-z]{2,3}_[A-Z]{2}-[\w]+-[\w]+$/.test(key)) continue;
    const base = Object.keys(v.files || {}).find((p) => p.endsWith(`${key}.onnx`));
    if (!base) continue;
    const onnx = fileEntry(files.get(base), `${key}.onnx`);
    const json = fileEntry(files.get(`${base}.json`), `${key}.onnx.json`);
    if (!onnx || !onnx.sha256 || !json) continue;
    const dir = base.slice(0, base.lastIndexOf('/'));
    const names = Object.entries(v.speaker_id_map || {}).sort((a, b) => a[1] - b[1]).map(([n]) => n);
    const model = finish({
      id: key,
      engine: 'piper',
      official: true,
      repo: PIPER_REPO,
      revision,
      lang: langCode(key),
      locale: v.language?.code || key.split('-')[0],
      langName: v.language?.name_english || '',
      langNative: v.language?.name_native || '',
      country: v.language?.country_english || '',
      name: v.name || key.split('-')[1],
      quality: v.quality || key.split('-')[2],
      speakers: Math.max(1, Math.min(4096, Number(v.num_speakers) || 1)),
      speakerNames: names.length > 1 && names.length <= 4096 ? names : [],
      license: '',
      files: [onnx, json],
      sample: files.has(`${dir}/samples/speaker_0.mp3`) ? `${dir}/samples/speaker_0.mp3` : '',
    });
    if (model) {
      model.link = `${HF}${PIPER_REPO}/tree/main/${dir}`;
      out.push(model);
    }
  }
  return out;
}

// ── MMS multilingue (un dossier par langue, format sherpa-onnx) ──────────────
// `names` : languages-supported.json du dépôt (nom, pays).
export function parseMmsMulti(meta, names = []) {
  const revision = meta?.sha;
  if (!SHA40.test(String(revision || ''))) return [];
  const files = new Map((meta.siblings || []).map((f) => [f.rfilename, f]));
  const info = new Map((Array.isArray(names) ? names : []).map((n) => [n?.['Iso Code'], n]));
  const out = [];
  for (const p of files.keys()) {
    const m = /^([a-z]{3}(?:-[\w]+)?)\/model\.onnx$/.exec(p);
    if (!m) continue;
    const folder = m[1];
    const onnx = fileEntry(files.get(p), 'voice.onnx');
    const tokens = fileEntry(files.get(`${folder}/tokens.txt`), 'tokens.txt');
    if (!onnx?.sha256 || !tokens) continue;
    const i = info.get(folder) || info.get(folder.split('-')[0]) || {};
    const variant = folder.includes('-') ? folder.split('-').slice(1).join(' ').replace(/_/g, ' ') : '';
    const model = finish({
      id: modelIdOf(MMS_MULTI_REPO, p),
      engine: 'mms',
      format: 'sherpa',
      repo: MMS_MULTI_REPO,
      revision,
      lang: langCode(folder),
      locale: folder,
      langName: `${i['Language Name'] || folder}${variant ? ` (${variant})` : ''}`,
      langNative: '',
      country: i.Country || '',
      name: `MMS ${folder}`,
      quality: '',
      speakers: 1,
      speakerNames: [],
      license: 'CC BY-NC 4.0',
      files: [onnx, tokens],
      sample: files.has(`${folder}/sample.wav`) ? `${folder}/sample.wav` : '',
    });
    if (model) {
      model.link = `${HF}${MMS_MULTI_REPO}/tree/main/${folder}`;
      out.push(model);
    }
  }
  return out;
}

// ── Dépôts communautaires ─────────────────────────────────────────────────────
// Reconnaît, dans n'importe quel dépôt public, les formats connus.
export function parseRepo(meta) {
  const repo = meta?.id;
  const revision = meta?.sha;
  if (!isRepoId(repo) || !SHA40.test(String(revision || '')) || meta.gated || meta.private) return [];
  if (repo === PIPER_REPO || repo === MMS_MULTI_REPO) return [];
  const files = new Map((meta.siblings || []).map((f) => [f.rfilename, f]));
  const loose = ![...files.values()].some((f) => Number.isInteger(f.size));
  const entry = (p, as) => fileEntry(files.get(p), as, loose);
  const hashed = (e) => e && (loose || e.sha256);
  const license = licenseOf(meta.tags);
  const out = [];
  const push = (m) => {
    const done = finish(m);
    if (done) out.push(done);
  };
  // MMS au format Hugging Face (transformers.js) : un seul modèle par dépôt.
  const mms = /mms-tts-([a-z]{3})(?:[-_]|$)/i.exec(repo);
  if (files.has('vocab.json') && files.has('tokenizer_config.json')) {
    // La version complète d'abord : la quantifiée (int8), plus légère, est
    // nettement PLUS LENTE avec ONNX Runtime sur processeur (mesuré : ×1,5).
    const onnxPath = ['onnx/model.onnx', 'model.onnx', 'onnx/model_quantized.onnx'].find((p) => files.has(p));
    if (onnxPath && (mms || /vits/i.test(meta.tags?.join(' ') || ''))) {
      const parts = [entry(onnxPath, 'voice.onnx'), entry('vocab.json', 'vocab.json'), entry('tokenizer_config.json', 'tokenizer_config.json'), entry('config.json', 'config.json')];
      if (parts.every(Boolean) && hashed(parts[0])) {
        const lang = mms ? langCode(mms[1]) : '';
        push({
          id: modelIdOf(repo, onnxPath), engine: 'mms', format: 'hf', repo, revision, lang, locale: mms ? mms[1].toLowerCase() : '',
          langName: '', langNative: '', country: '', name: repo.split('/')[1], quality: '', speakers: 1, speakerNames: [],
          license: license || 'cc-by-nc-4.0', files: parts, sample: '',
        });
      }
    }
  }
  for (const p of files.keys()) {
    if (!p.endsWith('.onnx') || !safePath(p)) continue;
    const stem = p.split('/').pop().replace(/\.onnx$/, '');
    // Piper : « fr_FR-nom-qualité.onnx » + « .onnx.json ».
    if (/^[a-z]{2,3}_[A-Z]{2}-[\w-]+$/.test(stem) && files.has(`${p}.json`)) {
      const onnx = entry(p, 'voice.onnx');
      const json = entry(`${p}.json`, 'voice.onnx.json');
      if (!hashed(onnx) || !json) continue;
      const [, name = stem, quality = ''] = stem.split('-');
      push({
        id: modelIdOf(repo, p), key: stem, engine: 'piper', repo, revision, lang: langCode(stem), locale: stem.split('-')[0],
        langName: '', langNative: '', country: '', name: `${name} · ${repo.split('/')[0]}`, quality, speakers: 1, speakerNames: [],
        license, files: [onnx, json], sample: '',
      });
      continue;
    }
    // MG-Voca : « …mgvoca….onnx » + « ….json ».
    if (/mgvoca/i.test(stem) && files.has(`${p.slice(0, -5)}.json`)) {
      const onnx = entry(p, 'voice.onnx');
      const json = entry(`${p.slice(0, -5)}.json`, 'voice.json');
      if (!hashed(onnx) || !json) continue;
      const samples = [...files.keys()].filter((f) => /^audio\/\d+_F\.wav$/.test(f)).sort();
      push({
        id: repo === MGVOCA_REPO && p === 'onnx/mgvoca.onnx' ? 'mgvoca' : modelIdOf(repo, p),
        engine: 'mgvoca', official: repo === MGVOCA_REPO, repo, revision, lang: 'mg', locale: 'mg_MG',
        langName: 'Malagasy', langNative: 'Malagasy', country: 'Madagascar', name: repo === MGVOCA_REPO ? 'MG-Voca' : stem,
        quality: '', speakers: 2, speakerNames: ['Vehivavy (femme)', 'Lehilahy (homme)'],
        license: license || 'apache-2.0', files: [onnx, json], sample: samples[0] || '',
      });
    }
  }
  return out;
}

// Les dépôts communautaires republient souvent les voix officielles telles
// quelles (même nom de fichier) : ces copies sont écartées du catalogue.
export function withoutCopies(models) {
  const official = new Set(models.filter((m) => m.engine === 'piper' && m.official).map((m) => m.id));
  return models.filter((m) => !(m.engine === 'piper' && !m.official && official.has(m.key)));
}

// ── Recherche (interface) ────────────────────────────────────────────────────
export const fold = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// `names` : { code: 'nom dans la langue de l'interface' } (Intl.DisplayNames).
export function searchModels(models, { query = '', lang = '', engine = '', commercial = false, names = {} } = {}) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return (models || []).filter((m) => {
    if (lang && m.lang !== lang) return false;
    if (engine && m.engine !== engine) return false;
    if (commercial && m.nonCommercial) return false;
    if (!words.length) return true;
    const hay = fold([m.name, m.langName, m.langNative, m.country, m.locale, m.lang, names[m.lang], m.repo, m.quality, m.engine, ...(m.speakerNames || []).slice(0, 20)].join(' '));
    return words.every((w) => hay.includes(w));
  });
}

const QUALITY = { high: 0, medium: 1, low: 2, x_low: 3 };
// Ordre d'affichage : langues préférées, puis voix officielles, puis qualité.
export function rankModels(models, preferred = []) {
  const pref = (m) => {
    const i = preferred.indexOf(m.lang);
    return i < 0 ? preferred.length : i;
  };
  return [...models].sort((a, b) =>
    pref(a) - pref(b)
    || (b.official ? 1 : 0) - (a.official ? 1 : 0)
    || (a.engine === 'mms' ? 1 : 0) - (b.engine === 'mms' ? 1 : 0)
    || (QUALITY[a.quality] ?? 2) - (QUALITY[b.quality] ?? 2)
    || String(a.langName || a.lang).localeCompare(String(b.langName || b.lang))
    || String(a.name).localeCompare(String(b.name)));
}

// ── Voix d'un modèle et référence enregistrée ───────────────────────────────
// Référence d'une voix dans les réglages : « <modèle> » ou « <modèle>#<n> ».
export function parseVoiceRef(ref) {
  const m = /^([A-Za-z0-9][\w.-]{0,119})(?:#(\d{1,4}))?$/.exec(String(ref || ''));
  return m ? { model: m[1], speaker: m[2] === undefined ? null : Number(m[2]) } : null;
}
export const voiceRef = (model, speaker = null) => (speaker === null || speaker === undefined ? model : `${model}#${speaker}`);

// Voix installée dans la langue du texte (sinon la voix choisie). `installed` :
// [{ ref, lang }].
export function pickVoiceFor(lang, chosen, installed = []) {
  const base = langCode(lang);
  const current = installed.find((v) => v.ref === chosen);
  if (!base || !chosen || !current || current.lang === base) return chosen;
  return installed.find((v) => v.lang === base)?.ref || chosen;
}

// ── MMS : du texte aux jetons ───────────────────────────────────────────────
// Les modèles VITS de MMS attendent un « blanc » entre chaque caractère
// (add_blank) : sans lui, la voix est inintelligible. `vocab` : Map caractère →
// numéro ; `blank` : numéro du jeton blanc (le jeton 0, « pad »).
export function mmsTokenize(text, vocab, { blank = 0, addBlank = true, lowercase = true } = {}) {
  let s = String(text || '').normalize('NFC').replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'");
  if (lowercase) s = s.toLowerCase();
  const ids = [];
  for (const ch of s) {
    const id = vocab.get(ch);
    if (id === undefined) continue;
    if (addBlank) ids.push(blank);
    ids.push(id);
  }
  if (addBlank && ids.length) ids.push(blank);
  return ids;
}

// tokens.txt de sherpa-onnx : « <caractère> <numéro> » par ligne — le
// caractère peut être une ESPACE (« ␠29 ») : ne pas rogner la ligne.
export function parseTokens(txt) {
  const vocab = new Map();
  for (const line of String(txt || '').split(/\r?\n/)) {
    const m = /^(.+) (\d+)$/u.exec(line);
    if (m && !vocab.has(m[1])) vocab.set(m[1], Number(m[2]));
  }
  return vocab;
}

// Découpe un texte en morceaux d'au plus `max` caractères, sur les fins de
// phrase puis les espaces : la première phrase sonne vite, et les modèles ne
// saturent pas.
export function splitForSpeech(text, max = 220) {
  const sentences = String(text || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?…;:])\s+/).filter(Boolean);
  const out = [];
  for (const s of sentences) {
    let rest = s;
    while (rest.length > max) {
      let cut = rest.lastIndexOf(', ', max);
      if (cut < max / 3) cut = rest.lastIndexOf(' ', max);
      if (cut < max / 3) cut = max;
      out.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

// ── Changer de voix rapidement (palette Alt+K, raccourci) ───────────────────
// Les voix prêtes à l'emploi : celle du système, chaque voix téléchargée
// (une ligne par locuteur jusqu'à 4 ; au-delà, le locuteur choisi seulement),
// et ElevenLabs s'il est configuré. `cfg` : réglages `tts` actuels.
export const MAX_QUICK_SPEAKERS = 4;
export function voiceChoices({ voices = [], eleven = null } = {}, cfg = {}) {
  const engine = cfg.engine || 'system';
  const local = ['local', 'piper', 'mms-tts'].includes(engine);
  const current = local ? parseVoiceRef(engine === 'mms-tts' ? 'mms-mlg-legacy' : cfg.voiceId) : null;
  const out = [{ id: 'system', engine: 'system', ref: '', name: '', lang: '', active: !local && engine !== 'elevenlabs' }];
  for (const m of voices) {
    const many = m.speakers > 1;
    const speakers = !many ? [null]
      : m.speakers <= MAX_QUICK_SPEAKERS ? Array.from({ length: m.speakers }, (_, i) => i)
        : [current?.model === m.id ? current.speaker ?? 0 : 0];
    for (const sp of speakers) {
      out.push({
        id: `local:${voiceRef(m.id, sp)}`,
        engine: m.engine,
        ref: voiceRef(m.id, sp),
        name: m.name,
        speaker: many ? (m.speakerNames?.[sp] || `#${sp + 1}`) : '',
        lang: m.lang,
        langName: m.langName || '',
        nonCommercial: Boolean(m.nonCommercial),
        active: Boolean(current && current.model === m.id && (!many || (current.speaker ?? 0) === sp)),
      });
    }
  }
  if (eleven?.configured && cfg.elevenVoiceId) {
    const v = (eleven.voices || []).find((x) => x.id === cfg.elevenVoiceId);
    out.push({ id: 'elevenlabs', engine: 'elevenlabs', ref: '', name: v?.name || 'ElevenLabs', lang: '', active: engine === 'elevenlabs' });
  }
  return out;
}

// Réglages `tts` après le choix d'une voix de la liste ci-dessus.
export function applyVoiceChoice(cfg, choice) {
  if (choice.engine === 'system') return { ...cfg, engine: 'system' };
  if (choice.engine === 'elevenlabs') return { ...cfg, engine: 'elevenlabs' };
  return { ...cfg, engine: 'local', voiceId: choice.ref };
}
