// ---------------------------------------------------------------------------
// Jingles voix : un texte dit par la voix d'Orbit, sur un fond musical et des
// effets composés par Onda (Web Audio, rien à télécharger). Joué en direct —
// la voix d'Orbit ne fabrique pas de fichier : Onda lance le fond et l'effet
// d'ouverture, baisse la musique pendant la voix, puis termine par l'effet de
// fin. Idée reprise du Studio voix d'Ondaria.
// ---------------------------------------------------------------------------
import { call } from './host.js';
import { createMusic } from './music.js';
import { voiceArgs } from './store.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Effets ───────────────────────────────────────────────────────────────────
function tone(ctx, out, f, at, length, { type = 'sine', level = 0.18, attack = 0.005 } = {}) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.value = f;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(level, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0005, at + length);
  osc.connect(g).connect(out);
  osc.start(at);
  osc.stop(at + length + 0.05);
}

// Cloche : fondamentale + partiels inharmoniques.
function bell(ctx, out, f, at, level = 0.14) {
  for (const [ratio, l, len] of [[1, 1, 2.4], [2.76, 0.4, 1.4], [5.4, 0.18, 0.8]]) tone(ctx, out, f * ratio, at, len, { level: level * l });
}

function whoosh(ctx, out, at, length = 1.1) {
  const len = Math.ceil(ctx.sampleRate * length);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = 1.2;
  f.frequency.setValueAtTime(300, at);
  f.frequency.exponentialRampToValueAtTime(5000, at + length * 0.7);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(0.35, at + length * 0.6);
  g.gain.linearRampToValueAtTime(0, at + length);
  src.connect(f).connect(g).connect(out);
  src.start(at);
  src.stop(at + length + 0.05);
}

export const FX = {
  whoosh: { label: 'Souffle (whoosh)', seconds: 1.1, play: (ctx, out, at) => whoosh(ctx, out, at) },
  signature: { label: 'Signature (3 notes)', seconds: 1.2, play: (ctx, out, at) => [523.25, 659.25, 783.99].forEach((f, i) => tone(ctx, out, f, at + i * 0.16, 0.9, { type: 'triangle', level: 0.16 })) },
  carillon: { label: 'Carillon', seconds: 2.2, play: (ctx, out, at) => [783.99, 659.25, 587.33, 392].forEach((f, i) => bell(ctx, out, f, at + i * 0.42, 0.1)) },
  ding: { label: 'Ding', seconds: 1.4, play: (ctx, out, at) => bell(ctx, out, 1046.5, at, 0.14) },
};

export const BEDS = { lofi: 'Douce (lo-fi)', piano: 'Piano', ambient: 'Nappe (ambient)' };

async function playFx(name, volume) {
  const fx = FX[name];
  if (!fx) return;
  const ctx = new AudioContext();
  await ctx.resume();
  const out = ctx.createGain();
  out.gain.value = Math.max(0, Math.min(1, volume));
  out.connect(ctx.destination);
  fx.play(ctx, out, ctx.currentTime + 0.03);
  await wait(fx.seconds * 1000);
  setTimeout(() => ctx.close(), 1500);
}

// Joue un jingle voix. → { done: Promise, stop() }
export function performVoiceJingle(def, text, { volume = 0.8 } = {}) {
  let stopped = false;
  let bed = null;
  const done = (async () => {
    if (def.bed && BEDS[def.bed]) {
      bed = createMusic({ volume: volume * 0.55, style: def.bed });
      await bed.start();
    }
    if (def.fxStart) await playFx(def.fxStart, volume);
    if (stopped) return;
    await wait((def.pre || 0) * 1000);
    if (stopped) return;
    bed?.setVolume(volume * 0.18);
    await call('tts', 'speak', { text, ...voiceArgs('jingle', def.voice) });
    if (stopped) return;
    bed?.setVolume(volume * 0.55);
    const end = def.fxEnd ? playFx(def.fxEnd, volume) : null;
    await wait((def.post || 0) * 1000);
    await end;
  })().finally(() => {
    bed?.stop(1.2);
    bed = null;
  });
  return {
    done,
    stop() {
      stopped = true;
      call('tts', 'stop');
      bed?.stop(0.4);
      bed = null;
    },
  };
}
