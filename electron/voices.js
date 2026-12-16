// ---------------------------------------------------------------------------
// Voix neuronales locales : catalogue, téléchargement et synthèse.
//
// Trois moteurs, tous hors ligne une fois la voix téléchargée :
//   • piper  — le binaire Piper (piper.js), voix officielles et communautaires,
//              plusieurs locuteurs possibles ;
//   • mms    — modèles VITS de Meta (MMS-TTS, plus de 1 100 langues), lus par
//              ONNX Runtime ; formats Hugging Face et sherpa-onnx ;
//   • mgvoca — voix malgaches MG-Voca (femme, homme), ONNX Runtime + le
//              traitement du texte malgache (src/lib/mgText.js).
//
// Le CATALOGUE n'est pas figé : il vient de Hugging Face (voir
// src/lib/voiceCatalog.js), relu au plus une fois par jour quand on ouvre
// Réglages → Lecture vocale, ou sur « Actualiser ». Il est gardé en cache :
// hors ligne, la liste connue et les voix installées restent disponibles.
//
// Chargé à la demande par main.js (import dynamique) : tant qu'on n'ouvre pas
// ces réglages et qu'on ne lit rien avec une de ces voix, rien n'est lu, lancé
// ni téléchargé.
//
// Sécurité : seulement des fichiers de poids ONNX et du JSON/texte, depuis
// https://huggingface.co ; taille et empreinte (SHA-256, ou SHA-1 Git pour les
// petits fichiers) vérifiées ; installation dans un dossier temporaire puis
// renommage ; jamais de code distant.
// ---------------------------------------------------------------------------
import { app, net } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { storageDir } from './storage-locations.js';
import * as piper from './piper.js';
import {
  HF, PIPER_REPO, MGVOCA_REPO, MMS_MULTI_REPO, SEARCHES, CHECK_INTERVAL_MS, MAX_MODEL_BYTES,
  parsePiperIndex, parseMmsMulti, parseRepo, isRepoId, langCode, mmsTokenize, parseTokens, splitForSpeech,
  parseVoiceRef, withoutCopies,
} from '../src/lib/voiceCatalog.js';
import { phonemize, frontendIdentityJson, NothingToPronounce } from '../src/lib/mgText.js';

const MODEL_ID = /^[A-Za-z0-9][\w.-]{0,119}$/;
const LEGACY_MMS = 'mms-mlg-legacy';

let ortMod = null;
async function ort() {
  if (!ortMod) ortMod = (await import('onnxruntime-node')).default;
  return ortMod;
}

// ── Catalogue ────────────────────────────────────────────────────────────────
const cacheFile = () => path.join(app.getPath('userData'), 'voice-catalog.json');
let cache = null; // { checked, items, errors }
let refreshing = null;

function readCache() {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(cacheFile(), 'utf8'));
    cache = { checked: Number(raw.checked) || 0, items: Array.isArray(raw.items) ? raw.items : [], errors: raw.errors || [] };
  } catch {
    cache = { checked: 0, items: [], errors: [] };
  }
  return cache;
}

function writeCache(next) {
  cache = next;
  const file = cacheFile();
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next));
  fs.renameSync(tmp, file);
}

