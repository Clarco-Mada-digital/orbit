// ---------------------------------------------------------------------------
// Musique d'enchaînement composée par Onda (Web Audio, rien à télécharger,
// libre de droits) : accords doux, arpège léger, un souffle de vinyle. Trois
// styles : 'lofi', 'piano', 'ambient'. Variantes infinies (tonalité, grille et
// rythme tirés au hasard).
// ---------------------------------------------------------------------------
const PROGRESSIONS = [
  [[2, 'm7'], [5, '7'], [1, 'maj7'], [6, 'm7']],
  [[1, 'maj7'], [6, 'm7'], [4, 'maj7'], [5, '7']],
  [[6, 'm7'], [4, 'maj7'], [1, 'maj7'], [5, 'sus']],
  [[1, 'maj7'], [3, 'm7'], [4, 'maj7'], [4, 'm6']],
];
const SCALE = [0, 2, 4, 5, 7, 9, 11];
const SHAPES = { maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], 7: [0, 4, 7, 10], sus: [0, 5, 7, 10], m6: [0, 3, 7, 9] };
const freq = (midi) => 440 * 2 ** ((midi - 69) / 12);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

// Le compositeur : écrit dans un contexte audio donné (en direct, ou hors
// ligne pour fabriquer un fichier). `out` : nœud de sortie.
export function composer(ctx, out, style = pick(['lofi', 'piano', 'ambient'])) {
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = style === 'ambient' ? 2400 : 3200;
  tone.connect(out);

  const root = 48 + Math.floor(Math.random() * 7); // C3…F#3
  const prog = pick(PROGRESSIONS);
  const bar = style === 'ambient' ? 8 : 60 / (68 + Math.random() * 14) * 4;
  let step = 0;

  function chordNotes([degree, shape]) {
    const base = root + SCALE[(degree - 1) % 7];
    return SHAPES[shape].map((i) => base + i);
  }

  function pad(notes, at, length) {
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = style === 'lofi' ? 'triangle' : 'sine';
      osc.frequency.value = freq(n);
      osc.detune.value = (Math.random() - 0.5) * 10;
      const level = style === 'ambient' ? 0.06 : 0.035;
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(level, at + (style === 'ambient' ? length * 0.4 : 0.08));
      g.gain.setTargetAtTime(0, at + length * 0.85, style === 'ambient' ? 1.2 : 0.4);
      osc.connect(g).connect(tone);
      osc.start(at);
      osc.stop(at + length + 4);
    }
  }

  function pluck(n, at) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq(n);
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.07, at + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0008, at + 1.6);
    osc.connect(g).connect(tone);
    osc.start(at);
    osc.stop(at + 1.8);
  }

  function vinyl(at = ctx.currentTime, until = null) {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = Math.random() < 0.0008 ? (Math.random() - 0.5) * 0.6 : (Math.random() - 0.5) * 0.02;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = ctx.createGain();
    g.gain.value = 0.25;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 2500;
    src.connect(f).connect(g).connect(out);
    src.start(at);
    if (until) src.stop(until);
    return src;
  }

  function scheduleBar(at) {
    const notes = chordNotes(prog[step % prog.length]);
    if (style !== 'piano') pad(notes, at, bar);
    if (style !== 'ambient') {
      const beats = 8;
      for (let i = 0; i < beats; i += 1) {
        if (Math.random() < (style === 'piano' ? 0.55 : 0.4)) pluck(pick(notes) + 12 + (Math.random() < 0.3 ? 12 : 0), at + (bar / beats) * i + Math.random() * 0.03);
      }
    } else if (Math.random() < 0.5) pluck(pick(notes) + 24, at + bar * Math.random());
    step += 1;
  }

  return { style, bar, scheduleBar, vinyl };
}

// Tout un fond, d'avance, dans un contexte hors ligne (fichier).
export function renderBed(ctx, out, style, seconds) {
  const c = composer(ctx, out, style);
  // Ambient : des mesures longues — on démarre une mesure plus tôt.
  for (let at = style === 'ambient' ? -c.bar / 2 : 0; at < seconds; at += c.bar) c.scheduleBar(Math.max(0, at));
  if (style === 'lofi') c.vinyl(0, seconds);
}

export function createMusic({ volume = 0.6, style = pick(['lofi', 'piano', 'ambient']) } = {}) {
  const ctx = new AudioContext();
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  const c = composer(ctx, master, style);
  let timer = null;
  let noise = null;

  return {
    style: c.style,
    async start() {
      await ctx.resume();
      if (c.style === 'lofi') noise = c.vinyl();
      c.scheduleBar(ctx.currentTime + 0.1);
      timer = setInterval(() => c.scheduleBar(ctx.currentTime + 0.1), c.bar * 1000);
      master.gain.setTargetAtTime(volume, ctx.currentTime, 1.2);
    },
    setVolume(v) {
      master.gain.setTargetAtTime(Math.max(0, Math.min(1, v)), ctx.currentTime, 0.3);
    },
    stop(fade = 1) {
      clearInterval(timer);
      master.gain.setTargetAtTime(0, ctx.currentTime, Math.max(0.05, fade / 3));
      setTimeout(() => {
        try {
          noise?.stop();
        } catch {
          /* déjà arrêté */
        }
        ctx.close();
      }, fade * 1000 + 400);
    },
  };
}
