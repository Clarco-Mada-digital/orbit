// ---------------------------------------------------------------------------
// ElevenLabs — synthèse vocale dans le NUAGE (API payante, clé personnelle)
//
// Choix volontaire de l'utilisateur, jamais un défaut : le texte lu part chez
// ElevenLabs. La clé d'API est chiffrée par le trousseau du système
// (secure-store.js), comme les clés des fournisseurs d'IA ; elle ne quitte
// jamais le processus principal (l'interface ne reçoit que « une clé est
// enregistrée »).
//
// Le son est demandé en PCM 16 bits 22 050 Hz (`pcm_22050`, permis sans
// abonnement Pro) et rejoué par le même lecteur que Piper : volume d'Orbit,
// arrêt immédiat, fin de lecture exacte.
//
// API (vérifiée sur la documentation, déc. 2026) :
//   POST /v1/text-to-speech/{voice_id}/stream?output_format=pcm_22050
//   GET  /v2/voices            (voix du compte, paginées)
//   GET  /v1/models            (modèles capables de lire un texte)
//   GET  /v1/user/subscription (caractères consommés / autorisés)
// ---------------------------------------------------------------------------
import { app, net } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import * as secureStore from './secure-store.js';

const API = 'https://api.elevenlabs.io';
const SAMPLE_RATE = 22050;
export const DEFAULT_MODEL = 'eleven_multilingual_v2';
const MAX_KEY = 200;
const MAX_TEXT = 5000; // une requête raisonnable ; les longues pages sont découpées

let cachedKey = null; // clé déchiffrée, gardée en mémoire après le premier usage
let current = null; // { controller } — lecture en cours

const keyFile = () => path.join(app.getPath('userData'), 'elevenlabs.enc');

// --- Clé d'API ------------------------------------------------------------------
async function readKey() {
  if (cachedKey !== null) return cachedKey;
  try {
    const buf = fs.readFileSync(keyFile());
    cachedKey = (await secureStore.isAvailable()) ? String(await secureStore.decrypt(buf)) : '';
  } catch {
    cachedKey = '';
  }
  return cachedKey;
}

export async function hasKey() {
  return Boolean(await readKey());
}

export async function setKey(key) {
  const value = String(key || '').trim();
  if (!value || value.length > MAX_KEY || /\s/.test(value)) return { success: false, error: 'invalid-key' };
  if (!(await secureStore.isAvailable())) return { success: false, error: 'secure-storage-unavailable' };
  // Une clé n'est enregistrée qu'après avoir été acceptée par ElevenLabs.
  const check = await apiGet('/v1/user/subscription', value);
  if (!check.ok) return { success: false, error: check.error };
  const tmp = `${keyFile()}.tmp`;
  fs.writeFileSync(tmp, await secureStore.encrypt(value), { mode: 0o600 });
  fs.renameSync(tmp, keyFile());
  cachedKey = value;
  return { success: true, usage: usageOf(check.data) };
}

export function clearKey() {
  cachedKey = '';
  fs.rmSync(keyFile(), { force: true });
  return { success: true };
}

// --- Appels -------------------------------------------------------------------
function errorOf(status) {
  if (status === 401) return 'invalid-key';
  if (status === 402 || status === 429) return 'quota';
  return `http-${status}`;
}

async function apiGet(pathname, key) {
  try {
    const res = await net.fetch(`${API}${pathname}`, { headers: { 'xi-api-key': key, accept: 'application/json' } });
    if (!res.ok) return { ok: false, error: errorOf(res.status) };
    return { ok: true, data: await res.json() };
  } catch (err) {
    return { ok: false, error: `network: ${String(err.message || err).slice(0, 120)}` };
  }
}

function usageOf(sub) {
  return {
    used: Number(sub?.character_count) || 0,
    limit: Number(sub?.character_limit) || 0,
    resetAt: Number(sub?.next_character_count_reset_unix) || 0,
    tier: String(sub?.tier || ''),
  };
}

// État pour les réglages : clé présente, voix du compte, modèles, consommation.
// Aucun appel réseau sans clé.
export async function getState() {
  const key = await readKey();
  if (!key) return { configured: false, voices: [], models: [], usage: null };
  const [voices, models, sub] = await Promise.all([listVoices(key), listModels(key), apiGet('/v1/user/subscription', key)]);
  return {
    configured: true,
    voices: voices.list,
    models,
    usage: sub.ok ? usageOf(sub.data) : null,
    error: voices.error || (sub.ok ? '' : sub.error),
  };
}

async function listVoices(key) {
  const list = [];
  let token = '';
  for (let page = 0; page < 10; page += 1) {
    const qs = new URLSearchParams({ page_size: '100', sort: 'name', sort_direction: 'asc' });
    if (token) qs.set('next_page_token', token);
    const res = await apiGet(`/v2/voices?${qs}`, key);
    if (!res.ok) return { list, error: res.error };
    for (const v of res.data?.voices || []) {
      if (!v?.voice_id) continue;
      const labels = v.labels && typeof v.labels === 'object' ? v.labels : {};
      list.push({
        id: String(v.voice_id),
        name: String(v.name || v.voice_id).slice(0, 80),
        detail: [labels.language, labels.accent, labels.gender, labels.age].filter(Boolean).join(' · ').slice(0, 80),
        preview: typeof v.preview_url === 'string' ? v.preview_url : '',
      });
    }
    if (!res.data?.has_more || !res.data?.next_page_token) break;
    token = String(res.data.next_page_token);
  }
  return { list, error: '' };
}