async function fetchJson(url, maxBytes = 12 * 1024 * 1024) {
  const res = await net.fetch(url, { redirect: 'follow', headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!String(res.url || url).startsWith(HF)) throw new Error('redirection inattendue');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new Error('réponse trop volumineuse');
  return JSON.parse(buf.toString('utf8'));
}

const repoMeta = (repo, revision = '') =>
  fetchJson(`${HF}api/models/${repo}${revision ? `/revision/${revision}` : ''}?blobs=true`);

// Relit Hugging Face : au plus une fois par jour, sauf `force`. Les voix déjà
// connues restent (une voix retirée du dépôt reste gérable si elle est installée).
export function refresh({ force = false } = {}) {
  const current = readCache();
  if (!force && Date.now() - current.checked < CHECK_INTERVAL_MS) return Promise.resolve({ added: 0, skipped: true });
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const items = new Map(current.items.map((m) => [m.id, m]));
    const before = items.size;
    const errors = [];
    const add = (list) => list.forEach((m) => items.set(m.id, m));
    // Un résultat de recherche (sans taille) ne remplace pas une voix déjà
    // connue avec ses empreintes.
    const addCandidates = (list) => {
      for (const m of list) if (!items.get(m.id) || items.get(m.id).candidate) items.set(m.id, m);
    };
    const sources = [
      ['piper', async () => {
        const meta = await repoMeta(PIPER_REPO);
        return parsePiperIndex(meta, await fetchJson(`${HF}${PIPER_REPO}/resolve/${meta.sha}/voices.json`));
      }],
      ['mms', async () => {
        const meta = await repoMeta(MMS_MULTI_REPO);
        const names = await fetchJson(`${HF}${MMS_MULTI_REPO}/resolve/${meta.sha}/languages-supported.json`).catch(() => []);
        return parseMmsMulti(meta, names);
      }],
      ['mgvoca', async () => parseRepo(await repoMeta(MGVOCA_REPO))],
    ];
    const searches = SEARCHES.flatMap(({ search, sorts }) => sorts.map((sort) => [search, sort]));
    // Toutes les requêtes en parallèle (8 au total) : le catalogue arrive
    // aussi vite que la plus lente.
    const [found, searched] = await Promise.all([
      Promise.allSettled(sources.map(([, load]) => load())),
      Promise.allSettled(searches.map(([search, sort]) =>
        fetchJson(`${HF}api/models?search=${encodeURIComponent(search)}&limit=80&sort=${sort}&full=true`))),
    ]);
    found.forEach((r, i) => (r.status === 'fulfilled' ? add(r.value) : errors.push(`${sources[i][0]}: ${r.reason?.message}`)));
    searched.forEach((r, i) => {
      if (r.status !== 'fulfilled') {
        errors.push(`${searches[i][0]}: ${r.reason?.message}`);
        return;
      }
      addCandidates((Array.isArray(r.value) ? r.value : []).flatMap((repo) => parseRepo(repo)));
    });
    // Tout a échoué (hors ligne) : on garde la date, pour réessayer bientôt.
    const ok = errors.length < sources.length + searches.length;
    const list = withoutCopies([...items.values()]);
    writeCache({ checked: ok ? Date.now() : current.checked, items: list, errors });
    return { added: Math.max(0, list.length - before), errors };
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

// Un dépôt Hugging Face précis (« auteur/modèle »), ajouté à la main.
export async function addRepo(repo) {
  const id = String(repo || '').trim().replace(/^https:\/\/huggingface\.co\//, '').replace(/\/+$/, '');
  if (!isRepoId(id)) throw new Error('Indique un dépôt public sous la forme auteur/modèle.');
  const meta = await repoMeta(id);
  const found = id === MMS_MULTI_REPO ? parseMmsMulti(meta) : parseRepo(meta);
  if (!found.length) throw new Error('Aucune voix d’un format connu (Piper, MMS, MG-Voca) dans ce dépôt.');
  const current = readCache();
  const items = new Map(current.items.map((m) => [m.id, m]));
  for (const m of found) items.set(m.id, m);
  writeCache({ ...current, items: [...items.values()] });
  return { added: found.length };
}

// ── Voix installées ──────────────────────────────────────────────────────────
const modelsDir = () => storageDir('tts-models');
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

function piperInfo(config) {
  const cfg = readJson(config) || {};
  const names = Object.entries(cfg.speaker_id_map || {}).sort((a, b) => a[1] - b[1]).map(([n]) => n);
  return {
    speakers: Math.max(1, Math.min(4096, Number(cfg.num_speakers) || 1)),
    speakerNames: names.length > 1 ? names.slice(0, 4096) : [],
    sampleRate: cfg.audio?.sample_rate || 22050,
    locale: cfg.language?.code || '',
    langName: cfg.language?.name_english || '',
    langNative: cfg.language?.name_native || '',
    country: cfg.language?.country_english || '',
  };
}

// → [{ id, engine, format?, dir, name, lang, speakers, speakerNames, … }]
// Sans lire le catalogue (1 Mo et plus) : appelé au démarrage quand une voix
// locale est choisie ; tout vient des fichiers de la voix.
export function installedModels() {
  const out = [];
  // Voix Piper du dossier des voix (officielles, ou d'un autre programme).
  for (const id of piper.installedVoices()) {
    const files = piper.voicePaths(id);
    const info = piperInfo(files.config);
    out.push({
      id, engine: 'piper', official: true, files, lang: langCode(id), locale: info.locale || id.split('-')[0],
      name: id.split('-')[1] || id, quality: id.split('-')[2] || '',
      langName: info.langName, langNative: info.langNative, country: info.country,
      speakers: info.speakers, speakerNames: info.speakerNames, license: '', nonCommercial: false,
    });
  }
  // Modèles téléchargés (un dossier par modèle, avec son manifeste).
  let dirs = [];
  try {
    dirs = fs.readdirSync(modelsDir(), { withFileTypes: true });
  } catch {
    dirs = [];
  }
  for (const d of dirs) {
    if (!d.isDirectory() || d.name.startsWith('.') || !MODEL_ID.test(d.name)) continue;
    const dir = path.join(modelsDir(), d.name);
    const m = readJson(path.join(dir, 'manifest.json'));
    if (!m || m.id !== d.name || !['piper', 'mms', 'mgvoca'].includes(m.engine)) continue;
    if (!fs.existsSync(path.join(dir, 'voice.onnx'))) continue;
    const entry = { ...m, dir };
    if (m.engine === 'piper') {
      entry.files = { model: path.join(dir, 'voice.onnx'), config: path.join(dir, 'voice.onnx.json') };
      Object.assign(entry, piperInfo(entry.files.config));
    }
    out.push(entry);
  }
  // Ancien modèle MMS malgache d'Orbit (dossier « mms-tts ») : toujours lisible.
  const legacy = storageDir('mms-tts');
  if (fs.existsSync(path.join(legacy, 'model.onnx')) && fs.existsSync(path.join(legacy, 'tokens.txt'))) {
    out.push({
      id: LEGACY_MMS, engine: 'mms', format: 'sherpa', dir: legacy, onnx: 'model.onnx', lang: 'mg', locale: 'mlg',
      name: 'MMS mlg', langName: 'Malagasy', langNative: 'Malagasy', country: 'Madagascar', speakers: 1, speakerNames: [],
      license: 'CC BY-NC 4.0', nonCommercial: true, legacy: true,
    });
  }
  return out;
}

// Ce que l'interface affiche : le catalogue, avec l'état de chaque voix.
export function catalog() {
  const { checked, items, errors } = readCache();
  const installed = installedModels();
  const here = new Set(installed.map((m) => m.id));
  const list = items.map((m) => ({ ...m, installed: here.has(m.id) }));
  // Voix installées absentes du catalogue (dossier partagé, ancien modèle…).
  for (const m of installed) {
    if (!items.some((c) => c.id === m.id)) {
      const { files: _f, dir: _d, ...rest } = m;
      list.push({ ...rest, installed: true, size: 0 });
    }
  }
  return { checked, errors, items: list };
}

// ── Téléchargement ───────────────────────────────────────────────────────────
// Empreinte Git d'un petit fichier : sha1("blob <taille>\0" + contenu).
async function download(url, dest, { size, sha256, blob }, onProgress) {
  const res = await net.fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const hash = sha256 ? crypto.createHash('sha256') : crypto.createHash('sha1').update(`blob ${size}\0`);
  const out = fs.createWriteStream(dest, { flags: 'wx' });
  let received = 0;
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > size) throw new Error('taille inattendue');
      const chunk = Buffer.from(value);
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      onProgress?.(received);
    }
  } finally {
    await new Promise((r) => out.end(r));
  }
  if (received !== size || hash.digest('hex') !== (sha256 || blob)) {
    throw new Error('fichier incomplet ou empreinte incorrecte — réessaie');
  }
}

