// ---------------------------------------------------------------------------
// Studio voix (idée reprise d'Ondaria) : une source « Voix » devient un VRAI
// fichier audio. La voix d'Orbit dit le texte dans un fichier (tts.render),
// Onda la pose sur un fond et des effets composés hors ligne (Web Audio), au
// centième de seconde, puis enregistre le mixage (files.write). Le fichier
// passe ensuite comme n'importe quel jingle.
// ---------------------------------------------------------------------------
import { call } from './host.js';
import { renderBed } from './music.js';
import { FX } from './voice.js';
import { encodeWav } from './lib.js';
import { voiceArgs } from './store.js';

const RATE = 44100;

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// → { ok, file, size, duration, engine } | { ok: false, error, unsupported? }
export async function renderVoiceFile(spec, text, name) {
  const raw = `${name}-voix`;
  const said = await call('tts', 'render', { text, name: raw, ...voiceArgs('jingle', spec.voice) });
  if (!said.ok) {
    const unsupported = /unsupported|inconnu|unknown|not allowed|non autorisé/i.test(String(said.error || ''));
    return { ok: false, error: unsupported ? 'Orbit 1.25.5 ou plus récent est nécessaire pour fabriquer le fichier' : said.error, unsupported };
  }
  try {
    const url = await call('files', 'url', { file: said.file });
    const bytes = await (await fetch(url.url)).arrayBuffer();
    const voice = await new OfflineAudioContext(1, RATE, RATE).decodeAudioData(bytes);

    const fxIn = FX[spec.fxStart];
    const fxOut = FX[spec.fxEnd];
    const voiceAt = (fxIn ? fxIn.seconds * 0.7 : 0) + spec.pre + (spec.bed ? 0.4 : 0);
    const voiceEnd = voiceAt + voice.duration;
    const fxOutAt = voiceEnd + 0.15;
    const total = Math.min(120, Math.max(voiceEnd + spec.post, fxOut ? fxOutAt + fxOut.seconds : 0) + (spec.bed ? 0.8 : 0.2));

    const ctx = new OfflineAudioContext(2, Math.ceil(total * RATE), RATE);
    const master = ctx.createGain();
    master.connect(ctx.destination);

    if (spec.bed) {
      const bed = ctx.createGain();
      const level = (spec.bedLevel / 100) * 1.6;
      const low = level * (spec.duck / 100);
      const g = bed.gain;
      g.setValueAtTime(0, 0);
      g.linearRampToValueAtTime(level, 0.8);
      g.setValueAtTime(level, Math.max(0.8, voiceAt - 0.35));
      g.linearRampToValueAtTime(low, Math.max(0.9, voiceAt - 0.05));
      g.setValueAtTime(low, voiceEnd);
      g.linearRampToValueAtTime(level, voiceEnd + 0.5);
      g.setValueAtTime(level, Math.max(voiceEnd + 0.5, total - 1.4));
      g.linearRampToValueAtTime(0, total);
      bed.connect(master);
      renderBed(ctx, bed, spec.bed, total);
    }
    if (fxIn) fxIn.play(ctx, master, 0.02);
    if (fxOut) fxOut.play(ctx, master, fxOutAt);
    const src = ctx.createBufferSource();
    src.buffer = voice;
    const vg = ctx.createGain();
    vg.gain.value = 1;
    src.connect(vg).connect(master);
    src.start(voiceAt);

    const out = await ctx.startRendering();
    const channels = [out.getChannelData(0), out.getChannelData(1)];
    // Crête ramenée à -1 dB : ni saturation ni jingle trop faible.
    let peak = 0;
    for (const c of channels) for (let i = 0; i < c.length; i += 1) peak = Math.max(peak, Math.abs(c[i]));
    if (peak > 0) {
      const k = 0.89 / peak;
      for (const c of channels) for (let i = 0; i < c.length; i += 1) c[i] *= k;
    }
    const wav = encodeWav(channels, RATE);
    const res = await call('files', 'write', { name, ext: 'wav', data: toBase64(wav) });
    if (!res.ok) return { ok: false, error: res.error };
    return { ok: true, file: res.file, size: res.size, duration: Math.round(total), engine: said.engine };
  } finally {
    call('files', 'remove', { file: said.file });
  }
}