async function listModels(key) {
  const res = await apiGet('/v1/models', key);
  if (!res.ok || !Array.isArray(res.data)) return [{ id: DEFAULT_MODEL, name: 'Eleven Multilingual v2' }];
  return res.data
    .filter((m) => m?.model_id && m.can_do_text_to_speech !== false)
    .map((m) => ({ id: String(m.model_id), name: String(m.name || m.model_id).slice(0, 80) }));
}

// --- Synthèse -------------------------------------------------------------------
// ElevenLabs accepte une vitesse autour de 1 ; on reste dans une plage sûre.
const speedOf = (rate) => Math.min(1.2, Math.max(0.7, Number(rate) || 1));

async function request(text, { voiceId, modelId, rate, signal }) {
  const key = await readKey();
  if (!key) return { error: 'no-key' };
  if (!voiceId) return { error: 'no-voice' };
  const url = `${API}/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=pcm_${SAMPLE_RATE}`;
  const res = await net.fetch(url, {
    method: 'POST',
    signal,
    headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/pcm' },
    body: JSON.stringify({
      text: String(text).slice(0, MAX_TEXT),
      model_id: modelId || DEFAULT_MODEL,
      voice_settings: { speed: speedOf(rate) },
    }),
  });
  if (!res.ok) return { error: errorOf(res.status) };
  return { res };
}

// Découpe un long texte en morceaux d'au plus MAX_TEXT caractères, sur les fins
// de phrase quand c'est possible.
export function splitText(text, max = MAX_TEXT) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const parts = [];
  let rest = clean;
  while (rest.length > max) {
    const slice = rest.slice(0, max);
    const cut = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
    const at = cut > max * 0.5 ? cut + 1 : slice.lastIndexOf(' ') > 0 ? slice.lastIndexOf(' ') : max;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

export function stop() {
  if (current) {
    try {
      current.controller.abort();
    } catch {
      /* déjà fini */
    }
    current = null;
  }
}

export function isSpeaking() {
  return Boolean(current);
}

// Lecture en flux : le son arrive pendant que ElevenLabs le fabrique.
// Même contrat que piper.speak : rend tout de suite { success }, puis
// onStart / onAudio (PCM 16 bits) / onEnd.
export async function speak(text, { voiceId, modelId, rate = 1, onStart, onAudio, onEnd } = {}) {
  stop();
  const entry = { controller: new AbortController() };
  current = entry;
  const parts = splitText(text);
  if (!parts.length) {
    current = null;
    return { success: false, error: 'empty' };
  }
  // Première requête attendue : une clé refusée ou un quota épuisé se signale
  // tout de suite (repli sur la voix du système).
  const first = await request(parts[0], { voiceId, modelId, rate, signal: entry.controller.signal }).catch((err) => ({
    error: `network: ${String(err.message || err).slice(0, 120)}`,
  }));
  if (first.error) {
    if (current === entry) current = null;
    return { success: false, error: first.error };
  }
  onStart?.({ sampleRate: SAMPLE_RATE });
  (async () => {
    try {
      let response = first.res;
      for (let i = 0; i < parts.length && current === entry; i += 1) {
        if (i > 0) {
          const next = await request(parts[i], { voiceId, modelId, rate, signal: entry.controller.signal });
          if (next.error) break;
          response = next.res;
        }
        await pump(response, entry, onAudio);
      }
    } catch {
      /* arrêt ou coupure réseau : on conclut */
    } finally {
      if (current === entry) current = null;
      onEnd?.();
    }
  })();
  return { success: true };
}

// Relaie le flux PCM en morceaux d'un nombre PAIR d'octets : le lecteur lit
// des échantillons de 16 bits, un octet orphelin décalerait tout le reste.
async function pump(res, entry, onAudio) {
  const reader = res.body.getReader();
  let carry = null;
  while (current === entry) {
    const { done, value } = await reader.read();
    if (done) break;
    let buf = Buffer.from(value);
    if (carry) {
      buf = Buffer.concat([carry, buf]);
      carry = null;
    }
    if (buf.length % 2) {
      carry = buf.subarray(buf.length - 1);
      buf = buf.subarray(0, buf.length - 1);
    }
    if (buf.length) onAudio?.(buf);
  }
  try {
    reader.cancel();
  } catch {
    /* déjà fermé */
  }
}

// Synthèse complète en mémoire (fichiers WAV des extensions).
export async function synthesizeToPcm(text, { voiceId, modelId, rate = 1 } = {}) {
  const chunks = [];
  for (const part of splitText(text)) {
    const { res, error } = await request(part, { voiceId, modelId, rate });
    if (error) throw new Error(error);
    chunks.push(Buffer.from(await res.arrayBuffer()));
  }
  let pcm = Buffer.concat(chunks);
  if (pcm.length % 2) pcm = pcm.subarray(0, pcm.length - 1);
  return { pcm, sampleRate: SAMPLE_RATE };
}