// Contrôles AVANT le gros téléchargement (les petits fichiers arrivent d'abord).
function validateSmall(model, dir) {
  const at = (name) => path.join(dir, name);
  if (model.engine === 'piper') {
    const cfg = readJson(at(model.files.find((f) => f.as.endsWith('.json')).as));
    if (!cfg?.phoneme_id_map || !cfg?.audio?.sample_rate) throw new Error('Configuration Piper incompatible.');
    if (cfg.phoneme_type && !['espeak', 'text'].includes(cfg.phoneme_type)) throw new Error(`Voix Piper au format « ${cfg.phoneme_type} », que ce moteur ne lit pas.`);
  } else if (model.engine === 'mms' && model.format === 'hf') {
    const tok = readJson(at('tokenizer_config.json')) || {};
    const vocab = readJson(at('vocab.json')) || {};
    if (tok.phonemize || tok.is_uroman) throw new Error('Cette voix MMS demande une transcription du texte (uroman) qu’Orbit ne fait pas encore.');
    if (!Object.keys(vocab).length) throw new Error('Vocabulaire MMS vide.');
  } else if (model.engine === 'mms') {
    if (parseTokens(fs.readFileSync(at('tokens.txt'), 'utf8')).size < 5) throw new Error('Liste de jetons MMS illisible.');
  } else if (model.engine === 'mgvoca') {
    const cfg = readJson(at('voice.json')) || {};
    const fp = crypto.createHash('sha256').update(frontendIdentityJson()).digest('hex');
    if (cfg.frontend_fingerprint !== fp) throw new Error('Version de MG-Voca incompatible avec le traitement du texte d’Orbit.');
  }
}

