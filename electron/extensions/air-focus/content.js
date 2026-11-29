// Air Focus — extension Orbit
// Boosts binauraux, sons d'ambiance et musique synthétisés localement, pauses
// guidées (respiration, nuque, méditation, scan corporel), jauge d'énergie et
// statistiques. Inspiré des fonctions « Boosts » et « Take a Break » d'Opera
// Air, sans minuteur Pomodoro (Orbit en a déjà un).
//
// Toute l'interface vit dans un Shadow DOM : aucun style du site ne la
// déforme, et elle ne fuit pas dans la page. Aucune requête réseau, aucun
// fichier audio : les sons sont calculés par la Web Audio API.
// ---------------------------------------------------------------------------

(() => {
  'use strict';

  if (window.top !== window.self) return;

  const LIB = globalThis.AirFocus;
  if (!LIB) {
    console.warn('[air-focus] lib.js n’a pas été chargé');
    return;
  }
  if (document.getElementById('airfocus-host')) return;

  const OWNER = `af-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const KEYS = {
    config: 'airFocus.config',
    stats: 'airFocus.stats',
    usage: 'airFocus.usage',
    play: 'airFocus.play',
  };

  const DEFAULTS = LIB.DEFAULTS;
  const cfg = LIB.normalizeConfig(null);
  let stats = LIB.emptyStats();
  const usage = { seconds: 0, day: LIB.dayKey(), updatedAt: 0 };
  const playback = {
    playing: false,
    boostId: DEFAULTS.lastBoost,
    owner: null,
    startedAt: 0,
    endAt: 0,
    timerMin: 15,
    ambient: DEFAULTS.lastAmbient,
    music: DEFAULTS.lastMusic,
    hz: LIB.boostById(DEFAULTS.lastBoost).hz,
  };
  const state = {
    view: 'boosts',
    filter: 'all',
    panelOpen: false,
    audioLoading: false,
    session: null,
    remindShown: false,
    miniVisible: false,
    writingPlay: false,
    writingConfig: false,
    focusTicks: 0,
  };
  let lastInteraction = Date.now();
  let usageTimer = null;
  let playRequest = 0;

  // ── Stockage ──────────────────────────────────────────────────────────────
  function storageGet(keys, done) {
    try {
      if (!chrome?.storage?.local) return done({});
      chrome.storage.local.get(keys, (res) => {
        if (chrome.runtime?.lastError) return done({});
        done(res || {});
      });
    } catch {
      done({});
    }
  }

  function storageSet(key, value) {
    try {
      chrome?.storage?.local?.set({ [key]: value });
    } catch {
      /* stockage indisponible : l'extension continue en mémoire */
    }
  }

  function saveConfig() {
    state.writingConfig = true;
    storageSet(KEYS.config, cfg);
    setTimeout(() => {
      state.writingConfig = false;
    }, 160);
  }
  function saveStats() {
    storageSet(KEYS.stats, stats);
  }
  function saveUsage() {
    usage.updatedAt = Date.now();
    storageSet(KEYS.usage, usage);
  }
  function savePlayback() {
    state.writingPlay = true;
    storageSet(KEYS.play, playback);
    setTimeout(() => {
      state.writingPlay = false;
    }, 120);
  }

  // ── Petits outils ─────────────────────────────────────────────────────────
  const dayKey = () => LIB.dayKey();
  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));

  function currentBoost() {
    return LIB.boostById(playback.boostId);
  }

  function bandOf(boost) {
    return LIB.BANDS[boost?.band] || LIB.BANDS.alpha;
  }

  function ambientLabel(id) {
    return (LIB.AMBIENCES.find((item) => item.id === id) || LIB.AMBIENCES[0]).label;
  }

  function musicLabel(id) {
    return (LIB.MUSIC_TRACKS.find((item) => item.id === id) || LIB.MUSIC_TRACKS[3]).label;
  }

  function customHz() {
    return Number(cfg.customHz) || currentBoost().hz;
  }

  // ── Icônes ────────────────────────────────────────────────────────────────
  const I = {
    waves:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 12c2.2-4 3.8-4 6 0s3.8 4 6 0 3.8-4 6 0"/><path d="M2 17c2.2-4 3.8-4 6 0s3.8 4 6 0 3.8-4 6 0" opacity=".55"/><path d="M2 7C4.2 3 5.8 3 8 7s3.8 4 6 0 3.8-4 6 0" opacity=".35"/></svg>',
    wind:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 8h10a3 3 0 1 0-3-3"/><path d="M3 16h13a3 3 0 1 1-3 3"/><path d="M3 12h18"/></svg>',
    chart:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    sliders:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="2" fill="currentColor" stroke="none"/><circle cx="7" cy="18" r="2" fill="currentColor" stroke="none"/></svg>',
    play:
      '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.87l10-6.5a1 1 0 0 0 0-1.74l-10-6.5A1 1 0 0 0 8 5.5Z"/></svg>',
    pause:
      '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    minus:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 12h12"/></svg>',
    clock:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    volume:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 10v4h3l4 3V7L7 10H4Z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/></svg>',
    arrow:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    check:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 13l4 4L19 7"/></svg>',
    refresh:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
    download:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3v12M7 10l5 5 5-5M4 20h16"/></svg>',
    trash:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
    headphones:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="2.5" y="13" width="4" height="7" rx="1.6"/><rect x="17.5" y="13" width="4" height="7" rx="1.6"/></svg>',
    info:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/></svg>',
    battery:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="2" y="8" width="17" height="8" rx="2.5"/><path d="M22 11v2"/></svg>',
    back:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>',
    sparkles:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z"/><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z"/></svg>',
  };

  // ── Moteur audio ──────────────────────────────────────────────────────────
  const audio = {
    ctx: null,
    master: null,
    playGain: null,
    layers: {},
    bin: [],
    binGains: [],
    loops: [],
    buffers: new Map(),
    token: 0,

    ensure() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      // Un limiteur en bout de chaîne : même avec tous les curseurs à 100 %,
      // les trois couches additionnées ne peuvent pas écrêter (le son devenait
      // dur et « bruyant » bien avant le maximum).
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -8;
      this.limiter.knee.value = 6;
      this.limiter.ratio.value = 12;
      this.limiter.attack.value = 0.004;
      this.limiter.release.value = 0.25;
      this.limiter.connect(this.ctx.destination);
      this.master = this.ctx.createGain();
      this.master.gain.value = cfg.masterVolume;
      this.master.connect(this.limiter);
      this.playGain = this.ctx.createGain();
      this.playGain.gain.value = 1;
      this.playGain.connect(this.master);
      for (const key of ['binaural', 'ambient', 'music']) {
        const gain = this.ctx.createGain();
        gain.gain.value = cfg.levels[key] ?? 0.4;
        gain.connect(this.playGain);
        this.layers[key] = gain;
      }
      // Un seul bus stéréo pour les battements : recréé à chaque titre, il
      // laisserait des nœuds silencieux connectés à chaque changement de Boost.
      this.binBus = this.ctx.createChannelMerger(2);
      this.binBus.connect(this.layers.binaural);
    },

    setLevels() {
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      for (const key of ['binaural', 'ambient', 'music']) {
        this.layers[key].gain.cancelScheduledValues(now);
        this.layers[key].gain.setTargetAtTime(cfg.levels[key] ?? 0.4, now, 0.08);
      }
      this.master.gain.setTargetAtTime(cfg.masterVolume, now, 0.08);
    },

    stopBinaural(fade = 0.25) {
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const oscillators = this.bin;
      for (const gain of this.binGains) {
        try {
          gain.gain.cancelScheduledValues(now);
          gain.gain.setValueAtTime(gain.gain.value, now);
          gain.gain.linearRampToValueAtTime(0, now + fade);
        } catch {
          /* ignore */
        }
      }
      for (const node of oscillators) {
        try {
          node.stop(now + fade + 0.02);
        } catch {
          /* déjà arrêté */
        }
      }
      this.bin = [];
      this.binGains = [];
    },

    stopNodes(fade = 0.45) {
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const all = [...this.loops];
      this.loops = [];
      this.stopBinaural(fade);
      this.playGain.gain.cancelScheduledValues(now);
      this.playGain.gain.setValueAtTime(this.playGain.gain.value, now);
      this.playGain.gain.linearRampToValueAtTime(0, now + fade);
      for (const node of all) {
        try {
          node.stop(now + fade + 0.05);
        } catch {
          /* déjà arrêté */
        }
      }
    },

    async start(conf) {
      this.ensure();
      if (!this.ctx) return false;
      await this.ctx.resume();
      this.stopNodes(0.2);
      this.token += 1;
      const token = this.token;
      this.playGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.playGain.gain.setValueAtTime(0, this.ctx.currentTime);
      this.playGain.gain.linearRampToValueAtTime(1, this.ctx.currentTime + 1.2);
      this.startBinaural(conf.hz);
      await Promise.all([
        this.startLoop('ambient', conf.ambient, 8, token),
        this.startLoop('music', conf.music, 16, token),
      ]);
      return token === this.token;
    },

    startBinaural(hz) {
      if (!this.ctx) return;
      this.stopBinaural(0.2);
      // Le bourdon porteur était à 0.32 : sur des enceintes, un sinus à 200 Hz
      // dominait toute la musique et sonnait comme un bruit sourd. Il reste
      // audible au casque, mais en arrière-plan.
      const base = 200;
      const gainLevel = 0.09;
      const offset = Number(hz) / 2;
      const merger = this.binBus;
      const fade = this.ctx.currentTime + 1.5;
      [
        { freq: base - offset, channel: 0 },
        { freq: base + offset, channel: 1 },
      ].forEach(({ freq, channel }) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = Math.max(20, freq);
        gain.gain.value = 0;
        gain.gain.linearRampToValueAtTime(gainLevel, fade);
        osc.connect(gain);
        gain.connect(merger, 0, channel);
        osc.start();
        this.bin.push(osc);
        this.binGains.push(gain);
      });
    },

    async startLoop(kind, id, seconds, token) {
      if (!this.ctx || !id || id === 'none') return;
      try {
        const buffer = await getLoop(kind, id, seconds, this.ctx.sampleRate);
        if (!buffer || token !== this.token) return;
        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.connect(this.layers[kind]);
        source.start();
        this.loops.push(source);
      } catch (err) {
        console.warn('[air-focus] boucle audio indisponible', err);
      }
    },

    suspend() {
      try {
        this.ctx?.suspend();
      } catch {
        /* ignore */
      }
    },

    resume() {
      try {
        this.ctx?.resume();
      } catch {
        /* ignore */
      }
    },
  };

  // ── Synthèse des boucles (aucun fichier audio) ────────────────────────────
  const RND = (min, max) => min + Math.random() * (max - min);

  function noiseBuffer(ctx, seconds, color) {
    const frames = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < frames; i += 1) {
      const white = Math.random() * 2 - 1;
      if (color === 'brown') {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      } else if (color === 'pink') {
        b0 = 0.99765 * b0 + white * 0.099046;
        b1 = 0.963 * b1 + white * 0.2965164;
        b2 = 0.57 * b2 + white * 1.0526913;
        data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.12;
      } else {
        data[i] = white * 0.55;
      }
    }
    return buffer;
  }

  function addNoise(ctx, seconds, color, level, filter) {
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer(ctx, seconds, color);
    source.loop = true;
    let node = source;
    if (filter) {
      const biquad = ctx.createBiquadFilter();
      biquad.type = filter.type;
      biquad.frequency.value = filter.freq;
      if (filter.q) biquad.Q.value = filter.q;
      node.connect(biquad);
      node = biquad;
    }
    const gain = ctx.createGain();
    gain.gain.value = level;
    node.connect(gain);
    gain.connect(ctx.destination);
    source.start(0);
    return gain;
  }

  function blip(ctx, at, freq, seconds, level, type = 'sine') {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(level, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(at);
    osc.stop(at + seconds + 0.05);
  }

  function crackle(ctx, at, level) {
    const source = ctx.createBufferSource();
    const length = Math.floor(ctx.sampleRate * 0.16);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 6);
    }
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = level;
    source.connect(gain);
    gain.connect(ctx.destination);
    source.start(at);
  }

  function buildAmbience(ctx, id, seconds) {
    if (id === 'rain') {
      addNoise(ctx, seconds, 'white', 0.22, { type: 'highpass', freq: 900 });
      addNoise(ctx, seconds, 'brown', 0.3, { type: 'lowpass', freq: 520 });
      for (let i = 0; i < seconds * 3; i += 1) {
        blip(ctx, RND(0, seconds), RND(1400, 3200), 0.06, RND(0.01, 0.03));
      }
    } else if (id === 'forest') {
      addNoise(ctx, seconds, 'pink', 0.16, { type: 'bandpass', freq: 1400, q: 0.7 });
      addNoise(ctx, seconds, 'brown', 0.14, { type: 'lowpass', freq: 380 });
      for (let i = 0; i < seconds * 0.8; i += 1) {
        const at = RND(0, seconds);
        const base = RND(1900, 3000);
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(base, at);
        osc.frequency.exponentialRampToValueAtTime(base * RND(1.1, 1.5), at + 0.09);
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.035, at + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.3);
      }
    } else if (id === 'ocean') {
      const swell = addNoise(ctx, seconds, 'brown', 0.45, { type: 'lowpass', freq: 620 });
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = 0.08;
      depth.gain.value = 0.22;
      lfo.connect(depth);
      depth.connect(swell.gain);
      lfo.start(0);
      addNoise(ctx, seconds, 'white', 0.05, { type: 'highpass', freq: 1800 });
    } else if (id === 'fire') {
      addNoise(ctx, seconds, 'brown', 0.4, { type: 'lowpass', freq: 320 });
      for (let t = 0.2; t < seconds; t += RND(0.12, 0.6)) {
        crackle(ctx, t, RND(0.03, 0.12));
      }
    } else if (id === 'night') {
      addNoise(ctx, seconds, 'brown', 0.22, { type: 'lowpass', freq: 240 });
      for (let t = 0.4; t < seconds; t += RND(0.8, 1.6)) {
        for (let pulse = 0; pulse < 3; pulse += 1) {
          blip(ctx, t + pulse * 0.075, 4200, 0.035, 0.018, 'square');
        }
      }
    } else if (id === 'cafe') {
      const murmur = addNoise(ctx, seconds, 'pink', 0.28, { type: 'bandpass', freq: 780, q: 0.8 });
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = 0.17;
      depth.gain.value = 0.09;
      lfo.connect(depth);
      depth.connect(murmur.gain);
      lfo.start(0);
      addNoise(ctx, seconds, 'brown', 0.1, { type: 'lowpass', freq: 260 });
    } else if (id === 'brown') {
      addNoise(ctx, seconds, 'brown', 0.5, { type: 'lowpass', freq: 1600 });
    }
  }

  const midiToHz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
  const PROGRESSION = [
    [57, 60, 64, 67],
    [53, 57, 60, 64],
    [48, 52, 55, 59],
    [55, 59, 62, 65],
  ];

  function padNote(ctx, at, duration, midi, level, type) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    osc.type = type;
    osc.frequency.value = midiToHz(midi);
    filter.type = 'lowpass';
    filter.frequency.value = 1500;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(level, at + Math.min(1.4, duration * 0.35));
    gain.gain.setValueAtTime(level, at + duration * 0.62);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(at);
    osc.stop(at + duration + 0.05);
  }

  function buildMusic(ctx, id, seconds) {
    const chordDur = seconds / PROGRESSION.length;
    const isPiano = id === 'piano';
    const isAmbient = id === 'ambient';

    PROGRESSION.forEach((chord, index) => {
      const at = index * chordDur;
      chord.forEach((midi, noteIndex) => {
        padNote(
          ctx,
          at,
          chordDur * (isAmbient ? 1.05 : 0.95),
          midi,
          isAmbient ? 0.055 : 0.04,
          isPiano ? 'triangle' : 'sine',
        );
        if (!isAmbient) {
          padNote(ctx, at + 0.04, chordDur * 0.9, midi + 12, 0.012, 'sine');
        }
        if (isPiano && noteIndex === 0) {
          for (let step = 1; step <= 4; step += 1) {
            blip(ctx, at + step * (chordDur / 5), midiToHz(chord[step % 4] + 24), 0.7, 0.016, 'triangle');
          }
        }
      });
    });

    if (!isAmbient) {
      const scale = [60, 62, 64, 67, 69, 72, 74];
      for (let i = 0; i < seconds * 0.7; i += 1) {
        blip(ctx, RND(0, seconds), midiToHz(scale[Math.floor(RND(0, scale.length))] + 12), 1.1, RND(0.006, 0.014), 'sine');
      }
      // Craquement de vinyle : la signature lo-fi, très discrète.
      addNoise(ctx, seconds, 'white', 0.012, { type: 'highpass', freq: 2400 });
      for (let t = 0.1; t < seconds; t += RND(0.08, 0.5)) crackle(ctx, t, RND(0.004, 0.015));
    } else {
      addNoise(ctx, seconds, 'brown', 0.015, { type: 'lowpass', freq: 600 });
    }
  }

  // Raccorde la fin du buffer à son début par un fondu croisé : sans cela, le
  // saut d'un échantillon à chaque tour produisait un « clac » toutes les 8 s.
  function seamlessLoop(buffer, fadeSeconds) {
    if (typeof AudioBuffer === 'undefined') return buffer;
    const sr = buffer.sampleRate;
    const total = buffer.length;
    const fade = Math.min(Math.floor(fadeSeconds * sr), Math.floor(total * 0.2));
    if (fade < 64) return buffer;
    const length = total - fade;
    let out;
    try {
      out = new AudioBuffer({ length, numberOfChannels: buffer.numberOfChannels, sampleRate: sr });
    } catch {
      return buffer;
    }
    for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
      const src = buffer.getChannelData(ch);
      const dst = out.getChannelData(ch);
      dst.set(src.subarray(0, length));
      for (let i = 0; i < fade; i += 1) {
        const t = i / fade;
        dst[i] = src[i] * t + src[length + i] * (1 - t);
      }
    }
    return out;
  }

  // Les ambiances n'avaient pas du tout le même volume (l'océan 10 dB au-dessus
  // de la forêt) : on ramène chaque boucle à une même sonie perçue, en gardant
  // une marge sous 1 pour que l'addition des couches ne sature pas.
  function normalizeLoop(buffer, targetRms, peakCeiling) {
    let sum = 0;
    let peak = 0;
    let count = 0;
    const channels = [];
    for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
      const data = buffer.getChannelData(ch);
      channels.push(data);
      for (let i = 0; i < data.length; i += 1) {
        const abs = Math.abs(data[i]);
        if (abs > peak) peak = abs;
        sum += data[i] * data[i];
      }
      count += data.length;
    }
    const rms = count ? Math.sqrt(sum / count) : 0;
    if (!rms || !peak) return buffer;
    let gain = targetRms / rms;
    if (peak * gain > peakCeiling) gain = peakCeiling / peak;
    if (!Number.isFinite(gain) || Math.abs(gain - 1) < 0.03) return buffer;
    for (const data of channels) {
      for (let i = 0; i < data.length; i += 1) data[i] *= gain;
    }
    return buffer;
  }

  function getLoop(kind, id, seconds, sampleRate) {
    const key = `${kind}:${id}:${seconds}`;
    if (audio.buffers.has(key)) return audio.buffers.get(key);
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Offline) return Promise.resolve(null);
    let promise;
    try {
      const ctx = new Offline(2, Math.floor(sampleRate * seconds), sampleRate);
      if (kind === 'ambient') buildAmbience(ctx, id, seconds);
      else buildMusic(ctx, id, seconds);
      promise = ctx
        .startRendering()
        .then((buffer) => {
          const looped = seamlessLoop(buffer, kind === 'ambient' ? 0.5 : 0.7);
          return kind === 'ambient'
            ? normalizeLoop(looped, 0.055, 0.42)
            : normalizeLoop(looped, 0.05, 0.42);
        })
        .catch(() => null);
    } catch (err) {
      promise = Promise.reject(err);
    }
    audio.buffers.set(key, promise);
    return promise;
  }

  // ── Interface : styles ────────────────────────────────────────────────────
  const CSS = `
    :host { all: initial; }
    *, *::before, *::after { box-sizing: border-box; }
    .wrap {
      position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;
      font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      font-size: 13px; color: #e8eefc; line-height: 1.4;
      -webkit-font-smoothing: antialiased;
    }
    button { font: inherit; color: inherit; cursor: pointer; }
    svg { width: 18px; height: 18px; display: block; }
    .panel {
      position: absolute; top: 14px; right: 14px; width: 436px;
      max-width: calc(100vw - 28px); max-height: calc(100vh - 28px);
      display: flex; flex-direction: column; pointer-events: auto;
      background: linear-gradient(158deg, #111a2c 0%, #0a0f1a 60%, #0d1522 100%);
      border: 1px solid rgba(148, 163, 184, 0.2); border-radius: 22px;
      box-shadow: 0 28px 80px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(0, 0, 0, 0.25) inset;
      overflow: hidden; animation: af-in 0.22s ease-out;
    }
    @keyframes af-in { from { opacity: 0; transform: translateY(-8px) scale(0.985); } }
    .panel[hidden], .mini[hidden], .reminder[hidden] { display: none; }
    .aura {
      position: absolute; inset: 0; pointer-events: none;
      background:
        radial-gradient(420px 200px at 95% -8%, rgba(94, 234, 212, 0.16), transparent 65%),
        radial-gradient(380px 220px at -10% 22%, rgba(167, 139, 250, 0.14), transparent 65%),
        radial-gradient(340px 220px at 60% 110%, rgba(125, 211, 252, 0.08), transparent 70%);
    }
    .head { position: relative; display: flex; align-items: center; gap: 11px; padding: 15px 16px 11px; }
    .logo {
      width: 36px; height: 36px; border-radius: 12px; flex-shrink: 0;
      background: linear-gradient(140deg, #5eead4, #6366f1 70%, #8b5cf6);
      display: grid; place-items: center; color: #04121a;
      box-shadow: 0 6px 18px rgba(94, 234, 212, 0.28);
    }
    .logo svg { width: 21px; height: 21px; }
    .brand { min-width: 0; flex: 1; }
    .brand-name { font-size: 14px; font-weight: 650; letter-spacing: 0.2px; }
    .brand-sub { display: flex; align-items: center; gap: 6px; font-size: 10.5px; color: #8ea0bd; margin-top: 1px; }
    .battery { display: inline-flex; align-items: flex-end; gap: 2px; height: 11px; }
    .battery i {
      display: block; width: 3px; border-radius: 1px; background: currentColor;
      transition: opacity 0.3s, height 0.3s;
    }
    .battery i:nth-child(1) { height: 4px; }
    .battery i:nth-child(2) { height: 7px; }
    .battery i:nth-child(3) { height: 10px; }
    .battery i.off { opacity: 0.16; }
    .battery[data-level="3"] { color: #5eead4; }
    .battery[data-level="2"] { color: #7dd3fc; }
    .battery[data-level="1"] { color: #fbbf24; }
    .battery[data-level="0"] { color: #fb7185; }
    .head-actions { display: flex; gap: 2px; }
    .iconbtn {
      width: 28px; height: 28px; display: grid; place-items: center;
      border: 0; border-radius: 8px; background: transparent; color: #8ea0bd;
    }
    .iconbtn:hover { background: rgba(148, 163, 184, 0.14); color: #e8eefc; }
    .iconbtn svg { width: 15px; height: 15px; }
    .tabs {
      position: relative; display: flex; gap: 2px; padding: 0 10px;
      border-bottom: 1px solid rgba(148, 163, 184, 0.12);
    }
    .tabs button {
      flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px;
      padding: 9px 2px 10px; border: 0; border-bottom: 2px solid transparent;
      background: none; color: #8ea0bd; font-size: 11.5px; font-weight: 550;
    }
    .tabs button svg { width: 14px; height: 14px; }
    .tabs button:hover { color: #c7d4ea; }
    .tabs button.on { color: #5eead4; border-bottom-color: #5eead4; }
    .view { position: relative; flex: 1; min-height: 0; overflow-y: auto; padding: 14px 14px 18px; scrollbar-width: thin; scrollbar-color: #2a3a55 transparent; }
    .view::-webkit-scrollbar { width: 8px; }
    .view::-webkit-scrollbar-thumb { background: #24334d; border-radius: 8px; }
    h3 { margin: 0; font-size: 12px; font-weight: 600; letter-spacing: 0.3px; color: #a9bad6; }
    .section { margin-bottom: 14px; }
    .section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
    .hint { font-size: 10.5px; color: #6f819f; }
    .card {
      background: rgba(255, 255, 255, 0.045); border: 1px solid rgba(148, 163, 184, 0.14);
      border-radius: 14px; padding: 11px 12px;
    }
    .player {
      position: relative; overflow: hidden; padding: 12px;
      background: linear-gradient(135deg, rgba(94, 234, 212, 0.1), rgba(99, 102, 241, 0.1));
      border-color: rgba(94, 234, 212, 0.25);
    }
    .player-main { display: flex; align-items: center; gap: 11px; }
    .playbtn {
      width: 46px; height: 46px; flex-shrink: 0; display: grid; place-items: center;
      border: 0; border-radius: 50%; color: #04121a;
      background: linear-gradient(140deg, #5eead4, #38bdf8);
      box-shadow: 0 8px 22px rgba(94, 234, 212, 0.3);
    }
    .playbtn:hover { transform: scale(1.04); }
    .playbtn svg { width: 20px; height: 20px; }
    .playbtn.loading svg { animation: af-spin 1s linear infinite; }
    @keyframes af-spin { to { transform: rotate(360deg); } }
    .player-info { min-width: 0; flex: 1; }
    .player-name { font-size: 13.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .player-sub { font-size: 10.5px; color: #9fb1cc; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .player-clock { font-size: 12px; font-weight: 600; color: #5eead4; font-variant-numeric: tabular-nums; }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 10px; }
    .chip {
      border: 1px solid rgba(148, 163, 184, 0.2); background: rgba(255, 255, 255, 0.03);
      color: #a9bad6; border-radius: 999px; padding: 4px 9px; font-size: 10.5px; font-weight: 550;
    }
    .chip:hover { background: rgba(148, 163, 184, 0.12); }
    .chip.on { border-color: rgba(94, 234, 212, 0.6); color: #5eead4; background: rgba(94, 234, 212, 0.1); }
    .boost-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
    .boost {
      text-align: left; border: 1px solid rgba(148, 163, 184, 0.14); border-radius: 12px;
      padding: 9px 10px; background: rgba(255, 255, 255, 0.03);
      display: flex; flex-direction: column; gap: 3px; min-height: 74px; position: relative;
      cursor: pointer; transition: background 0.15s, border-color 0.15s;
    }
    .boost:hover { background: rgba(255, 255, 255, 0.065); border-color: rgba(148, 163, 184, 0.3); }
    .boost.on { border-color: var(--c); background: color-mix(in srgb, var(--c) 12%, transparent); }
    .boost-top { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; }
    .boost-name { font-size: 11.5px; font-weight: 600; }
    .boost-hz { font-size: 9.5px; color: var(--c); font-weight: 700; white-space: nowrap; }
    .boost-desc { font-size: 9.5px; color: #8397b4; line-height: 1.3; flex: 1; }
    .boost-foot { display: flex; align-items: center; gap: 4px; font-size: 9px; color: #6f819f; margin-top: 2px; padding-right: 17px; }
    .boost-foot svg { width: 11px; height: 11px; }
    .boost.on .boost-foot svg { color: var(--c); }
    .boost-star {
      position: absolute; right: 5px; bottom: 4px; width: 20px; height: 20px;
      display: grid; place-items: center; border: 0; border-radius: 6px;
      background: transparent; color: #4c5d78; font-size: 12px; line-height: 1;
    }
    .boost-star:hover { background: rgba(251, 191, 36, 0.14); color: #fbbf24; }
    .boost-star.on { color: #fbbf24; }
    .empty { padding: 16px 12px; text-align: center; font-size: 11px; color: #8397b4; line-height: 1.5; }
    .empty b { color: #e8eefc; font-weight: 600; }
    .mixer { display: grid; gap: 8px; }
    .slider-row { display: grid; grid-template-columns: 78px 1fr 34px; align-items: center; gap: 8px; }
    .slider-row label { font-size: 10.5px; color: #9fb1cc; display: flex; align-items: center; gap: 5px; }
    .slider-row label svg { width: 12px; height: 12px; color: #6f819f; }
    .slider-row output { font-size: 10px; color: #6f819f; text-align: right; font-variant-numeric: tabular-nums; }
    input[type="range"] {
      -webkit-appearance: none; appearance: none; width: 100%; height: 3px; border-radius: 3px;
      background: rgba(148, 163, 184, 0.25); outline: none;
    }
    input[type="range"]::-webkit-slider-thumb {
      -webkit-appearance: none; width: 13px; height: 13px; border-radius: 50%;
      background: #5eead4; border: 2px solid #0d1522; box-shadow: 0 0 0 1px #5eead4;
    }
    .select-row { display: flex; gap: 6px; }
    select {
      flex: 1; min-width: 0; background: #131e31; color: #dbe6f7; border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 9px; padding: 6px 8px; font-size: 10.5px; outline: none;
    }
    .pause-card { display: flex; align-items: center; gap: 11px; width: 100%; text-align: left; padding: 11px 12px; }
    .pause-card + .pause-card { margin-top: 7px; }
    .pause-icon { width: 34px; height: 34px; flex-shrink: 0; display: grid; place-items: center; border-radius: 10px; background: rgba(94, 234, 212, 0.1); font-size: 17px; }
    .pause-body { flex: 1; min-width: 0; }
    .pause-name { font-size: 12px; font-weight: 600; }
    .pause-desc { font-size: 10px; color: #8397b4; margin-top: 1px; }
    .pause-meta { font-size: 10px; color: #6f819f; flex-shrink: 0; }
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      border: 0; border-radius: 10px; padding: 8px 12px; font-size: 11.5px; font-weight: 600;
      background: rgba(148, 163, 184, 0.14); color: #dbe6f7;
    }
    .btn:hover { background: rgba(148, 163, 184, 0.22); }
    .btn svg { width: 14px; height: 14px; }
    .btn.primary { background: linear-gradient(135deg, #5eead4, #38bdf8); color: #04121a; }
    .btn.primary:hover { filter: brightness(1.06); }
    .btn.full { width: 100%; }
    .btn.danger { background: transparent; border: 1px solid rgba(251, 113, 133, 0.3); color: #fb7185; }
    .stat-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 7px; }
    .stat { padding: 10px 12px; }
    .stat-value { font-size: 19px; font-weight: 650; letter-spacing: -0.3px; font-variant-numeric: tabular-nums; }
    .stat-label { font-size: 10px; color: #8397b4; margin-top: 1px; }
    .bars { display: flex; align-items: flex-end; gap: 5px; height: 62px; padding-top: 4px; }
    .bar-col { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 4px; height: 100%; justify-content: flex-end; }
    .bar-fill { width: 100%; max-width: 26px; border-radius: 4px 4px 2px 2px; background: linear-gradient(180deg, #5eead4, rgba(94, 234, 212, 0.25)); min-height: 2px; }
    .bar-cap { font-size: 8.5px; color: #6f819f; }
    .setting { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 9px 0; border-bottom: 1px solid rgba(148, 163, 184, 0.1); }
    .setting:last-child { border-bottom: 0; }
    .setting-text { min-width: 0; }
    .setting-name { font-size: 11.5px; font-weight: 550; }
    .setting-hint { font-size: 10px; color: #6f819f; margin-top: 1px; }
    .switch { position: relative; flex-shrink: 0; width: 34px; height: 19px; margin-top: 1px; }
    .switch input { position: absolute; opacity: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; }
    .switch span { position: absolute; inset: 0; border-radius: 999px; background: #263650; transition: background 0.18s; pointer-events: none; }
    .switch span::after { content: ""; position: absolute; top: 2.5px; left: 2.5px; width: 14px; height: 14px; border-radius: 50%; background: #94a3b8; transition: transform 0.18s, background 0.18s; }
    .switch input:checked + span { background: rgba(94, 234, 212, 0.35); }
    .switch input:checked + span::after { transform: translateX(15px); background: #5eead4; }
    .footer-note { display: flex; gap: 6px; font-size: 9.5px; color: #5f718c; margin-top: 12px; line-height: 1.4; }
    .footer-note svg { width: 12px; height: 12px; flex-shrink: 0; margin-top: 1px; }
    /* Mini-lecteur */
    .mini {
      position: absolute; right: 16px; bottom: 16px; pointer-events: auto;
      display: flex; align-items: center; gap: 9px; padding: 9px 10px;
      background: rgba(13, 21, 34, 0.92); backdrop-filter: blur(14px);
      border: 1px solid rgba(94, 234, 212, 0.28); border-radius: 14px;
      box-shadow: 0 14px 40px rgba(0, 0, 0, 0.5); animation: af-in 0.2s ease-out; max-width: 300px;
    }
    .mini-dot { width: 8px; height: 8px; border-radius: 50%; background: #5eead4; box-shadow: 0 0 0 0 rgba(94, 234, 212, 0.5); animation: af-pulse 2s infinite; flex-shrink: 0; }
    @keyframes af-pulse { 70% { box-shadow: 0 0 0 7px rgba(94, 234, 212, 0); } 100% { box-shadow: 0 0 0 0 rgba(94, 234, 212, 0); } }
    .mini-info { min-width: 0; flex: 1; }
    .mini-name { font-size: 11px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .mini-sub { font-size: 9.5px; color: #8397b4; font-variant-numeric: tabular-nums; }
    .mini .iconbtn { width: 26px; height: 26px; }
    /* Rappel de pause */
    .reminder {
      position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%);
      pointer-events: auto; width: 360px; max-width: calc(100vw - 32px);
      background: rgba(13, 21, 34, 0.96); backdrop-filter: blur(16px);
      border: 1px solid rgba(251, 191, 36, 0.35); border-radius: 16px; padding: 12px 13px;
      box-shadow: 0 18px 50px rgba(0, 0, 0, 0.55); animation: af-in 0.22s ease-out;
    }
    .reminder-title { display: flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 650; color: #fbbf24; }
    .reminder-title svg { width: 15px; height: 15px; }
    .reminder-text { font-size: 10.5px; color: #a9bad6; margin: 5px 0 9px; }
    .reminder-actions { display: flex; gap: 6px; }
    .reminder-actions .btn { flex: 1; padding: 6px 8px; font-size: 10.5px; }
    /* Déroulé d'une pause */
    .runner { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 10px 4px 4px; }
    .runner-back { align-self: flex-start; display: inline-flex; align-items: center; gap: 5px; border: 0; background: none; color: #8ea0bd; font-size: 10.5px; padding: 3px 0; margin-bottom: 8px; }
    .runner-back:hover { color: #e8eefc; }
    .runner-back svg { width: 13px; height: 13px; }
    .runner-kicker { font-size: 10px; letter-spacing: 1.2px; text-transform: uppercase; color: #6f819f; }
    .runner-title { font-size: 15px; font-weight: 650; margin-top: 3px; }
    .runner-clock { font-size: 26px; font-weight: 300; letter-spacing: 0.5px; margin-top: 4px; font-variant-numeric: tabular-nums; color: #5eead4; }
    .breath-stage { height: 190px; width: 100%; display: grid; place-items: center; position: relative; }
    .breath-ring { position: absolute; width: 168px; height: 168px; border-radius: 50%; border: 1px solid rgba(94, 234, 212, 0.16); }
    .breath-ring.two { width: 132px; height: 132px; border-color: rgba(94, 234, 212, 0.1); }
    .breath-ball {
      width: 108px; height: 108px; border-radius: 50%; display: grid; place-items: center;
      background: radial-gradient(circle at 32% 28%, rgba(94, 234, 212, 0.55), rgba(99, 102, 241, 0.3) 70%);
      border: 1px solid rgba(94, 234, 212, 0.55);
      box-shadow: 0 0 50px rgba(94, 234, 212, 0.18); will-change: transform;
    }
    .breath-label { font-size: 13px; font-weight: 550; color: #e8eefc; }
    .runner-text { min-height: 92px; display: grid; place-items: center; font-size: 12px; color: #b8c8e0; line-height: 1.55; padding: 14px 6px 4px; }
    .runner-progress { width: 100%; height: 3px; border-radius: 3px; background: rgba(148, 163, 184, 0.18); overflow: hidden; margin: 8px 0 3px; }
    .runner-progress i { display: block; height: 100%; background: linear-gradient(90deg, #5eead4, #38bdf8); border-radius: 3px; transition: width 0.25s linear; }
    .runner-meta { display: flex; justify-content: space-between; width: 100%; font-size: 9.5px; color: #6f819f; }
    .runner-controls { display: flex; gap: 8px; margin-top: 12px; width: 100%; }
    .runner-controls .btn { flex: 1; }
    .runner-controls .btn.icon-only { flex: 0 0 42px; padding: 8px 0; }
    .runner-controls .btn.icon-only svg { width: 16px; height: 16px; }
    .center { text-align: center; }
    .mt8 { margin-top: 8px; }
    .mt12 { margin-top: 12px; }
    .mono { font-variant-numeric: tabular-nums; }
    .toast {
      position: absolute; left: 50%; bottom: 22px; transform: translateX(-50%);
      pointer-events: none; background: rgba(13, 21, 34, 0.96); border: 1px solid rgba(94, 234, 212, 0.35);
      color: #dbe6f7; border-radius: 12px; padding: 9px 14px; font-size: 11px;
      box-shadow: 0 14px 40px rgba(0, 0, 0, 0.5); animation: af-in 0.2s ease-out; max-width: 320px; text-align: center;
    }
    @media (prefers-reduced-motion: reduce) {
      .panel, .mini, .reminder, .toast { animation: none; }
      .mini-dot { animation: none; }
    }
  `;

  // ── Construction du Shadow DOM ────────────────────────────────────────────
  const host = document.createElement('div');
  host.id = 'airfocus-host';
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>${CSS}</style>
    <div class="wrap">
      <div class="panel" id="af-panel" hidden>
        <div class="aura"></div>
        <div class="head">
          <div class="logo">${I.waves}</div>
          <div class="brand">
            <div class="brand-name">Air Focus</div>
            <div class="brand-sub">
              <span class="battery" id="af-battery" data-level="3" title="Énergie disponible"><i></i><i></i><i></i></span>
              <span id="af-battery-text">Énergie au beau fixe</span>
            </div>
          </div>
          <div class="head-actions">
            <button class="iconbtn" id="af-minimize" title="Réduire (musique en arrière-plan)">${I.minus}</button>
            <button class="iconbtn" id="af-close" title="Fermer (Échap)">${I.x}</button>
          </div>
        </div>
        <div class="tabs" id="af-tabs">
          <button data-view="boosts">${I.waves}<span>Boosts</span></button>
          <button data-view="pause">${I.wind}<span>Pause</span></button>
          <button data-view="stats">${I.chart}<span>Stats</span></button>
          <button data-view="settings">${I.sliders}<span>Réglages</span></button>
        </div>
        <div class="view" id="af-view"></div>
      </div>
      <div class="mini" id="af-mini" hidden>
        <span class="mini-dot"></span>
        <div class="mini-info"><div class="mini-name" id="af-mini-name"></div><div class="mini-sub" id="af-mini-sub"></div></div>
        <button class="iconbtn" id="af-mini-toggle" title="Lecture / pause"></button>
        <button class="iconbtn" id="af-mini-open" title="Ouvrir Air Focus">${I.sparkles}</button>
        <button class="iconbtn" id="af-mini-stop" title="Arrêter">${I.x}</button>
      </div>
      <div class="reminder" id="af-reminder" hidden>
        <div class="reminder-title">${I.battery}<span>Votre énergie baisse</span></div>
        <div class="reminder-text" id="af-reminder-text">Vous travaillez depuis un moment. Une minute de respiration suffit à repartir.</div>
        <div class="reminder-actions">
          <button class="btn primary" data-remind="breathe">Respirer 1 min</button>
          <button class="btn" data-remind="later">Plus tard</button>
          <button class="btn" data-remind="done" title="Je viens de faire une pause">Ça va</button>
        </div>
      </div>
    </div>`;

  const ui = {
    panel: shadow.getElementById('af-panel'),
    view: shadow.getElementById('af-view'),
    tabs: shadow.getElementById('af-tabs'),
    battery: shadow.getElementById('af-battery'),
    batteryText: shadow.getElementById('af-battery-text'),
    mini: shadow.getElementById('af-mini'),
    miniName: shadow.getElementById('af-mini-name'),
    miniSub: shadow.getElementById('af-mini-sub'),
    miniToggle: shadow.getElementById('af-mini-toggle'),
    reminder: shadow.getElementById('af-reminder'),
  };

  function toast(message, duration = 2600) {
    const node = document.createElement('div');
    node.className = 'toast';
    node.textContent = message;
    shadow.querySelector('.wrap').appendChild(node);
    setTimeout(() => node.remove(), duration);
  }

  function speak(text) {
    if (!cfg.voice || !text) return;
    try {
      if (!window.speechSynthesis) return;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'fr-FR';
      utterance.rate = 0.94;
      utterance.pitch = 1;
      utterance.volume = 0.9;
      window.speechSynthesis.speak(utterance);
    } catch {
      /* pas de voix disponible */
    }
  }

  function stopVoice() {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      /* ignore */
    }
  }

  // ── En-tête / onglets / jauge ─────────────────────────────────────────────
  function renderChrome() {
    ui.tabs.querySelectorAll('button').forEach((button) => {
      button.classList.toggle('on', button.dataset.view === state.view && !state.session);
    });
    const interval = cfg.reminderMinutes;
    const level = cfg.reminderEnabled ? LIB.batteryLevel(usage.seconds, interval) : 3;
    ui.battery.dataset.level = String(level);
    ui.battery.querySelectorAll('i').forEach((bar, index) => {
      bar.classList.toggle('off', index >= level);
    });
    let label = 'Énergie au beau fixe';
    if (!cfg.reminderEnabled) label = 'Rappels désactivés';
    else if (level === 2) label = 'Encore un peu d’élan';
    else if (level === 1) label = 'Une pause approche';
    else if (level === 0) label = 'Pause recommandée';
    ui.batteryText.textContent = label;
    ui.battery.title = cfg.reminderEnabled
      ? `Temps continu : ${LIB.formatMinutes(usage.seconds)} · rappel toutes les ${interval} min`
      : 'Rappels de pause désactivés';
  }

  // ── Vue Boosts ────────────────────────────────────────────────────────────
  function bandsForFilter() {
    return state.filter === 'all' ? LIB.CATEGORY_ORDER : [state.filter];
  }

  function renderBoosts() {
    const boost = currentBoost();
    const hz = customHz();
    const band = bandOf(boost);
    const clock = playback.playing
      ? playback.endAt
        ? LIB.formatClock(Math.max(0, (playback.endAt - Date.now()) / 1000))
        : '∞'
      : LIB.formatClock(0);
    const ambience = playback.ambient || boost.ambient;
    const music = playback.music || boost.music;

    const favorites = cfg.favorites;
    const isFavorite = (id) => favorites.includes(id);
    const visible = LIB.BOOSTS.filter((item) => {
      if (state.filter === 'favorites') return isFavorite(item.id);
      if (state.filter === 'recent') return cfg.recent.includes(item.id);
      return state.filter === 'all' || item.band === state.filter;
    });
    // En vue « Tous », les favoris remontent en tête : ils restent à un clic
    // sans avoir à changer de filtre.
    if (state.filter === 'all') {
      visible.sort((a, b) => Number(isFavorite(b.id)) - Number(isFavorite(a.id)));
    }

    const cards = visible
      .map((item) => {
        const itemBand = LIB.BANDS[item.band];
        const active = item.id === boost.id;
        const fav = isFavorite(item.id);
        return `<div class="boost ${active ? 'on' : ''}" style="--c:${itemBand.color}" data-boost="${item.id}" role="button" tabindex="0" title="${esc(item.desc)} · ${itemBand.wave} ${item.hz} Hz">
          <div class="boost-top"><span class="boost-name">${esc(item.name)}</span><span class="boost-hz">${item.hz} Hz</span></div>
          <div class="boost-desc">${esc(item.desc)}</div>
          <div class="boost-foot">${I.headphones}<span>${esc(itemBand.wave)}</span></div>
          <button class="boost-star ${fav ? 'on' : ''}" data-fav="${item.id}" title="${fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}" aria-pressed="${fav}">★</button>
        </div>`;
      })
      .join('');

    let emptyCard = '';
    if (!visible.length) {
      emptyCard =
        state.filter === 'favorites'
          ? `<div class="card empty">Aucun favori pour l’instant.<br>Touchez l’étoile <b>★</b> d’un Boost pour le retrouver ici.</div>`
          : `<div class="card empty">Aucun Boost récent.<br>Lancez-en un pour le voir apparaître ici.</div>`;
    }

    const filterChips = [
      { id: 'all', label: 'Tous' },
      { id: 'favorites', label: `★ Favoris${favorites.length ? ` (${favorites.length})` : ''}` },
    ];
    if (cfg.recent.length) filterChips.push({ id: 'recent', label: 'Récents' });
    LIB.CATEGORY_ORDER.forEach((id) => filterChips.push({ id, label: LIB.BANDS[id].label }));

    const categories = filterChips
      .map(
        (item) =>
          `<button class="chip ${state.filter === item.id ? 'on' : ''}" data-filter="${item.id}">${esc(item.label)}</button>`,
      )
      .join('');

    const cardHint = `${LIB.BOOSTS.length} ambiances · ${favorites.length} favori${favorites.length > 1 ? 's' : ''}`;

    const timers = LIB.TIMERS.map(
      (item) =>
        `<button class="chip ${Number(playback.timerMin) === item.minutes ? 'on' : ''}" data-timer="${item.minutes}">${item.label}</button>`,
    ).join('');

    const ambienceOptions = LIB.AMBIENCES.map(
      (item) => `<option value="${item.id}" ${ambience === item.id ? 'selected' : ''}>${esc(item.icon)} ${esc(item.label)}</option>`,
    ).join('');
    const musicOptions = LIB.MUSIC_TRACKS.map(
      (item) => `<option value="${item.id}" ${music === item.id ? 'selected' : ''}>${esc(item.icon)} ${esc(item.label)}</option>`,
    ).join('');

    ui.view.innerHTML = `
      <div class="section">
        <div class="card player">
          <div class="player-main">
            <button class="playbtn ${state.audioLoading ? 'loading' : ''}" id="af-play" title="${playback.playing ? 'Mettre en pause' : 'Lancer ce Boost'}">
              ${state.audioLoading ? I.refresh : playback.playing ? I.pause : I.play}
            </button>
            <div class="player-info">
              <div class="player-name">${esc(boost.name)}</div>
              <div class="player-sub">${esc(band.wave)} ${hz} Hz · ${esc(ambientLabel(ambience))} · ${esc(musicLabel(music))}</div>
            </div>
            <div class="player-clock" data-clock>${clock}</div>
          </div>
          <div class="chips" id="af-timers">${timers}</div>
        </div>
      </div>

      <div class="section">
        <div class="section-head"><h3>Choisir un Boost</h3><span class="hint">${esc(cardHint)}</span></div>
        <div class="chips" style="margin-bottom:8px">${categories}</div>
        <div class="boost-grid">${cards}</div>${emptyCard}
      </div>

      <div class="section">
        <div class="section-head"><h3>Mixage</h3><span class="hint">Casque recommandé</span></div>
        <div class="card mixer">
          <div class="slider-row">
            <label>${I.waves} Battements</label>
            <input type="range" min="0" max="1" step="0.01" value="${cfg.levels.binaural}" data-level="binaural">
            <output>${Math.round(cfg.levels.binaural * 100)} %</output>
          </div>
          <div class="slider-row">
            <label>${I.wind} Ambiance</label>
            <input type="range" min="0" max="1" step="0.01" value="${cfg.levels.ambient}" data-level="ambient">
            <output>${Math.round(cfg.levels.ambient * 100)} %</output>
          </div>
          <div class="slider-row">
            <label>${I.headphones} Musique</label>
            <input type="range" min="0" max="1" step="0.01" value="${cfg.levels.music}" data-level="music">
            <output>${Math.round(cfg.levels.music * 100)} %</output>
          </div>
          <div class="select-row">
            <select id="af-ambient">${ambienceOptions}</select>
            <select id="af-music">${musicOptions}</select>
          </div>
          <div class="slider-row">
            <label>${I.sparkles} Fréquence</label>
            <input type="range" min="4" max="40" step="0.5" value="${hz}" id="af-hz">
            <output id="af-hz-out">${hz} Hz</output>
          </div>
        </div>
      </div>

      <div class="footer-note">${I.info}<span>Battements binauraux, ambiances et musiques générés en direct sur votre machine. Aucune donnée n’est envoyée. Les sons binauraux ne remplacent pas un avis médical.</span></div>
    `;

    bindBoosts();
  }

  function bindBoosts() {
    ui.view.querySelectorAll('[data-filter]').forEach((button) => {
      button.addEventListener('click', () => {
        state.filter = button.dataset.filter;
        renderView();
      });
    });

    ui.view.querySelectorAll('[data-boost]').forEach((card) => {
      const choose = () => {
        const id = card.dataset.boost;
        selectBoost(id);
        if (playback.playing) startPlayback(id);
        else renderView();
      };
      card.addEventListener('click', (event) => {
        // L'étoile fait partie de la carte : elle ne doit pas lancer le Boost.
        if (event.target.closest('[data-fav]')) return;
        choose();
      });
      card.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          choose();
        }
      });
    });

    ui.view.querySelectorAll('[data-fav]').forEach((star) => {
      star.addEventListener('click', (event) => {
        event.stopPropagation();
        toggleFavorite(star.dataset.fav);
      });
    });

    ui.view.querySelector('#af-play')?.addEventListener('click', () => {
      if (playback.playing) stopPlayback();
      else startPlayback();
    });

    ui.view.querySelectorAll('[data-timer]').forEach((button) => {
      button.addEventListener('click', () => {
        playback.timerMin = Number(button.dataset.timer);
        if (playback.playing) {
          playback.endAt = playback.timerMin ? Date.now() + playback.timerMin * 60000 : 0;
          savePlayback();
        }
        renderView();
      });
    });

    ui.view.querySelectorAll('[data-level]').forEach((input) => {
      input.addEventListener('input', () => {
        const key = input.dataset.level;
        cfg.levels[key] = LIB.clamp(input.value, 0, 1);
        const output = input.parentElement.querySelector('output');
        if (output) output.textContent = `${Math.round(cfg.levels[key] * 100)} %`;
        audio.setLevels();
        saveConfig();
      });
    });

    ui.view.querySelector('#af-ambient')?.addEventListener('change', (event) => {
      cfg.lastAmbient = event.target.value;
      playback.ambient = cfg.lastAmbient;
      saveConfig();
      if (playback.playing) startPlayback();
      else renderView();
    });

    ui.view.querySelector('#af-music')?.addEventListener('change', (event) => {
      cfg.lastMusic = event.target.value;
      playback.music = cfg.lastMusic;
      saveConfig();
      if (playback.playing) startPlayback();
      else renderView();
    });

    ui.view.querySelector('#af-hz')?.addEventListener('input', (event) => {
      cfg.customHz = LIB.clamp(event.target.value, 4, 40);
      const output = ui.view.querySelector('#af-hz-out');
      if (output) output.textContent = `${cfg.customHz} Hz`;
      playback.hz = cfg.customHz;
      saveConfig();
      if (playback.playing) {
        savePlayback();
        audio.startBinaural(cfg.customHz);
      }
    });
  }

  // ── Vue Pause ─────────────────────────────────────────────────────────────
  const pauseState = { pattern: 'coherence', minutes: 1 };

  function renderPause() {
    const patternButtons = Object.values(LIB.BREATH_PATTERNS)
      .map(
        (pattern) =>
          `<button class="chip ${pauseState.pattern === pattern.id ? 'on' : ''}" data-pattern="${pattern.id}" title="${esc(pattern.hint)}">${esc(pattern.name)}</button>`,
      )
      .join('');
    const durationButtons = LIB.BREATH_DURATIONS.map(
      (minutes) =>
        `<button class="chip ${pauseState.minutes === minutes ? 'on' : ''}" data-breathe-min="${minutes}">${minutes} min</button>`,
    ).join('');
    const programs = LIB.PROGRAMS.map((program) => {
      const seconds = LIB.programSeconds(program);
      return `<button class="card pause-card" data-program="${program.id}">
        <span class="pause-icon">${esc(program.icon)}</span>
        <span class="pause-body">
          <span class="pause-name">${esc(program.name)}</span>
          <span class="pause-desc">${esc(program.desc)}</span>
        </span>
        <span class="pause-meta">${LIB.formatMinutes(seconds)}</span>
      </button>`;
    }).join('');

    ui.view.innerHTML = `
      <div class="section">
        <div class="section-head"><h3>Respiration guidée</h3><span class="hint">${esc(LIB.BREATH_PATTERNS[pauseState.pattern].hint)}</span></div>
        <div class="card">
          <div class="chips" style="margin-top:0">${patternButtons}</div>
          <div class="chips">${durationButtons}</div>
          <button class="btn primary full mt12" id="af-breathe">${I.wind} Commencer la respiration</button>
        </div>
      </div>

      <div class="section">
        <div class="section-head"><h3>Pauses guidées</h3><span class="hint">Sans matériel</span></div>
        ${programs}
      </div>

      <div class="card center">
        <div style="font-size:11.5px;font-weight:600">Votre jauge d’énergie</div>
        <p class="hint" style="margin:4px 0 9px;line-height:1.45">Elle se vide pendant l’utilisation continue et se recharge après une pause. Rappel toutes les ${cfg.reminderMinutes} min${cfg.reminderEnabled ? '' : ' · désactivé'}.</p>
        <div class="battery" data-level="${cfg.reminderEnabled ? LIB.batteryLevel(usage.seconds, cfg.reminderMinutes) : 3}" style="justify-content:center;height:16px">
          ${[0, 1, 2].map((index) => `<i style="width:5px;height:${[6, 10, 14][index]}px" class="${cfg.reminderEnabled && index >= LIB.batteryLevel(usage.seconds, cfg.reminderMinutes) ? 'off' : ''}"></i>`).join('')}
        </div>
        <button class="btn full mt8" id="af-reset-usage">J’ai fait une pause — recharger la jauge</button>
      </div>
    `;

    ui.view.querySelectorAll('[data-pattern]').forEach((button) => {
      button.addEventListener('click', () => {
        pauseState.pattern = button.dataset.pattern;
        renderView();
      });
    });
    ui.view.querySelectorAll('[data-breathe-min]').forEach((button) => {
      button.addEventListener('click', () => {
        pauseState.minutes = Number(button.dataset.breatheMin);
        renderView();
      });
    });
    ui.view.querySelector('#af-breathe')?.addEventListener('click', () => {
      startBreathing(pauseState.pattern, pauseState.minutes);
    });
    ui.view.querySelectorAll('[data-program]').forEach((button) => {
      button.addEventListener('click', () => {
        const program = LIB.PROGRAMS.find((item) => item.id === button.dataset.program);
        if (program) startGuided(program);
      });
    });
    ui.view.querySelector('#af-reset-usage')?.addEventListener('click', () => {
      resetUsage();
      toast('Jauge rechargée. Bon retour !');
      renderView();
    });
  }

  // ── Vue Statistiques ──────────────────────────────────────────────────────
  function renderStats() {
    const summary = LIB.statsSummary(stats, dayKey());
    const max = Math.max(1, ...summary.last7.map((day) => day.seconds));
    const labels = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];
    const bars = summary.last7
      .map((day, index) => {
        const date = new Date(`${day.key}T12:00:00`);
        const label = labels[date.getDay()] || '';
        const height = Math.max(2, Math.round((day.seconds / max) * 52));
        return `<div class="bar-col" title="${day.key} · ${LIB.formatMinutes(day.seconds)}">
          <div class="bar-fill" style="height:${height}px;${day.seconds ? '' : 'opacity:.25'}"></div>
          <span class="bar-cap">${label}</span>
        </div>`;
      })
      .join('');

    ui.view.innerHTML = `
      <div class="section">
        <div class="stat-grid">
          <div class="card stat"><div class="stat-value">${LIB.formatMinutes(summary.todaySeconds)}</div><div class="stat-label">Focus aujourd’hui</div></div>
          <div class="card stat"><div class="stat-value">${summary.streak > 0 ? `${summary.streak} j` : '—'}</div><div class="stat-label">Série en cours</div></div>
          <div class="card stat"><div class="stat-value">${LIB.formatMinutes(summary.weekSeconds)}</div><div class="stat-label">Cette semaine</div></div>
          <div class="card stat"><div class="stat-value">${summary.boosts}</div><div class="stat-label">Boosts lancés</div></div>
          <div class="card stat"><div class="stat-value">${summary.breaks}</div><div class="stat-label">Pauses terminées</div></div>
          <div class="card stat"><div class="stat-value">${LIB.formatMinutes(summary.totalSeconds)}</div><div class="stat-label">Depuis toujours</div></div>
        </div>
      </div>
      <div class="section">
        <div class="section-head"><h3>7 derniers jours</h3><span class="hint">Temps d’écoute</span></div>
        <div class="card"><div class="bars">${bars}</div></div>
      </div>
      <div class="footer-note">${I.info}<span>Statistiques locales, conservées dans Orbit et jamais transmises. Elles se remettent à zéro uniquement si vous le demandez.</span></div>
    `;
  }

  // ── Vue Réglages ──────────────────────────────────────────────────────────
  function renderSettings() {
    const reminderOptions = LIB.REMINDER_CHOICES.map(
      (minutes) =>
        `<button class="chip ${cfg.reminderMinutes === minutes ? 'on' : ''}" data-reminder="${minutes}">${minutes} min</button>`,
    ).join('');

    ui.view.innerHTML = `
      <div class="section">
        <div class="section-head"><h3>Pauses & énergie</h3></div>
        <div class="card">
          <div class="setting">
            <div class="setting-text">
              <div class="setting-name">Rappels de pause</div>
              <div class="setting-hint">La jauge se vide pendant l’utilisation continue.</div>
            </div>
            <label class="switch"><input type="checkbox" id="af-reminder-enabled" ${cfg.reminderEnabled ? 'checked' : ''}><span></span></label>
          </div>
          <div class="setting">
            <div class="setting-text">
              <div class="setting-name">Intervalle du rappel</div>
              <div class="setting-hint">Après combien de temps proposer une pause.</div>
            </div>
            <div class="chips" style="margin:0;justify-content:flex-end">${reminderOptions}</div>
          </div>
          <div class="setting">
            <div class="setting-text">
              <div class="setting-name">Voix des pauses guidées</div>
              <div class="setting-hint">Lit les consignes à voix haute (voix du système).</div>
            </div>
            <label class="switch"><input type="checkbox" id="af-voice" ${cfg.voice ? 'checked' : ''}><span></span></label>
          </div>
        </div>
      </div>

      <div class="section">
        <div class="section-head"><h3>Audio</h3></div>
        <div class="card mixer">
          <div class="slider-row">
            <label>${I.volume} Volume</label>
            <input type="range" min="0" max="1" step="0.01" value="${cfg.masterVolume}" data-cfg-volume>
            <output>${Math.round(cfg.masterVolume * 100)} %</output>
          </div>
        </div>
      </div>

      <div class="section">
        <div class="section-head"><h3>Interface</h3></div>
        <div class="card">
          <div class="setting">
            <div class="setting-text">
              <div class="setting-name">Mini-lecteur</div>
              <div class="setting-hint">Garder un lecteur discret quand le panneau est réduit.</div>
            </div>
            <label class="switch"><input type="checkbox" id="af-mini" ${cfg.miniPlayer ? 'checked' : ''}><span></span></label>
          </div>
          <div class="setting">
            <div class="setting-text">
              <div class="setting-name">Réduire les animations</div>
              <div class="setting-hint">Cercle de respiration et transitions plus sobres.</div>
            </div>
            <label class="switch"><input type="checkbox" id="af-motion" ${cfg.reduceMotion ? 'checked' : ''}><span></span></label>
          </div>
        </div>
      </div>

      <div class="section">
        <div class="section-head"><h3>Données</h3></div>
        <div class="card">
          <div class="setting">
            <div class="setting-text">
              <div class="setting-name">Exporter mes données</div>
              <div class="setting-hint">Réglages et statistiques au format JSON.</div>
            </div>
            <button class="btn" id="af-export">${I.download} Exporter</button>
          </div>
          <div class="setting">
            <div class="setting-text">
              <div class="setting-name">Effacer les statistiques</div>
              <div class="setting-hint">Les réglages et les Boosts restent.</div>
            </div>
            <button class="btn danger" id="af-clear">${I.trash} Effacer</button>
          </div>
        </div>
      </div>

      <div class="footer-note">${I.info}<span>Raccourci : <b>Alt + A</b> pour ouvrir ou fermer Air Focus. Extension 100 % locale, inspirée des Boosts et des pauses d’Opera Air, sans Pomodoro (Orbit en a déjà un).</span></div>
    `;

    ui.view.querySelector('#af-reminder-enabled')?.addEventListener('change', (event) => {
      cfg.reminderEnabled = event.target.checked;
      saveConfig();
      if (!cfg.reminderEnabled) hideReminder();
      renderChrome();
    });
    ui.view.querySelectorAll('[data-reminder]').forEach((button) => {
      button.addEventListener('click', () => {
        cfg.reminderMinutes = Number(button.dataset.reminder);
        state.remindShown = false;
        saveConfig();
        renderView();
        renderChrome();
      });
    });
    ui.view.querySelector('#af-voice')?.addEventListener('change', (event) => {
      cfg.voice = event.target.checked;
      if (!cfg.voice) stopVoice();
      saveConfig();
    });
    ui.view.querySelector('#af-mini')?.addEventListener('change', (event) => {
      cfg.miniPlayer = event.target.checked;
      saveConfig();
      updateMini();
    });
    ui.view.querySelector('#af-motion')?.addEventListener('change', (event) => {
      cfg.reduceMotion = event.target.checked;
      saveConfig();
    });
    ui.view.querySelector('[data-cfg-volume]')?.addEventListener('input', (event) => {
      cfg.masterVolume = LIB.clamp(event.target.value, 0, 1);
      event.target.parentElement.querySelector('output').textContent = `${Math.round(cfg.masterVolume * 100)} %`;
      audio.setLevels();
      saveConfig();
    });
    ui.view.querySelector('#af-export')?.addEventListener('click', exportData);
    ui.view.querySelector('#af-clear')?.addEventListener('click', () => {
      if (!window.confirm('Effacer toutes les statistiques d’Air Focus ?')) return;
      stats = LIB.emptyStats();
      saveStats();
      renderView();
      toast('Statistiques effacées');
    });
  }

  // ── Routage des vues ──────────────────────────────────────────────────────
  function renderView() {
    if (state.session) return;
    renderChrome();
    if (state.view === 'boosts') renderBoosts();
    else if (state.view === 'pause') renderPause();
    else if (state.view === 'stats') renderStats();
    else renderSettings();
  }

  // ── Favoris ───────────────────────────────────────────────────────────────
  function toggleFavorite(id) {
    const wasFavorite = cfg.favorites.includes(id);
    cfg.favorites = LIB.toggleFavorite(cfg.favorites, id);
    saveConfig();
    renderView();
    const boost = LIB.boostById(id);
    toast(
      wasFavorite ? `${boost.name} retiré des favoris` : `${boost.name} ajouté aux favoris`,
      1900,
    );
  }

  // ── Lecture d'un Boost ────────────────────────────────────────────────────
  function selectBoost(id) {
    const boost = LIB.boostById(id);
    playback.boostId = boost.id;
    cfg.recent = LIB.pushRecent(cfg.recent, boost.id);
    cfg.lastBoost = boost.id;
    cfg.lastAmbient = boost.ambient;
    cfg.lastMusic = boost.music;
    cfg.customHz = boost.hz;
    playback.ambient = boost.ambient;
    playback.music = boost.music;
    playback.hz = boost.hz;
    saveConfig();
    updateMediaSession();
  }

  async function startPlayback(boostId) {
    if (boostId) selectBoost(boostId);
    const request = ++playRequest;
    state.audioLoading = true;
    renderView();
    playback.playing = true;
    playback.owner = OWNER;
    playback.startedAt = Date.now();
    playback.endAt = playback.timerMin ? Date.now() + playback.timerMin * 60000 : 0;
    playback.hz = customHz();
    playback.ambient = cfg.lastAmbient;
    playback.music = cfg.lastMusic;
    savePlayback();
    const ok = await audio.start({ hz: playback.hz, ambient: playback.ambient, music: playback.music });
    if (request !== playRequest) return; // arrêté ou relancé entre-temps
    state.audioLoading = false;
    if (!ok) {
      playback.playing = false;
      savePlayback();
      toast('Audio indisponible sur cette page');
    } else {
      LIB.recordBoost(stats, dayKey());
      saveStats();
    }
    updateMediaSession();
    renderView();
    updateMini();
  }

  function stopPlayback() {
    playRequest += 1;
    playback.playing = false;
    playback.owner = null;
    playback.endAt = 0;
    savePlayback();
    saveStats();
    audio.stopNodes(0.9);
    updateMediaSession();
    renderView();
    updateMini();
  }

  function togglePlayback() {
    if (playback.playing) stopPlayback();
    else startPlayback();
  }

  // ── Touches média (casque, clavier multimédia) ─────────────────────────────
  // Sans cela, la touche lecture d'un casque ne faisait rien : l'extension
  // n'était pas une source média pour le système.
  function mediaArtwork() {
    try {
      const url = chrome?.runtime?.getURL?.('icons/icon128.png');
      return url ? [{ src: url, sizes: '128x128', type: 'image/png' }] : [];
    } catch {
      return [];
    }
  }

  function updateMediaSession() {
    const media = navigator.mediaSession;
    if (!media) return;
    try {
      if (playback.playing) {
        const boost = currentBoost();
        if (typeof MediaMetadata !== 'undefined') {
          media.metadata = new MediaMetadata({
            title: boost.name,
            artist: 'Air Focus',
            album: `${bandOf(boost).wave} · ${customHz()} Hz`,
            artwork: mediaArtwork(),
          });
        }
        media.playbackState = 'playing';
      } else {
        media.playbackState = 'paused';
      }
    } catch {
      /* API partielle : on continue sans */
    }
  }

  // Les boutons précédent/suivant parcourent les favoris (ou tout le catalogue
  // s'il n'y en a pas) : de quoi changer d'ambiance sans ouvrir le panneau.
  function stepBoost(delta) {
    const pool = cfg.favorites.length ? cfg.favorites : LIB.BOOSTS.map((item) => item.id);
    const at = pool.indexOf(playback.boostId);
    const next = pool[(at + delta + pool.length) % pool.length];
    selectBoost(next);
    if (playback.playing) startPlayback(next);
    else renderView();
  }

  function bindMediaSession() {
    const media = navigator.mediaSession;
    if (!media || typeof media.setActionHandler !== 'function') return;
    const handlers = {
      play: () => {
        if (!playback.playing) startPlayback();
      },
      pause: () => {
        if (playback.playing) stopPlayback();
      },
      stop: () => {
        if (playback.playing) stopPlayback();
      },
      nexttrack: () => stepBoost(1),
      previoustrack: () => stepBoost(-1),
    };
    Object.keys(handlers).forEach((name) => {
      try {
        media.setActionHandler(name, handlers[name]);
      } catch {
        /* action non prise en charge */
      }
    });
  }

  // ── Mini-lecteur ──────────────────────────────────────────────────────────
  function updateMini() {
    const visible = cfg.miniPlayer && playback.playing && !state.panelOpen;
    state.miniVisible = visible;
    ui.mini.hidden = !visible;
    if (!visible) return;
    const boost = currentBoost();
    ui.miniName.textContent = boost.name;
    const clock = playback.endAt ? LIB.formatClock(Math.max(0, (playback.endAt - Date.now()) / 1000)) : '∞';
    ui.miniSub.textContent = `${customHz()} Hz · ${clock}`;
    ui.miniToggle.innerHTML = playback.playing ? I.pause : I.play;
  }

  function updateClocks() {
    if (playback.playing && playback.endAt && Date.now() >= playback.endAt) {
      stopPlayback();
      toast('Boost terminé — belle séance !');
      return;
    }
    if (playback.playing) {
      // Le temps d'écoute est du focus : une seconde par seconde, enregistrée
      // par paquets pour ne pas écrire dans le stockage à chaque battement.
      LIB.recordFocus(stats, 1, dayKey());
      state.focusTicks += 1;
      if (state.focusTicks % 15 === 0) {
        saveStats();
        if (state.panelOpen && state.view === 'stats') renderView();
      }
      const clock = playback.endAt ? LIB.formatClock(Math.max(0, (playback.endAt - Date.now()) / 1000)) : '∞';
      const node = ui.view.querySelector('[data-clock]');
      if (node && state.panelOpen) node.textContent = clock;
      if (state.miniVisible) {
        ui.miniSub.textContent = `${customHz()} Hz · ${clock}`;
      }
      if (state.panelOpen && !state.session) renderChrome();
    }
  }

  // ── Pause guidée : déroulé ────────────────────────────────────────────────
  function renderRunner() {
    const session = state.session;
    if (!session) return;
    renderChrome();
    if (session.kind === 'breathing') {
      const pattern = LIB.BREATH_PATTERNS[session.patternId];
      const breath = LIB.breathAt(session.elapsed, pattern);
      const total = session.totalMs;
      const progress = Math.min(100, (session.elapsed / total) * 100);
      const scale = cfg.reduceMotion ? 1 : breathScale(breath);
      ui.view.innerHTML = `
        <div class="runner">
          <button class="runner-back" id="af-runner-back">${I.back} Toutes les pauses</button>
          <div class="runner-kicker">Respiration · ${esc(pattern.name)}</div>
          <div class="runner-title">${esc(pattern.hint)}</div>
          <div class="runner-clock" id="af-runner-clock">${LIB.formatClock((total - session.elapsed) / 1000)}</div>
          <div class="breath-stage">
            <div class="breath-ring"></div><div class="breath-ring two"></div>
            <div class="breath-ball" id="af-breath-ball" style="transform:scale(${scale})"><span class="breath-label" id="af-breath-label">${breath.label}</span></div>
          </div>
          <div class="runner-progress"><i id="af-runner-progress" style="width:${progress}%"></i></div>
          <div class="runner-meta"><span>Cycle ${breath.cycle}</span><span id="af-runner-pct">${Math.round(progress)} %</span></div>
          <div class="runner-controls">
            <button class="btn" id="af-runner-pause">${session.paused ? I.play : I.pause} ${session.paused ? 'Reprendre' : 'Pause'}</button>
            <button class="btn" id="af-runner-stop">Terminer</button>
          </div>
        </div>`;
    } else {
      const program = session.program;
      const step = program.steps[session.index];
      const total = LIB.programSeconds(program);
      const done = program.steps.slice(0, session.index).reduce((sum, item) => sum + item.seconds, 0);
      const progress = Math.min(100, ((done + (step.seconds - session.remaining)) / total) * 100);
      ui.view.innerHTML = `
        <div class="runner">
          <button class="runner-back" id="af-runner-back">${I.back} Toutes les pauses</button>
          <div class="runner-kicker">${esc(program.name)} · étape ${session.index + 1}/${program.steps.length}</div>
          <div class="runner-title">${esc(step.label)}</div>
          <div class="runner-clock" id="af-runner-clock">${LIB.formatClock(session.remaining)}</div>
          <div class="runner-text">${esc(step.text)}</div>
          <div class="runner-progress"><i id="af-runner-progress" style="width:${progress}%"></i></div>
          <div class="runner-meta"><span>${esc(program.icon)} ${esc(program.desc)}</span><span id="af-runner-pct">${Math.round(progress)} %</span></div>
          <div class="runner-controls">
            <button class="btn" id="af-runner-pause">${session.paused ? I.play : I.pause} ${session.paused ? 'Reprendre' : 'Pause'}</button>
            <button class="btn icon-only" id="af-runner-next" title="Étape suivante">${I.arrow}</button>
            <button class="btn" id="af-runner-stop">Terminer</button>
          </div>
        </div>`;
    }

    ui.view.querySelector('#af-runner-back')?.addEventListener('click', () => {
      stopSession();
      state.view = 'pause';
      renderView();
    });
    ui.view.querySelector('#af-runner-pause')?.addEventListener('click', () => toggleSessionPause());
    ui.view.querySelector('#af-runner-stop')?.addEventListener('click', () => {
      stopSession();
      state.view = 'pause';
      renderView();
    });
    ui.view.querySelector('#af-runner-next')?.addEventListener('click', () => nextStep());
  }

  function breathScale(breath) {
    if (breath.phase === 'in') return 0.66 + breath.phaseProgress * 0.34;
    if (breath.phase === 'out') return 1 - breath.phaseProgress * 0.34;
    if (breath.phase === 'hold') return 1;
    return 0.66;
  }

  function startBreathing(patternId, minutes) {
    stopSession({ silent: true });
    const totalMs = Math.max(1, Number(minutes) || 1) * 60000;
    state.session = {
      kind: 'breathing',
      patternId,
      elapsed: 0,
      totalMs,
      paused: false,
      last: performance.now(),
      lastPhase: '',
      spokeCycle: 0,
    };
    renderRunner();
    speak('Installez-vous confortablement. Suivez le cercle : inspirez quand il grandit, expirez quand il rétrécit.');
    sessionTick();
  }

  function startGuided(program) {
    stopSession({ silent: true });
    state.session = {
      kind: 'guided',
      program,
      index: 0,
      remaining: program.steps[0].seconds,
      paused: false,
      last: performance.now(),
    };
    renderRunner();
    speak(`${program.name}. ${program.steps[0].text}`);
    sessionTick();
  }

  let sessionFrame = null;

  function sessionTick() {
    if (!state.session) return;
    cancelAnimationFrame(sessionFrame);
    const tick = (now) => {
      const session = state.session;
      if (!session) return;
      if (!session.paused) {
        if (session.kind === 'breathing') {
          const delta = Math.min(250, now - session.last);
          session.last = now;
          session.elapsed += delta;
          const pattern = LIB.BREATH_PATTERNS[session.patternId];
          const breath = LIB.breathAt(session.elapsed, pattern);
          const ball = ui.view.querySelector('#af-breath-ball');
          const label = ui.view.querySelector('#af-breath-label');
          if (ball && label) {
            if (cfg.reduceMotion) ball.style.transform = 'scale(1)';
            else ball.style.transform = `scale(${breathScale(breath)})`;
            label.textContent = breath.label;
          }
          const clock = ui.view.querySelector('#af-runner-clock');
          if (clock) clock.textContent = LIB.formatClock((session.totalMs - session.elapsed) / 1000);
          const bar = ui.view.querySelector('#af-runner-progress');
          if (bar) bar.style.width = `${Math.min(100, (session.elapsed / session.totalMs) * 100)}%`;
          const pct = ui.view.querySelector('#af-runner-pct');
          if (pct) pct.textContent = `${Math.round((session.elapsed / session.totalMs) * 100)} %`;
          if (breath.phase !== session.lastPhase) {
            session.lastPhase = breath.phase;
            if (session.cycle !== session.spokeCycle) {
              session.spokeCycle = session.cycle;
            }
            speak(breath.label);
          }
          if (session.elapsed >= session.totalMs) return finishSession();
        } else {
          const delta = Math.min(500, now - session.last);
          session.last = now;
          session.remaining -= delta / 1000;
          if (session.remaining <= 0) return nextStep();
          // Le déroulé guidé n'a pas besoin de 60 images par seconde : quatre
          // mises à jour par seconde suffisent et laissent le CPU tranquille.
          if (now - (session.uiAt || 0) < 120) {
            sessionFrame = requestAnimationFrame(tick);
            return;
          }
          session.uiAt = now;
          const clock = ui.view.querySelector('#af-runner-clock');
          if (clock) clock.textContent = LIB.formatClock(session.remaining);
          const step = session.program.steps[session.index];
          const total = LIB.programSeconds(session.program);
          const done = session.program.steps.slice(0, session.index).reduce((sum, item) => sum + item.seconds, 0);
          const bar = ui.view.querySelector('#af-runner-progress');
          if (bar) bar.style.width = `${Math.min(100, ((done + (step.seconds - session.remaining)) / total) * 100)}%`;
          const pct = ui.view.querySelector('#af-runner-pct');
          if (pct) pct.textContent = `${Math.round(((done + (step.seconds - session.remaining)) / total) * 100)} %`;
        }
      } else {
        session.last = now;
      }
      sessionFrame = requestAnimationFrame(tick);
    };
    state.session.last = performance.now();
    sessionFrame = requestAnimationFrame(tick);
  }

  function nextStep() {
    const session = state.session;
    if (!session || session.kind !== 'guided') return;
    if (session.index >= session.program.steps.length - 1) return finishSession();
    session.index += 1;
    session.remaining = session.program.steps[session.index].seconds;
    speak(session.program.steps[session.index].text);
    renderRunner();
    session.last = performance.now();
    // `nextStep` est appelée depuis `tick`, qui sort alors sans replanifier sa
    // frame : sans ce redémarrage, le décompte se figeait à la 2e étape.
    sessionTick();
  }

  function toggleSessionPause() {
    const session = state.session;
    if (!session) return;
    session.paused = !session.paused;
    session.last = performance.now();
    if (session.paused) stopVoice();
    renderRunner();
  }

  function finishSession() {
    cancelAnimationFrame(sessionFrame);
    const session = state.session;
    state.session = null;
    stopVoice();
    if (session) {
      LIB.recordBreak(stats, dayKey());
      saveStats();
      resetUsage();
      toast(`Pause terminée — ${LIB.formatMinutes(session.kind === 'breathing' ? session.totalMs / 1000 : LIB.programSeconds(session.program))} pour vous.`);
    }
    state.view = 'pause';
    renderView();
  }

  function stopSession({ silent = false } = {}) {
    if (state.session) {
      cancelAnimationFrame(sessionFrame);
      state.session = null;
      stopVoice();
      if (!silent) toast('Pause arrêtée');
    }
    sessionFrame = null;
  }

  // ── Rappel de pause ───────────────────────────────────────────────────────
  function checkReminder() {
    if (!cfg.reminderEnabled || state.session) return;
    if (LIB.shouldRemind(usage.seconds, cfg.reminderMinutes)) {
      if (!state.remindShown) {
        state.remindShown = true;
        ui.reminder.hidden = false;
        clearTimeout(checkReminder.timer);
        checkReminder.timer = setTimeout(() => {
          ui.reminder.hidden = true;
        }, 30000);
      }
    } else if (usage.seconds < (cfg.reminderMinutes * 60) / 2) {
      state.remindShown = false;
    }
  }

  function hideReminder() {
    ui.reminder.hidden = true;
    clearTimeout(checkReminder.timer);
  }

  function resetUsage() {
    usage.seconds = 0;
    usage.day = dayKey();
    state.remindShown = false;
    hideReminder();
    saveUsage();
    renderChrome();
  }

  // ── Comptage du temps d'utilisation ───────────────────────────────────────
  function beginUsageClock() {
    clearInterval(usageTimer);
    usageTimer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastInteraction > 180000) return; // inactif : on ne compte pas
      if (usage.day !== dayKey()) {
        usage.day = dayKey();
        usage.seconds = 0;
        state.remindShown = false;
      }
      usage.seconds += 1;
      if (usage.seconds % 10 === 0) saveUsage();
      checkReminder();
      if (state.panelOpen) renderChrome();
    }, 1000);
  }

  // ── Ouverture / fermeture du panneau ──────────────────────────────────────
  function openPanel(view) {
    if (view) state.view = view;
    state.panelOpen = true;
    ui.panel.hidden = false;
    hideReminder();
    renderView();
    updateMini();
  }

  function closePanel() {
    state.panelOpen = false;
    ui.panel.hidden = true;
    stopSession({ silent: true });
    updateMini();
  }

  function minimizePanel() {
    state.panelOpen = false;
    ui.panel.hidden = true;
    stopSession({ silent: true });
    updateMini();
    if (playback.playing) toast('Air Focus continue en arrière-plan');
  }

  // ── Export des données ────────────────────────────────────────────────────
  function exportData() {
    const payload = {
      extension: 'Air Focus',
      exportedAt: new Date().toISOString(),
      config: cfg,
      stats: LIB.statsSummary(stats, dayKey()),
      days: stats.days,
    };
    try {
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `air-focus-${dayKey()}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Export prêt');
    } catch {
      toast('Export impossible');
    }
  }

  // ── Liaison des contrôles fixes ───────────────────────────────────────────
  ui.tabs.querySelectorAll('button').forEach((button) => {
    button.addEventListener('click', () => {
      if (state.session) stopSession({ silent: true });
      state.view = button.dataset.view;
      renderView();
    });
  });
  shadow.getElementById('af-close').addEventListener('click', closePanel);
  shadow.getElementById('af-minimize').addEventListener('click', minimizePanel);
  shadow.getElementById('af-mini-toggle').addEventListener('click', togglePlayback);
  shadow.getElementById('af-mini-open').addEventListener('click', () => openPanel());
  shadow.getElementById('af-mini-stop').addEventListener('click', () => {
    stopPlayback();
    toast('Lecteur arrêté');
  });

  ui.reminder.querySelectorAll('[data-remind]').forEach((button) => {
    button.addEventListener('click', () => {
      const action = button.dataset.remind;
      hideReminder();
      if (action === 'breathe') {
        openPanel('pause');
        startBreathing('coherence', 1);
      } else if (action === 'later') {
        usage.seconds = Math.max(0, cfg.reminderMinutes * 60 - 600);
        state.remindShown = false;
        saveUsage();
        renderChrome();
        toast('Rappel reporté de 10 minutes');
      } else {
        resetUsage();
        toast('Bien joué, jauge rechargée');
        renderView();
      }
    });
  });

  // ── Activité et visibilité ────────────────────────────────────────────────
  const onActivity = () => {
    lastInteraction = Date.now();
  };
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((event) =>
    document.addEventListener(event, onActivity, { passive: true, capture: true }),
  );
  let lastMove = 0;
  document.addEventListener(
    'mousemove',
    () => {
      const now = Date.now();
      if (now - lastMove > 1500) {
        lastMove = now;
        lastInteraction = now;
      }
    },
    { passive: true, capture: true },
  );

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      audio.suspend();
      stopVoice();
    } else {
      lastInteraction = Date.now();
      if (playback.playing && playback.owner === OWNER) audio.resume();
      renderChrome();
      updateMini();
    }
  });

  // ── Synchronisation entre sessions (apps d'Orbit) ─────────────────────────
  function listenStorage() {
    try {
      chrome?.storage?.onChanged?.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes[KEYS.config] && !state.writingConfig) {
          Object.assign(cfg, LIB.normalizeConfig(changes[KEYS.config].newValue));
          audio.setLevels();
          if (state.panelOpen) renderView();
          else renderChrome();
        }
        if (changes[KEYS.stats]) {
          stats = LIB.normalizeStats(changes[KEYS.stats].newValue);
          if (state.panelOpen && state.view === 'stats') renderView();
        }
        if (changes[KEYS.play] && !state.writingPlay) {
          const next = changes[KEYS.play].newValue || {};
          if (next.owner !== OWNER) {
            if (next.playing === false && playback.playing) {
              playback.playing = false;
              audio.stopNodes(0.4);
              updateMini();
              if (state.panelOpen) renderView();
            } else if (next.playing && playback.owner === OWNER) {
              // Une autre app a pris la main : on se met en retrait.
              playback.playing = false;
              audio.stopNodes(0.4);
              updateMini();
              if (state.panelOpen) renderView();
            }
          }
        }
      });
    } catch {
      /* ignore */
    }
  }

  // ── Menu contextuel d'Orbit et raccourci ──────────────────────────────────
  const root = document.documentElement;
  root.addEventListener('orbit:ctx-refresh', () => {
    let items = [];
    try {
      items = JSON.parse(root.getAttribute('data-orbit-ctx') || '[]');
    } catch {
      items = [];
    }
    items.push({ id: 'airFocusOpen', label: 'Air Focus — ouvrir' });
    items.push({ id: 'airFocusBreathe', label: 'Air Focus — respirer 1 min' });
    root.setAttribute('data-orbit-ctx', JSON.stringify(items));
  });
  root.addEventListener('orbit:ctx-action', (event) => {
    // `airFocus` est l'identifiant déclaré dans `orbit.launcher` : c'est ce
    // qu'Orbit envoie quand on clique sur l'icône de l'extension.
    if (event.detail?.id === 'airFocus') {
      if (state.panelOpen) closePanel();
      else openPanel();
    } else if (event.detail?.id === 'airFocusOpen') openPanel();
    else if (event.detail?.id === 'airFocusBreathe') {
      openPanel('pause');
      startBreathing('coherence', 1);
    }
  });

  document.addEventListener(
    'keydown',
    (event) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 'a' || event.key === 'A')) {
        const target = event.target;
        const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
        if (typing) return;
        event.preventDefault();
        event.stopPropagation();
        if (state.panelOpen) closePanel();
        else openPanel();
      } else if (event.key === 'Escape' && state.panelOpen) {
        closePanel();
      }
    },
    true,
  );

  // ── Démarrage ─────────────────────────────────────────────────────────────
  storageGet([KEYS.config, KEYS.stats, KEYS.usage, KEYS.play], (res) => {
    Object.assign(cfg, LIB.normalizeConfig(res[KEYS.config]));
    stats = LIB.normalizeStats(res[KEYS.stats]);
    const storedUsage = res[KEYS.usage];
    if (storedUsage && storedUsage.day === dayKey() && Date.now() - (storedUsage.updatedAt || 0) < 300000) {
      usage.seconds = Math.max(0, Number(storedUsage.seconds) || 0);
      usage.day = storedUsage.day;
      lastInteraction = Date.now();
    }
    const storedPlay = res[KEYS.play];
    if (storedPlay && storedPlay.boostId) {
      playback.boostId = LIB.boostById(storedPlay.boostId).id;
      playback.timerMin = Number(storedPlay.timerMin) || 15;
      playback.ambient = storedPlay.ambient || LIB.boostById(playback.boostId).ambient;
      playback.music = storedPlay.music || LIB.boostById(playback.boostId).music;
      playback.hz = Number(storedPlay.hz) || LIB.boostById(playback.boostId).hz;
      cfg.lastBoost = playback.boostId;
      cfg.lastAmbient = playback.ambient;
      cfg.lastMusic = playback.music;
      cfg.customHz = playback.hz;
      // La lecture ne reprend pas toute seule après une navigation : le
      // navigateur l'exigerait de toute façon (pas de geste utilisateur).
      // Le Boost reste sélectionné, prêt à repartir d'un clic.
    }
    renderChrome();
    updateMini();
    bindMediaSession();
    beginUsageClock();
    setInterval(updateClocks, 1000);
    console.log('[air-focus] Air Focus actif (Alt+A, ou clic sur l’extension)');
  });

  listenStorage();
})();