let installing = null;
export async function install(id, onProgress) {
  if (installing) throw new Error('Un téléchargement est déjà en cours.');
  const found = readCache().items.find((m) => m.id === id);
  if (!found) throw new Error('Voix inconnue — actualise le catalogue.');
  installing = id;
  try {
    let model = found;
    // Candidat (résultat de recherche) : on relit le dépôt, avec tailles et
    // empreintes, à la révision connue.
    if (model.candidate) {
      const meta = await repoMeta(model.repo, model.revision);
      model = parseRepo(meta).find((m) => m.id === id && !m.candidate);
      if (!model) throw new Error('La voix a changé dans son dépôt : actualise le catalogue.');
    }
    if (model.size > MAX_MODEL_BYTES) throw new Error('Voix trop volumineuse.');
    // Piper : le moteur d'abord (~26 Mo), s'il manque.
    if (model.engine === 'piper' && !piper.isInstalled()) await piper.install((p) => onProgress?.({ ...p, phase: 'engine' }));

    const official = model.engine === 'piper' && model.official;
    const finalDir = official ? storageDir('piper-voices') : path.join(modelsDir(), model.id);
    const root = official ? finalDir : modelsDir();
    fs.mkdirSync(root, { recursive: true });
    try {
      const free = fs.statfsSync(root);
      if (free.bavail * free.bsize < model.size * 1.1) throw new Error('Espace disque insuffisant.');
    } catch (err) {
      if (/insuffisant/.test(err.message)) throw err;
    }
    const tmp = fs.mkdtempSync(path.join(root, '.orbit-voice-'));
    try {
      const files = [...model.files].sort((a, b) => a.size - b.size);
      let done = 0;
      for (const [i, f] of files.entries()) {
        const url = `${HF}${model.repo}/resolve/${model.revision}/${f.path.split('/').map(encodeURIComponent).join('/')}`;
        await download(url, path.join(tmp, f.as), f, (n) => onProgress?.({ phase: 'voice', received: done + n, total: model.size }));
        done += f.size;
        // Les petits fichiers d'abord : une voix incompatible est refusée
        // avant de télécharger ses poids.
        if (i === files.length - 2) validateSmall(model, tmp);
      }
      if (files.length < 2) validateSmall(model, tmp);
      onProgress?.({ phase: 'check' });
      if (model.engine !== 'piper') await checkSession(model, path.join(tmp, 'voice.onnx'));
      if (official) {
        for (const f of files) {
          const dest = path.join(finalDir, f.as);
          if (fs.existsSync(dest)) fs.rmSync(dest, { force: true });
          fs.renameSync(path.join(tmp, f.as), dest);
        }
        fs.rmSync(tmp, { recursive: true, force: true });
      } else {
        const { files: _f, ...manifest } = model;
        fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify({ ...manifest, installedAt: Date.now() }));
        fs.rmSync(finalDir, { recursive: true, force: true });
        fs.renameSync(tmp, finalDir);
      }
    } catch (err) {
      fs.rmSync(tmp, { recursive: true, force: true });
      throw err;
    }
    return { success: true, id: model.id };
  } finally {
    installing = null;
  }
}

export function remove(id) {
  if (!MODEL_ID.test(String(id || ''))) throw new Error('Voix inconnue');
  unload(id);
  if (id === LEGACY_MMS) {
    const dir = storageDir('mms-tts');
    for (const f of ['model.onnx', 'tokens.txt']) fs.rmSync(path.join(dir, f), { force: true });
    return { success: true };
  }
  const dir = path.join(modelsDir(), id);
  if (fs.existsSync(path.join(dir, 'manifest.json'))) {
    fs.rmSync(dir, { recursive: true, force: true });
    return { success: true };
  }
  return piper.removeVoice(id);
}

// ── Synthèse ONNX (MMS, MG-Voca) ─────────────────────────────────────────────
const sessions = new Map(); // id → { session, … } (deux au plus en mémoire)

function unload(id) {
  const s = sessions.get(id);
  if (s) {
    sessions.delete(id);
    s.session.release?.().catch?.(() => {});
  }
}

async function checkSession(model, file) {
  const s = await (await ort()).InferenceSession.create(file);
  const inputs = new Set(s.inputNames);
  await s.release?.();
  const ok = model.engine === 'mgvoca'
    ? ['tokens', 'stress', 'voice', 'speed'].every((n) => inputs.has(n))
    : inputs.has('input_ids') || (inputs.has('x') && inputs.has('x_length'));
  if (!ok) throw new Error('Modèle ONNX d’un format inattendu.');
}

async function loadModel(m) {
  if (sessions.has(m.id)) return sessions.get(m.id);
  const file = path.join(m.dir, m.onnx || 'voice.onnx');
  const session = await (await ort()).InferenceSession.create(file, { intraOpNumThreads: 2 });
  const entry = { session, inputs: new Set(session.inputNames) };
  if (m.engine === 'mms') {
    if (m.format === 'hf') {
      const vocab = readJson(path.join(m.dir, 'vocab.json')) || {};
      const tok = readJson(path.join(m.dir, 'tokenizer_config.json')) || {};
      const cfg = readJson(path.join(m.dir, 'config.json')) || {};
      entry.vocab = new Map(Object.entries(vocab));
      entry.blank = vocab[tok.pad_token] ?? 0;
      entry.addBlank = tok.add_blank !== false;
      entry.lowercase = tok.normalize !== false;
      entry.sampleRate = cfg.sampling_rate || 16000;
    } else {
      entry.vocab = parseTokens(fs.readFileSync(path.join(m.dir, 'tokens.txt'), 'utf8'));
      entry.blank = 0;
      entry.addBlank = true;
      entry.lowercase = true;
      entry.sampleRate = 16000;
    }
  } else {
    const cfg = readJson(path.join(m.dir, 'voice.json')) || {};
    entry.sampleRate = cfg.sample_rate || 24000;
    entry.maxTokens = Math.min(350, Number(cfg.max_tokens) || 350);
  }
  if (sessions.size >= 2) unload(sessions.keys().next().value);
  sessions.set(m.id, entry);
  return entry;
}

const toPcm = (floats) => {
  const out = Buffer.alloc(floats.length * 2);
  for (let i = 0; i < floats.length; i += 1) out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, floats[i])) * 32767), i * 2);
  return out;
};

async function mmsChunk(ortLib, e, text, rate) {
  const ids = mmsTokenize(text, e.vocab, { blank: e.blank, addBlank: e.addBlank, lowercase: e.lowercase });
  if (ids.length < 3) return null;
  const tensor = new ortLib.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]);
  const feeds = {};
  if (e.inputs.has('input_ids')) {
    feeds.input_ids = tensor;
    if (e.inputs.has('attention_mask')) feeds.attention_mask = new ortLib.Tensor('int64', BigInt64Array.from(ids.map(() => 1n)), [1, ids.length]);
  } else {
    feeds.x = tensor;
    feeds.x_length = new ortLib.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]);
    if (e.inputs.has('noise_scale')) feeds.noise_scale = new ortLib.Tensor('float32', new Float32Array([0.667]), [1]);
    if (e.inputs.has('length_scale')) feeds.length_scale = new ortLib.Tensor('float32', new Float32Array([1 / Math.min(2.5, Math.max(0.5, rate))]), [1]);
    if (e.inputs.has('noise_scale_w')) feeds.noise_scale_w = new ortLib.Tensor('float32', new Float32Array([0.8]), [1]);
  }
  const res = await e.session.run(feeds);
  return res[e.session.outputNames[0]].data;
}

// Une phrase MG-Voca. Trop longue : coupée à l'espace la plus proche du milieu.
async function mgChunk(ortLib, e, sentence, speaker, rate) {
  let text = sentence.trim();
  if (!/[.!?…]$/.test(text)) text += '.';
  let p;
  try {
    p = phonemize(text);
  } catch (err) {
    if (err instanceof NothingToPronounce) return null;
    throw err;
  }
  if (p.ids.length > e.maxTokens) {
    const mid = sentence.length / 2;
    const spaces = [...sentence.matchAll(/\s/g)].map((m) => m.index).filter((i) => i > 0 && i < sentence.length - 1);
    if (!spaces.length) throw new Error('Texte trop long pour MG-Voca.');
    const cut = spaces.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a));
    const a = await mgChunk(ortLib, e, sentence.slice(0, cut), speaker, rate);
    const b = await mgChunk(ortLib, e, sentence.slice(cut), speaker, rate);
    if (!a || !b) return a || b;
    const both = new Float32Array(a.length + b.length);
    both.set(a);
    both.set(b, a.length);
    return both;
  }
  const n = p.ids.length;
  const res = await e.session.run({
    tokens: new ortLib.Tensor('int64', BigInt64Array.from(p.ids.map(BigInt)), [1, n]),
    stress: new ortLib.Tensor('int64', BigInt64Array.from(p.stress.map(BigInt)), [1, n]),
    voice: new ortLib.Tensor('int64', BigInt64Array.from([BigInt(speaker === 1 ? 1 : 0)]), [1]),
    speed: new ortLib.Tensor('float32', new Float32Array([Math.min(2, Math.max(0.5, rate))]), [1]),
    pitch_shift: new ortLib.Tensor('float32', new Float32Array([0]), [1]),
    pitch_range: new ortLib.Tensor('float32', new Float32Array([1]), [1]),
  });
  let pcm = res.audio?.data || res[e.session.outputNames[0]].data;
  // Les voix MG-Voca ajoutent parfois près d'une seconde de silence aux bords.
  let first = -1;
  let last = -1;
  for (let i = 0; i < pcm.length; i += 1) {
    if (Math.abs(pcm[i]) > 0.006) {
      if (first < 0) first = i;
      last = i;
    }
  }
  const margin = Math.round(0.1 * e.sampleRate);
  if (first >= 0) pcm = pcm.slice(Math.max(0, first - margin), last + margin + 1);
  let peak = 0;
  for (const v of pcm) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.99) pcm = pcm.map((v) => (v / peak) * 0.99);
  return pcm;
}

// ── Lecture ──────────────────────────────────────────────────────────────────
let currentRun = null; // { stopped }

export function stop() {
  if (currentRun) currentRun.stopped = true;
  currentRun = null;
  piper.stop();
}
export const isSpeaking = () => Boolean(currentRun) || piper.isSpeaking();

export function modelOf(ref) {
  const r = parseVoiceRef(ref);
  if (!r) return null;
  const m = installedModels().find((x) => x.id === r.model);
  return m ? { model: m, speaker: r.speaker ?? 0 } : null;
}

const silence = (rate, seconds) => Buffer.alloc(Math.round(rate * seconds) * 2);

// Synthèse au fil des phrases : `onAudio` reçoit le PCM 16 bits mono de chaque
// morceau dès qu'il est prêt. → { success, error? }
export async function speak(text, { ref, rate = 1, onStart, onAudio, onEnd } = {}) {
  const v = modelOf(ref);
  if (!v) return { success: false, error: 'voice-missing' };
  const { model, speaker } = v;
  if (model.engine === 'piper') {
    stop();
    return piper.speak(text, { voice: model.files, speaker: model.speakers > 1 ? speaker : null, rate, onStart, onAudio, onEnd });
  }
  stop();
  const run = { stopped: false };
  currentRun = run;
  let started = false;
  try {
    const ortLib = await ort();
    const e = await loadModel(model);
    const chunks = splitForSpeech(text, model.engine === 'mms' ? 200 : 260);
    let produced = 0;
    for (const chunk of chunks) {
      if (run.stopped) break;
      const floats = model.engine === 'mms' ? await mmsChunk(ortLib, e, chunk, rate) : await mgChunk(ortLib, e, chunk, speaker, rate);
      if (run.stopped) break;
      if (!floats?.length) continue;
      if (!started) {
        started = true;
        onStart?.({ sampleRate: e.sampleRate });
      }
      onAudio?.(toPcm(floats));
      onAudio?.(silence(e.sampleRate, 0.22));
      produced += 1;
    }
    if (!produced && !run.stopped) return { success: false, error: 'Aucun caractère lisible par cette voix (alphabet attendu différent ?).' };
    return { success: true };
  } catch (err) {
    console.error('[orbit] voix', model.engine, ':', err.message);
    return { success: false, error: String(err.message || err) };
  } finally {
    if (currentRun === run) currentRun = null;
    if (started) onEnd?.();
  }
}

// Tout le texte en mémoire (fichier d'une extension), sans couper la lecture
// en cours. → { pcm, sampleRate }
export async function synthesizeToPcm(text, { ref, rate = 1 } = {}) {
  const v = modelOf(ref);
  if (!v) throw new Error('voice-missing');
  const { model, speaker } = v;
  if (model.engine === 'piper') return piper.synthesizeToPcm(text, { voice: model.files, speaker: model.speakers > 1 ? speaker : null, rate });
  const ortLib = await ort();
  const e = await loadModel(model);
  const parts = [];
  for (const chunk of splitForSpeech(text, model.engine === 'mms' ? 200 : 260)) {
    const floats = model.engine === 'mms' ? await mmsChunk(ortLib, e, chunk, rate) : await mgChunk(ortLib, e, chunk, speaker, rate);
    if (floats?.length) parts.push(toPcm(floats), silence(e.sampleRate, 0.22));
  }
  if (!parts.length) throw new Error('aucun son');
  return { pcm: Buffer.concat(parts), sampleRate: e.sampleRate };
}

// Langue d'une voix installée (choix automatique selon la langue du texte).
export const installedVoiceLangs = () => installedModels().map((m) => ({ ref: m.id, lang: m.lang }));

// Extrait sonore d'une voix du catalogue (avant de la télécharger) : renvoyé
// en data: URL, 3 Mo au plus.
export async function sample(id) {
  const m = readCache().items.find((x) => x.id === id);
  if (!m?.sample) return null;
  const url = `${HF}${m.repo}/resolve/${m.revision}/${m.sample.split('/').map(encodeURIComponent).join('/')}`;
  const res = await net.fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 3 * 1024 * 1024) throw new Error('extrait trop long');
  const type = m.sample.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav';
  return `data:${type};base64,${buf.toString('base64')}`;
}

