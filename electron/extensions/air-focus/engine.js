// Air Focus — moteur audio, partagé entre la page (content.js) et Orbit
// (src/lib/airFocusHost.js), qui le fait jouer hors des pages quand il le peut.
// Script classique : s'expose sur `globalThis.AirFocusEngine` (après lib.js).
//
//   const audio = AirFocusEngine.create(cfg, { ownMusic });
//   audio.start({ hz, ambient, music, band }) · audio.stopNodes(fade)
//   audio.setLevels() · audio.startBinaural(hz) · audio.suspend()/resume()
//
// `cfg` est lu à chaque appel (levels, masterVolume, beatMode) : le modifier
// puis appeler setLevels()/startBinaural() suffit.
(function (root) {
  'use strict';

  function createEngine(cfg, options) {
    const LIB = root.AirFocus;
    const opts = options || {};

    // ── Moteur audio ──────────────────────────────────────────────────────────
    //
    // Trois couches, chacune sur son curseur : battements, ambiance, musique.
    //
    // L'ambiance et la musique ne sont plus des boucles courtes : ce sont des
    // FLUX de segments (≈ 25–30 s) calculés hors ligne (OfflineAudioContext),
    // chacun différent du précédent, et enchaînés sans couture :
    //   • ambiance — segments qui se chevauchent en fondu (aucun point de
    //     raccord audible, aucune répétition) ;
    //   • musique — 8 mesures composées par lib.js (composeSegment), jouées par
    //     des instruments de synthèse, dont la queue de réverbération déborde
    //     naturellement sur le segment suivant.
    // Le segment suivant est préparé pendant que l'actuel joue. Le réveil vient
    // de l'horloge AUDIO (fin d'un nœud silencieux), pas d'un minuteur : une
    // page en arrière-plan bride les minuteurs, pas les événements audio.
    //
    // Les battements sont accordés sur la tonique de la musique (130–220 Hz) et
    // enrichis d'une harmonique : ils se fondent dans l'harmonie au lieu de
    // bourdonner à côté. Sans casque, le mode « enceintes » remplace le
    // binaural (inaudible sur haut-parleurs) par une pulsation douce.
    const audio = {
      ctx: null,
      master: null,
      playGain: null,
      layers: {},
      bin: [],
      binGains: [],
      streams: {},
      token: 0,
      key: 0,
      energy: 1,

      ensure() {
        if (this.ctx) return;
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC({ latencyHint: 'playback' });
        // Un limiteur en bout de chaîne : même avec tous les curseurs à 100 %,
        // les trois couches additionnées ne peuvent pas écrêter.
        this.limiter = this.ctx.createDynamicsCompressor();
        this.limiter.threshold.value = -10;
        this.limiter.knee.value = 8;
        this.limiter.ratio.value = 10;
        this.limiter.attack.value = 0.005;
        this.limiter.release.value = 0.3;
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
        // Battements : un filtre doux (pas d'arête) puis le curseur.
        this.binFilter = this.ctx.createBiquadFilter();
        this.binFilter.type = 'lowpass';
        this.binFilter.frequency.value = 900;
        this.binFilter.connect(this.layers.binaural);
        this.binBus = this.ctx.createChannelMerger(2);
        this.binBus.connect(this.binFilter);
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
        for (const gain of this.binGains) {
          try {
            gain.gain.cancelScheduledValues(now);
            gain.gain.setValueAtTime(gain.gain.value, now);
            gain.gain.linearRampToValueAtTime(0, now + fade);
          } catch {
            /* ignore */
          }
        }
        for (const node of this.bin) {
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
        this.stopBinaural(fade);
        for (const stream of Object.values(this.streams)) stream?.stop(now + fade + 0.05);
        this.streams = {};
        this.playGain.gain.cancelScheduledValues(now);
        this.playGain.gain.setValueAtTime(this.playGain.gain.value, now);
        this.playGain.gain.linearRampToValueAtTime(0, now + fade);
      },

      async start(conf) {
        this.ensure();
        if (!this.ctx) return false;
        await this.ctx.resume();
        this.stopNodes(0.2);
        this.token += 1;
        const token = this.token;
        // Une tonalité par séance : musique et battements la partagent.
        this.key = LIB.MUSIC_KEYS[Math.floor(Math.random() * LIB.MUSIC_KEYS.length)];
        this.progressionSeed = Math.floor(Math.random() * 4);
        this.energy = LIB.bandEnergy(conf.band);
        const streams = {};
        if (conf.ambient && conf.ambient !== 'none') {
          streams.ambient = createStream(this.ctx, this.layers.ambient, (index) => renderAmbience(conf.ambient, index, this.ctx.sampleRate));
        }
        if (conf.music === 'own') {
          // Fichiers de l'utilisateur, fournis par l'hôte (Orbit) : enchaînés en
          // fondu, au même niveau que la musique générée.
          if (typeof opts.ownMusic === 'function') {
            streams.music = createStream(this.ctx, this.layers.music, (index) => renderOwn(this.ctx, index));
          }
        } else if (conf.music && conf.music !== 'none') {
          const key = this.key;
          const energy = this.energy;
          streams.music = createStream(this.ctx, this.layers.music, (index) =>
            renderMusic(conf.music, { key, energy, index }, this.ctx.sampleRate));
        }
        this.streams = streams;
        const now = this.ctx.currentTime;
        this.playGain.gain.cancelScheduledValues(now);
        this.playGain.gain.setValueAtTime(0, now);
        this.playGain.gain.linearRampToValueAtTime(1, now + 1.5);
        // Les battements partent tout de suite ; chaque couche entre en fondu
        // dès que son premier segment est prêt (sans s'attendre l'une l'autre).
        this.startBinaural(conf.hz);
        for (const stream of Object.values(streams)) {
          stream.prime().then(() => {
            if (token === this.token) stream.begin(this.ctx.currentTime + 0.05);
          });
        }
        return true;
      },

      startBinaural(hz) {
        if (!this.ctx) return;
        this.stopBinaural(0.3);
        const carrier = LIB.carrierHz(this.key);
        const beat = Math.max(1, Number(hz) || 8);
        const now = this.ctx.currentTime;
        const fadeIn = now + 2.5;
        const add = (node, gain) => {
          this.bin.push(node);
          if (gain) this.binGains.push(gain);
        };

        if (cfg.beatMode === 'speakers') {
          // Pulsation isochrone douce : même son dans les deux oreilles, dont le
          // volume ondule à la fréquence du battement (sinus, pas de créneau).
          const tone = this.ctx.createGain();
          tone.gain.value = 0;
          tone.gain.linearRampToValueAtTime(0.07, fadeIn);
          const pulse = this.ctx.createGain();
          pulse.gain.value = 0.55;
          const lfo = this.ctx.createOscillator();
          const depth = this.ctx.createGain();
          lfo.frequency.value = beat;
          depth.gain.value = 0.45;
          lfo.connect(depth);
          depth.connect(pulse.gain);
          [[carrier, 1], [carrier * 2, 0.3]].forEach(([freq, level]) => {
            const osc = this.ctx.createOscillator();
            const g = this.ctx.createGain();
            osc.frequency.value = freq;
            g.gain.value = level;
            osc.connect(g);
            g.connect(pulse);
            osc.start();
            add(osc);
          });
          pulse.connect(tone);
          tone.connect(this.binBus, 0, 0);
          tone.connect(this.binBus, 0, 1);
          lfo.start();
          add(lfo, tone);
          return;
        }

        // Binaural : porteuse et harmonique, chacune décalée de ±battement/2
        // entre les oreilles (le battement perçu reste `beat` sur les deux).
        [[carrier, 0.075], [carrier * 2, 0.025]].forEach(([freq, level]) => {
          [
            { f: freq - beat / 2, channel: 0 },
            { f: freq + beat / 2, channel: 1 },
          ].forEach(({ f, channel }) => {
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = Math.max(20, f);
            gain.gain.value = 0;
            gain.gain.linearRampToValueAtTime(level, fadeIn);
            osc.connect(gain);
            gain.connect(this.binBus, 0, channel);
            osc.start();
            add(osc, gain);
          });
        });
        // Une respiration très lente du volume : un son parfaitement fixe
        // fatigue l'oreille en quelques minutes.
        const breath = this.ctx.createOscillator();
        const breathDepth = this.ctx.createGain();
        breath.frequency.value = 0.05;
        breathDepth.gain.value = 0.012;
        breath.connect(breathDepth);
        for (const gain of this.binGains) breathDepth.connect(gain.gain);
        breath.start();
        add(breath);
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

    // ── Flux de segments ───────────────────────────────────────────────────────
    // `render(index)` → Promise<{ buffer, step }> : `step` = durée après laquelle
    // le segment suivant doit commencer (le reste du buffer chevauche).
    function createStream(ctx, destination, render) {
      const sources = [];
      let index = 0;
      let nextAt = 0;
      let pending = null;
      let stopped = false;
      let prevGain = null;
      let first = true;
      let failures = 0;

      const prepare = () => {
        if (!pending) {
          pending = render(index).then((seg) => {
            if (seg?.buffer) {
              // Niveau d'un segment à l'autre : on suit la sonie mesurée, mais
              // sans saut de plus de ±2 dB (un segment plus dense ne doit pas
              // faire baisser brusquement le suivant).
              const gain = seg.gain || 1;
              seg.gain = prevGain === null ? gain : Math.min(prevGain * 1.26, Math.max(prevGain / 1.26, gain));
              prevGain = seg.gain;
            }
            return seg;
          }).catch((err) => {
            console.warn('[air-focus] segment audio indisponible', err);
            return null;
          });
          index += 1;
        }
        return pending;
      };

      // Joue le segment préparé à `nextAt`, puis prépare le suivant et demande
      // à l'horloge audio de nous réveiller un peu avant la fin.
      const schedule = async () => {
        if (stopped) return;
        const seg = await prepare();
        pending = null;
        if (stopped) return;
        if (!seg?.buffer) {
          // Rendu raté : on réessaie un peu plus tard… trois fois au plus (un
          // fichier illisible ne doit pas tourner en boucle).
          failures += 1;
          if (failures > 3) return;
          nextAt = Math.max(nextAt, ctx.currentTime + 1);
          wakeAt(nextAt - 0.5);
          return;
        }
        failures = 0;
        const at = Math.max(nextAt, ctx.currentTime + 0.05);
        const source = ctx.createBufferSource();
        const gain = ctx.createGain();
        if (first) {
          // Entrée en fondu : la couche arrive en douceur, même en retard.
          gain.gain.setValueAtTime(0, at);
          gain.gain.linearRampToValueAtTime(seg.gain, at + 2.5);
          first = false;
        } else {
          gain.gain.value = seg.gain;
        }
        source.buffer = seg.buffer;
        source.connect(gain);
        gain.connect(destination);
        source.start(at);
        source.onended = () => {
          const i = sources.indexOf(source);
          if (i !== -1) sources.splice(i, 1);
          try {
            gain.disconnect();
          } catch {
            /* ignore */
          }
        };
        sources.push(source);
        nextAt = at + seg.step;
        prepare();
        // Réveil 12 s avant le prochain départ : le rendu (1 à 5 s) a toute la
        // marge voulue, même sur une machine chargée.
        wakeAt(nextAt - 12);
      };

      const wakeAt = (time) => {
        if (stopped) return;
        const tick = ctx.createConstantSource();
        const silent = ctx.createGain();
        silent.gain.value = 0;
        tick.connect(silent);
        silent.connect(ctx.destination);
        tick.onended = () => {
          try {
            silent.disconnect();
          } catch {
            /* ignore */
          }
          schedule();
        };
        tick.start();
        tick.stop(Math.max(ctx.currentTime + 0.1, time));
      };

      return {
        prime: () => prepare(),
        begin(at) {
          nextAt = at;
          schedule();
        },
        stop(at) {
          stopped = true;
          for (const source of sources) {
            try {
              source.stop(at);
            } catch {
              /* déjà arrêté */
            }
          }
        },
      };
    }

    // ── Outils de synthèse (hors ligne) ────────────────────────────────────────
    const RND = (min, max) => min + Math.random() * (max - min);
    const midiToHz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

    // Bruits stéréo (canaux indépendants : de la largeur, pas un son au centre),
    // calculés une fois par couleur et réutilisés avec un point de départ au
    // hasard.
    const noiseCache = new Map();
    function noise(sampleRate, color) {
      const key = `${color}:${sampleRate}`;
      if (noiseCache.has(key)) return noiseCache.get(key);
      const seconds = 6;
      const frames = Math.floor(sampleRate * seconds);
      const buffer = new AudioBuffer({ length: frames, numberOfChannels: 2, sampleRate });
      for (let ch = 0; ch < 2; ch += 1) {
        const data = buffer.getChannelData(ch);
        let last = 0;
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        for (let i = 0; i < frames; i += 1) {
          const white = Math.random() * 2 - 1;
          if (color === 'brown') {
            last = (last + 0.02 * white) / 1.02;
            data[i] = last * 3.5;
          } else if (color === 'pink') {
            b0 = 0.99765 * b0 + white * 0.099046;
            b1 = 0.963 * b1 + white * 0.2965164;
            b2 = 0.57 * b2 + white * 1.0526913;
            data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.11;
          } else {
            data[i] = white * 0.5;
          }
        }
        // Raccord sans clic (le buffer tourne en boucle).
        const fade = Math.floor(sampleRate * 0.05);
        for (let i = 0; i < fade; i += 1) {
          const t = i / fade;
          data[i] = data[i] * t + data[frames - fade + i] * (1 - t);
        }
      }
      noiseCache.set(key, buffer);
      return buffer;
    }

    // Réponse impulsionnelle de réverbération : bruit stéréo qui décroît, assombri
    // au fil du temps (les aigus meurent plus vite, comme dans une vraie pièce).
    const reverbCache = new Map();
    function impulse(sampleRate, seconds, decay, darkness) {
      const key = `${sampleRate}:${seconds}:${decay}:${darkness}`;
      if (reverbCache.has(key)) return reverbCache.get(key);
      const frames = Math.floor(sampleRate * seconds);
      const buffer = new AudioBuffer({ length: frames, numberOfChannels: 2, sampleRate });
      const predelay = Math.floor(sampleRate * 0.012);
      for (let ch = 0; ch < 2; ch += 1) {
        const data = buffer.getChannelData(ch);
        let lp = 0;
        for (let i = predelay; i < frames; i += 1) {
          const t = (i - predelay) / frames;
          const coeff = Math.min(0.97, darkness * t + 0.15);
          lp = lp * coeff + (Math.random() * 2 - 1) * (1 - coeff);
          data[i] = lp * Math.pow(1 - t, decay) * 2.2;
        }
      }
      reverbCache.set(key, buffer);
      return buffer;
    }

    // Chaîne de sortie d'un segment : sec + réverbération, puis limiteur doux.
    function busFor(ctx, { reverbSeconds = 2.8, wet = 0.3, decay = 3, darkness = 0.85, lowpass = 16000 } = {}) {
      const out = ctx.createGain();
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = lowpass;
      out.connect(tone);
      const dry = ctx.createGain();
      dry.gain.value = 1;
      tone.connect(dry);
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 3;
      comp.attack.value = 0.02;
      comp.release.value = 0.4;
      dry.connect(comp);
      const send = ctx.createGain();
      send.gain.value = wet;
      const verb = ctx.createConvolver();
      verb.buffer = impulse(ctx.sampleRate, reverbSeconds, decay, darkness);
      tone.connect(send);
      send.connect(verb);
      verb.connect(comp);
      comp.connect(ctx.destination);
      return out;
    }

    function panTo(ctx, node, pan, destination) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan || 0));
      node.connect(panner);
      panner.connect(destination);
      return panner;
    }

    // Bruit filtré qui joue en continu sur tout le segment.
    function noiseBed(ctx, out, color, level, filters = [], seconds) {
      const source = ctx.createBufferSource();
      source.buffer = noise(ctx.sampleRate, color);
      source.loop = true;
      let node = source;
      for (const f of filters) {
        const biquad = ctx.createBiquadFilter();
        biquad.type = f.type;
        biquad.frequency.value = f.freq;
        if (f.q) biquad.Q.value = f.q;
        if (f.gain) biquad.gain.value = f.gain;
        node.connect(biquad);
        node = biquad;
      }
      const gain = ctx.createGain();
      gain.gain.value = level;
      node.connect(gain);
      gain.connect(out);
      source.start(0, RND(0, 5));
      source.stop(seconds);
      return gain;
    }

    // Courbe lente et aléatoire (vent, houle) : des points tous les `every` s.
    function wander(param, seconds, min, max, every) {
      param.setValueAtTime(RND(min, max), 0);
      for (let t = every; t < seconds + every; t += every * RND(0.6, 1.4)) {
        param.linearRampToValueAtTime(RND(min, max), t);
      }
    }

    // Grain de bruit court, filtré (goutte, crépitement, brindille).
    function grain(ctx, out, at, { freq, q = 4, length = 0.02, level = 0.1, pan = 0, type = 'bandpass', color = 'white' }) {
      const source = ctx.createBufferSource();
      source.buffer = noise(ctx.sampleRate, color);
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(level, at + 0.0015);
      gain.gain.setTargetAtTime(0, at + 0.002, length / 3);
      source.connect(filter);
      filter.connect(gain);
      panTo(ctx, gain, pan, out);
      source.start(at, RND(0, 5));
      source.stop(at + length * 2 + 0.05);
    }

    // Des centaines de petits sons (gouttes, crépitements) : calculés
    // directement dans un seul buffer plutôt qu'avec un nœud audio chacun —
    // dix fois plus rapide, et rien ne surcharge la page.
    //   ping  : bulle de goutte (sinus qui monte légèrement et s'éteint vite)
    //   noise : bruit bref passé dans un résonateur (crépitement, vinyle)
    function scatter(ctx, out, seconds, grains) {
      const sr = ctx.sampleRate;
      const buffer = new AudioBuffer({ length: Math.ceil(sr * seconds), numberOfChannels: 2, sampleRate: sr });
      const L = buffer.getChannelData(0);
      const R = buffer.getChannelData(1);
      for (const g of grains) {
        const start = Math.floor(g.at * sr);
        const len = Math.min(Math.floor(g.length * 5 * sr), L.length - start);
        if (len <= 0) continue;
        const pan = Math.max(-1, Math.min(1, g.pan || 0));
        const gl = Math.cos((pan + 1) * Math.PI / 4) * g.level;
        const gr = Math.sin((pan + 1) * Math.PI / 4) * g.level;
        const tau = g.length * sr;
        if (g.type === 'ping') {
          let phase = 0;
          for (let i = 0; i < len; i += 1) {
            const f = g.freq * (1 + (g.chirp || 0) * (i / len));
            phase += (2 * Math.PI * f) / sr;
            const attack = i < 40 ? i / 40 : 1;
            const v = Math.sin(phase) * Math.exp(-i / tau) * attack;
            L[start + i] += v * gl;
            R[start + i] += v * gr;
          }
        } else {
          // Résonateur passe-bande (RBJ) appliqué à un bruit qui s'éteint.
          const w0 = (2 * Math.PI * g.freq) / sr;
          const alpha = Math.sin(w0) / (2 * (g.q || 2));
          const a0 = 1 + alpha;
          const b0 = alpha / a0;
          const a1 = (-2 * Math.cos(w0)) / a0;
          const a2 = (1 - alpha) / a0;
          let x1 = 0;
          let x2 = 0;
          let y1 = 0;
          let y2 = 0;
          for (let i = 0; i < len; i += 1) {
            const x = (Math.random() * 2 - 1) * Math.exp(-i / tau);
            const y = b0 * x - b0 * x2 - a1 * y1 - a2 * y2;
            x2 = x1;
            x1 = x;
            y2 = y1;
            y1 = y;
            L[start + i] += y * gl * 3;
            R[start + i] += y * gr * 3;
          }
        }
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(out);
      source.start(0);
    }

    // ── Ambiances ─────────────────────────────────────────────────────────────
    const AMBIENT_STEP = 24; // secondes entre deux départs
    const AMBIENT_FADE = 4; // chevauchement en fondu

    function buildAmbience(ctx, id, seconds) {
      const out = busFor(ctx, id === 'cafe'
        ? { reverbSeconds: 1.6, wet: 0.35, decay: 4 }
        : id === 'forest' || id === 'night'
          ? { reverbSeconds: 3.2, wet: 0.28, decay: 2.5, darkness: 0.9 }
          : { reverbSeconds: 2, wet: 0.12, decay: 4 });

      if (id === 'rain') {
        // Rideau de pluie : souffle large + grave, puis des milliers de gouttes
        // (grains de bruit filtrés), quelques-unes proches, plus « plic ».
        noiseBed(ctx, out, 'white', 0.18, [{ type: 'highpass', freq: 500 }, { type: 'lowpass', freq: 7000 }, { type: 'peaking', freq: 2600, q: 0.8, gain: 3 }], seconds);
        const swell = noiseBed(ctx, out, 'pink', 0.3, [{ type: 'lowpass', freq: 900 }], seconds);
        wander(swell.gain, seconds, 0.22, 0.38, 5);
        noiseBed(ctx, out, 'brown', 0.35, [{ type: 'lowpass', freq: 220 }], seconds);
        const drops = [];
        for (let i = 0; i < seconds * 45; i += 1) {
          drops.push({ type: 'noise', at: RND(0, seconds), freq: RND(2500, 7000), q: RND(1.5, 4), length: RND(0.003, 0.009), level: RND(0.04, 0.12), pan: RND(-0.95, 0.95) });
        }
        for (let i = 0; i < seconds * 3; i += 1) {
          // Gouttes proches : la petite bulle qui « plique ».
          drops.push({ type: 'ping', at: RND(0, seconds), freq: RND(1400, 3200), chirp: RND(0.2, 0.6), length: RND(0.006, 0.016), level: RND(0.02, 0.06), pan: RND(-0.7, 0.7) });
        }
        scatter(ctx, out, seconds, drops);
      } else if (id === 'ocean') {
        // Ressac lointain constant + vagues irrégulières qui montent, se brisent
        // (le filtre s'ouvre, l'écume siffle) et se retirent en traversant
        // l'espace stéréo.
        noiseBed(ctx, out, 'brown', 0.3, [{ type: 'lowpass', freq: 380 }], seconds);
        for (let t = RND(-2, 1); t < seconds; t += RND(6.5, 11)) {
          const at = Math.max(0, t);
          const rise = RND(2.2, 3.5);
          const fall = RND(4, 6);
          const source = ctx.createBufferSource();
          source.buffer = noise(ctx.sampleRate, 'pink');
          source.loop = true;
          const filter = ctx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(250, at);
          filter.frequency.linearRampToValueAtTime(RND(1800, 3200), at + rise);
          filter.frequency.exponentialRampToValueAtTime(300, at + rise + fall);
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0.0001, at);
          gain.gain.linearRampToValueAtTime(RND(0.6, 0.9), at + rise);
          gain.gain.exponentialRampToValueAtTime(0.0001, at + rise + fall);
          const panner = ctx.createStereoPanner();
          const from = RND(-0.6, 0.6);
          panner.pan.setValueAtTime(from, at);
          panner.pan.linearRampToValueAtTime(-from * 0.6, at + rise + fall);
          source.connect(filter);
          filter.connect(gain);
          gain.connect(panner);
          panner.connect(out);
          source.start(at, RND(0, 5));
          source.stop(at + rise + fall + 0.1);
          // Écume au moment où la vague se brise.
          const foam = ctx.createBufferSource();
          foam.buffer = noise(ctx.sampleRate, 'white');
          const hp = ctx.createBiquadFilter();
          hp.type = 'highpass';
          hp.frequency.value = 3000;
          const fg = ctx.createGain();
          fg.gain.setValueAtTime(0.0001, at + rise * 0.8);
          fg.gain.linearRampToValueAtTime(RND(0.05, 0.09), at + rise + 0.3);
          fg.gain.exponentialRampToValueAtTime(0.0001, at + rise + fall * 0.8);
          foam.connect(hp);
          hp.connect(fg);
          panTo(ctx, fg, -from * 0.3, out);
          foam.start(at + rise * 0.8, RND(0, 5));
          foam.stop(at + rise + fall);
        }
      } else if (id === 'forest') {
        // Vent dans les feuilles (filtre qui erre), et des oiseaux : phrases de
        // pépiements, trilles et sifflets, chacun à sa place dans l'espace.
        const wind = ctx.createBufferSource();
        wind.buffer = noise(ctx.sampleRate, 'pink');
        wind.loop = true;
        const band = ctx.createBiquadFilter();
        band.type = 'bandpass';
        band.Q.value = 0.6;
        wander(band.frequency, seconds, 350, 1400, 3);
        const wg = ctx.createGain();
        wander(wg.gain, seconds, 0.12, 0.32, 4);
        wind.connect(band);
        band.connect(wg);
        wg.connect(out);
        wind.start(0, RND(0, 5));
        wind.stop(seconds);
        noiseBed(ctx, out, 'brown', 0.12, [{ type: 'lowpass', freq: 300 }], seconds);
        const birds = Array.from({ length: 4 }, () => ({
          pan: RND(-0.85, 0.85),
          base: RND(2200, 4200),
          kind: ['chirp', 'trill', 'whistle'][Math.floor(RND(0, 3))],
          level: RND(0.02, 0.05),
        }));
        for (let t = RND(0, 2); t < seconds - 1; t += RND(1.5, 4.5)) {
          birdPhrase(ctx, out, t, birds[Math.floor(RND(0, birds.length))]);
        }
      } else if (id === 'fire') {
        // Grondement sourd qui respire, souffle des flammes, crépitements en
        // grappes et quelques éclats plus graves (bois qui craque).
        const roar = noiseBed(ctx, out, 'brown', 0.45, [{ type: 'lowpass', freq: 260 }], seconds);
        wander(roar.gain, seconds, 0.32, 0.55, 1.5);
        const hiss = noiseBed(ctx, out, 'pink', 0.05, [{ type: 'bandpass', freq: 1800, q: 0.7 }], seconds);
        wander(hiss.gain, seconds, 0.02, 0.07, 0.8);
        const sparks = [];
        for (let t = 0.1; t < seconds; t += RND(0.05, 0.9)) {
          const burst = Math.floor(RND(1, 6));
          const pan = RND(-0.5, 0.5);
          for (let k = 0; k < burst; k += 1) {
            sparks.push({ type: 'noise', at: t + k * RND(0.008, 0.04), freq: RND(1500, 5000), q: RND(1, 3), length: RND(0.0008, 0.003), level: RND(0.06, 0.25), pan: pan + RND(-0.1, 0.1) });
          }
        }
        for (let t = RND(0.5, 2); t < seconds; t += RND(1.5, 4)) {
          // Bois qui craque : plus grave, plus long.
          sparks.push({ type: 'noise', at: t, freq: RND(300, 900), q: 2.5, length: RND(0.01, 0.025), level: RND(0.2, 0.35), pan: RND(-0.4, 0.4) });
        }
        scatter(ctx, out, seconds, sparks);
      } else if (id === 'night') {
        // Grillons : chaque insecte a sa hauteur, son rythme et sa place ; ses
        // stridulations sont des impulsions douces (pas de signal carré).
        noiseBed(ctx, out, 'brown', 0.18, [{ type: 'lowpass', freq: 200 }], seconds);
        const air = noiseBed(ctx, out, 'pink', 0.04, [{ type: 'bandpass', freq: 600, q: 0.5 }], seconds);
        wander(air.gain, seconds, 0.02, 0.06, 5);
        const crickets = Array.from({ length: 4 }, (_, i) => ({
          freq: RND(3900, 5100),
          every: RND(0.55, 1.1),
          pulses: Math.floor(RND(2, 5)),
          level: i === 0 ? 0.035 : RND(0.008, 0.02),
          pan: RND(-0.9, 0.9),
        }));
        for (const c of crickets) {
          const osc = ctx.createOscillator();
          osc.frequency.value = c.freq;
          const gate = ctx.createGain();
          gate.gain.value = 0;
          osc.connect(gate);
          panTo(ctx, gate, c.pan, out);
          for (let t = RND(0, c.every); t < seconds; t += c.every * RND(0.9, 1.1)) {
            if (Math.random() < 0.12) continue; // silences : un vrai grillon s'arrête
            for (let p = 0; p < c.pulses; p += 1) {
              const at = t + p * 0.032;
              gate.gain.setTargetAtTime(c.level, at, 0.003);
              gate.gain.setTargetAtTime(0, at + 0.014, 0.004);
            }
          }
          osc.start(0);
          osc.stop(seconds);
        }
      } else if (id === 'cafe') {
        // Brouhaha : plusieurs « voix » (bruit filtré sur des formants, modulé
        // au rythme des syllabes), salle réverbérante, tasses et cuillères.
        noiseBed(ctx, out, 'pink', 0.1, [{ type: 'bandpass', freq: 500, q: 0.6 }], seconds);
        for (let v = 0; v < 6; v += 1) {
          const source = ctx.createBufferSource();
          source.buffer = noise(ctx.sampleRate, 'pink');
          source.loop = true;
          const formant = ctx.createBiquadFilter();
          formant.type = 'bandpass';
          formant.Q.value = RND(2, 4);
          wander(formant.frequency, seconds, 350, 1400, 0.25);
          const voice = ctx.createGain();
          voice.gain.setValueAtTime(0, 0);
          let t = RND(0, 2);
          while (t < seconds) {
            const talk = RND(1.5, 5);
            for (let s = t; s < Math.min(seconds, t + talk); s += RND(0.12, 0.3)) {
              voice.gain.setTargetAtTime(RND(0.05, 0.14), s, 0.03);
              voice.gain.setTargetAtTime(RND(0.01, 0.04), s + 0.09, 0.04);
            }
            voice.gain.setTargetAtTime(0, t + talk, 0.1);
            t += talk + RND(0.8, 3);
          }
          source.connect(formant);
          formant.connect(voice);
          panTo(ctx, voice, RND(-0.8, 0.8), out);
          source.start(0, RND(0, 5));
          source.stop(seconds);
        }
        for (let t = RND(0.5, 3); t < seconds; t += RND(2.5, 7)) clink(ctx, out, t);
      } else if (id === 'brown') {
        const bed = noiseBed(ctx, out, 'brown', 0.6, [{ type: 'lowpass', freq: 1200 }], seconds);
        wander(bed.gain, seconds, 0.52, 0.62, 8);
      }
    }

    // Phrase d'oiseau : modulation de fréquence pour le timbre « vivant », et
    // glissandos rapides.
    function birdPhrase(ctx, out, at, bird) {
      const notes = bird.kind === 'trill' ? Math.floor(RND(6, 14)) : Math.floor(RND(2, 6));
      let t = at;
      for (let i = 0; i < notes; i += 1) {
        const osc = ctx.createOscillator();
        const mod = ctx.createOscillator();
        const modGain = ctx.createGain();
        const gain = ctx.createGain();
        const len = bird.kind === 'trill' ? RND(0.03, 0.05) : bird.kind === 'whistle' ? RND(0.2, 0.45) : RND(0.06, 0.12);
        const f0 = bird.base * RND(0.9, 1.15);
        const f1 = bird.kind === 'whistle' ? f0 * RND(0.7, 0.85) : f0 * RND(1.15, 1.5);
        osc.frequency.setValueAtTime(f0, t);
        osc.frequency.exponentialRampToValueAtTime(f1, t + len);
        mod.frequency.value = RND(35, 80);
        modGain.gain.value = f0 * 0.04;
        mod.connect(modGain);
        modGain.connect(osc.frequency);
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(bird.level, t + Math.min(0.02, len / 3));
        gain.gain.setTargetAtTime(0, t + len * 0.6, len / 4);
        osc.connect(gain);
        panTo(ctx, gain, bird.pan, out);
        osc.start(t);
        mod.start(t);
        osc.stop(t + len + 0.1);
        mod.stop(t + len + 0.1);
        t += len + (bird.kind === 'trill' ? RND(0.01, 0.025) : RND(0.05, 0.18));
      }
    }

    // Tasse ou cuillère : partiels inharmoniques, décroissance rapide.
    function clink(ctx, out, at) {
      const base = RND(2300, 3400);
      const pan = RND(-0.7, 0.7);
      for (const [ratio, level, decay] of [[1, 0.02, 0.25], [1.48, 0.012, 0.18], [2.33, 0.008, 0.12]]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = base * ratio;
        gain.gain.setValueAtTime(level, at);
        gain.gain.setTargetAtTime(0, at, decay / 3);
        osc.connect(gain);
        panTo(ctx, gain, pan, out);
        osc.start(at);
        osc.stop(at + decay * 2);
      }
    }

    // ── Instruments ────────────────────────────────────────────────────────────

    // Piano : synthèse additive avec inharmonicité (les partiels aigus sont un
    // peu « faux », comme sur une vraie corde), chaque partiel s'éteignant plus
    // vite que le précédent, et un petit bruit de marteau.
    function piano(ctx, out, ev) {
      const f = midiToHz(ev.midi);
      const vel = ev.vel;
      const sustain = Math.min(ev.dur + 0.3, 4.5);
      const body = ctx.createGain();
      body.gain.value = 1;
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 1800 + vel * 4000;
      body.connect(tone);
      panTo(ctx, tone, ev.pan, out);
      for (let n = 1; n <= 7; n += 1) {
        const freq = f * n * Math.sqrt(1 + 0.0004 * n * n);
        if (freq > 9000) break;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.frequency.value = freq;
        const level = (vel * 0.09) / Math.pow(n, 1.4);
        const decay = (2.6 * Math.pow(220 / Math.max(110, f), 0.4)) / Math.pow(n, 0.8);
        g.gain.setValueAtTime(0, ev.at);
        g.gain.linearRampToValueAtTime(level, ev.at + 0.004);
        g.gain.setTargetAtTime(0, ev.at + 0.005, decay / 3);
        g.gain.setTargetAtTime(0, ev.at + sustain, 0.08);
        osc.connect(g);
        g.connect(body);
        osc.start(ev.at);
        osc.stop(ev.at + sustain + 0.6);
      }
      grain(ctx, body, ev.at, { freq: 2200, q: 1, length: 0.01, level: vel * 0.03 });
    }

    // Piano électrique (type Rhodes) : synthèse FM, l'index de modulation
    // décroît (attaque « tine » brillante, puis son rond), léger trémolo.
    function epiano(ctx, out, ev) {
      const f = midiToHz(ev.midi);
      const end = ev.at + ev.dur;
      const carrier = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modGain = ctx.createGain();
      const amp = ctx.createGain();
      carrier.frequency.value = f;
      mod.frequency.value = f;
      modGain.gain.setValueAtTime(f * 1.6 * ev.vel, ev.at);
      modGain.gain.setTargetAtTime(f * 0.25, ev.at, 0.25);
      mod.connect(modGain);
      modGain.connect(carrier.frequency);
      // Le « tine » : un partiel aigu très bref.
      const tine = ctx.createOscillator();
      const tineGain = ctx.createGain();
      tine.frequency.value = f * 7;
      tineGain.gain.setValueAtTime(ev.vel * 0.012, ev.at);
      tineGain.gain.setTargetAtTime(0, ev.at, 0.05);
      tine.connect(tineGain);
      tineGain.connect(amp);
      amp.gain.setValueAtTime(0, ev.at);
      amp.gain.linearRampToValueAtTime(ev.vel * 0.11, ev.at + 0.006);
      amp.gain.setTargetAtTime(ev.vel * 0.05, ev.at + 0.01, 0.6);
      amp.gain.setTargetAtTime(0, end, 0.15);
      carrier.connect(amp);
      const trem = ctx.createStereoPanner();
      const lfo = ctx.createOscillator();
      const lfoDepth = ctx.createGain();
      lfo.frequency.value = 4.5;
      lfoDepth.gain.value = 0.25;
      lfo.connect(lfoDepth);
      lfoDepth.connect(trem.pan);
      trem.pan.value = ev.pan * 0.5;
      amp.connect(trem);
      trem.connect(out);
      for (const o of [carrier, mod, tine, lfo]) {
        o.start(ev.at);
        o.stop(end + 0.8);
      }
    }

    // Nappe : trois dents de scie désaccordées, filtre qui s'ouvre lentement,
    // longues attaque et relâche.
    function pad(ctx, out, ev) {
      const f = midiToHz(ev.midi);
      const end = ev.at + ev.dur;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.7;
      filter.frequency.setValueAtTime(500, ev.at);
      filter.frequency.linearRampToValueAtTime(1300, ev.at + ev.dur * 0.6);
      filter.frequency.linearRampToValueAtTime(700, end);
      const amp = ctx.createGain();
      const attackEnd = ev.at + Math.min(2.5, ev.dur * 0.4);
      amp.gain.setValueAtTime(0, ev.at);
      amp.gain.linearRampToValueAtTime(ev.vel * 0.05, attackEnd);
      amp.gain.setValueAtTime(ev.vel * 0.05, Math.max(attackEnd + 0.01, end - 1.5));
      amp.gain.linearRampToValueAtTime(0, end + 1.5);
      filter.connect(amp);
      panTo(ctx, amp, ev.pan, out);
      [-8, 0, 7].forEach((cents, i) => {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = f;
        osc.detune.value = cents;
        const spread = ctx.createStereoPanner();
        spread.pan.value = (i - 1) * 0.6;
        osc.connect(spread);
        spread.connect(filter);
        osc.start(ev.at);
        osc.stop(end + 1.6);
      });
    }

    function bass(ctx, out, ev) {
      const f = midiToHz(ev.midi);
      const end = ev.at + ev.dur;
      const osc = ctx.createOscillator();
      const harm = ctx.createOscillator();
      harm.type = 'triangle';
      osc.frequency.value = f;
      harm.frequency.value = f * 2;
      const hg = ctx.createGain();
      hg.gain.value = 0.15;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0, ev.at);
      amp.gain.linearRampToValueAtTime(ev.vel * 0.2, ev.at + 0.015);
      amp.gain.setTargetAtTime(ev.vel * 0.12, ev.at + 0.02, 0.3);
      amp.gain.setTargetAtTime(0, end, 0.08);
      osc.connect(filter);
      harm.connect(hg);
      hg.connect(filter);
      filter.connect(amp);
      amp.connect(out);
      for (const o of [osc, harm]) {
        o.start(ev.at);
        o.stop(end + 0.5);
      }
    }

    // Cloche (FM, rapport non entier) : brillante, longue décroissance.
    function bell(ctx, out, ev) {
      const f = midiToHz(ev.midi);
      const carrier = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modGain = ctx.createGain();
      const amp = ctx.createGain();
      carrier.frequency.value = f;
      mod.frequency.value = f * 3.5;
      modGain.gain.setValueAtTime(f * 2, ev.at);
      modGain.gain.setTargetAtTime(f * 0.2, ev.at, 0.4);
      mod.connect(modGain);
      modGain.connect(carrier.frequency);
      amp.gain.setValueAtTime(0, ev.at);
      amp.gain.linearRampToValueAtTime(ev.vel * 0.06, ev.at + 0.005);
      amp.gain.setTargetAtTime(0, ev.at + 0.01, 1.1);
      carrier.connect(amp);
      panTo(ctx, amp, ev.pan, out);
      carrier.start(ev.at);
      mod.start(ev.at);
      carrier.stop(ev.at + 5);
      mod.stop(ev.at + 5);
    }

    // Batterie lo-fi feutrée : grosse caisse ronde, caisse claire mate,
    // charleston court ; le tout passe ensuite par un filtre « cassette ».
    function drum(ctx, out, ev) {
      if (ev.inst === 'kick') {
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();
        osc.frequency.setValueAtTime(110, ev.at);
        osc.frequency.exponentialRampToValueAtTime(42, ev.at + 0.12);
        amp.gain.setValueAtTime(ev.vel * 0.5, ev.at);
        amp.gain.setTargetAtTime(0, ev.at + 0.01, 0.09);
        osc.connect(amp);
        amp.connect(out);
        osc.start(ev.at);
        osc.stop(ev.at + 0.5);
      } else if (ev.inst === 'snare') {
        grain(ctx, out, ev.at, { freq: 1600, q: 0.8, length: 0.12, level: ev.vel * 0.18, pan: ev.pan, color: 'pink' });
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = 185;
        const amp = ctx.createGain();
        amp.gain.setValueAtTime(ev.vel * 0.08, ev.at);
        amp.gain.setTargetAtTime(0, ev.at, 0.03);
        osc.connect(amp);
        amp.connect(out);
        osc.start(ev.at);
        osc.stop(ev.at + 0.2);
      } else {
        grain(ctx, out, ev.at, { freq: 8000, q: 0.7, type: 'highpass', length: 0.025, level: ev.vel * 0.06, pan: ev.pan });
      }
    }

    const INSTRUMENTS = { piano, epiano, pad, bass, bell, kick: drum, snare: drum, hat: drum };

    function buildMusic(ctx, plan, trackId) {
      const out = busFor(ctx, trackId === 'ambient'
        ? { reverbSeconds: 5, wet: 0.55, decay: 2.2, darkness: 0.9 }
        : trackId === 'piano'
          ? { reverbSeconds: 3.2, wet: 0.35, decay: 2.8 }
          : { reverbSeconds: 2, wet: 0.22, decay: 3.5, lowpass: 9000 });
      // Batterie et touches lo-fi sur un bus « cassette » un peu sombre.
      let drums = out;
      if (trackId === 'lofi') {
        drums = ctx.createBiquadFilter();
        drums.type = 'lowpass';
        drums.frequency.value = 5200;
        const drumLevel = ctx.createGain();
        drumLevel.gain.value = 0.8;
        drums.connect(drumLevel);
        drumLevel.connect(out);
        // Craquements de vinyle, très discrets.
        noiseBed(ctx, out, 'pink', 0.012, [{ type: 'bandpass', freq: 1200, q: 0.5 }], plan.seconds + plan.tail);
        const dust = [];
        for (let t = 0.1; t < plan.seconds; t += RND(0.08, 0.6)) {
          dust.push({ type: 'noise', at: t, freq: RND(2000, 6000), q: 1, length: 0.0007, level: RND(0.008, 0.025), pan: RND(-0.5, 0.5) });
        }
        scatter(ctx, out, plan.seconds + plan.tail, dust);
      }
      for (const ev of plan.events) {
        const play = INSTRUMENTS[ev.inst];
        if (!play) continue;
        play(ctx, ev.inst === 'kick' || ev.inst === 'snare' || ev.inst === 'hat' ? drums : out, ev);
      }
    }

    // Mesure de sonie d'un buffer → gain qui le ramène à `targetRms` sans que
    // ses crêtes dépassent `peakCeiling`.
    function loudnessGain(buffer, targetRms, peakCeiling) {
      let sum = 0;
      let peak = 0;
      let count = 0;
      for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
        const data = buffer.getChannelData(ch);
        for (let i = 0; i < data.length; i += 4) {
          const v = data[i];
          const abs = v < 0 ? -v : v;
          if (abs > peak) peak = abs;
          sum += v * v;
          count += 1;
        }
      }
      const rms = count ? Math.sqrt(sum / count) : 0;
      if (!rms || !peak) return 1;
      let gain = targetRms / rms;
      if (peak * gain > peakCeiling) gain = peakCeiling / peak;
      return Number.isFinite(gain) ? Math.min(gain, 8) : 1;
    }

    function offline(seconds, sampleRate) {
      const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!Offline) return null;
      return new Offline(2, Math.ceil(sampleRate * seconds), sampleRate);
    }

    // Segment d'ambiance : fondu d'entrée/sortie en puissance constante sur
    // AMBIENT_FADE, pour se fondre dans le précédent et le suivant.
    async function renderAmbience(id, index, sampleRate) {
      // Le premier segment est court : le son démarre vite.
      const step = index === 0 ? 10 : AMBIENT_STEP;
      const seconds = step + AMBIENT_FADE;
      const ctx = offline(seconds, sampleRate);
      if (!ctx) return null;
      buildAmbience(ctx, id, seconds);
      const buffer = await ctx.startRendering();
      const fade = Math.floor(AMBIENT_FADE * sampleRate);
      for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
        const data = buffer.getChannelData(ch);
        const n = data.length;
        for (let i = 0; i < fade; i += 1) {
          const k = Math.sin((i / fade) * Math.PI / 2);
          // Le tout premier segment démarre franchement (le fondu global de la
          // lecture s'en charge) ; les suivants se fondent.
          if (index > 0) data[i] *= k;
          data[n - 1 - i] *= k;
        }
      }
      return { buffer, step, gain: loudnessGain(buffer, 0.06, 0.45) };
    }

    // Segment de musique : 8 mesures + la queue de réverbération. Le suivant
    // démarre à la fin des 8 mesures, pile en mesure.
    // La grille d'accords change toutes les deux occurrences (A A B B…).
    async function renderMusic(trackId, { key, energy, index }, sampleRate) {
      const plan = LIB.composeSegment(trackId, {
        key,
        energy,
        progression: Math.floor(index / 2) + (audio.progressionSeed || 0),
        // Premier segment : une seule fois la grille, pour démarrer vite.
        repeats: index === 0 ? 1 : 2,
      });
      const ctx = offline(plan.seconds + plan.tail, sampleRate);
      if (!ctx) return null;
      buildMusic(ctx, plan, trackId);
      const buffer = await ctx.startRendering();
      // Petit fondu tout au bout de la queue : pas de coupure sèche.
      const fade = Math.floor(0.5 * sampleRate);
      for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
        const data = buffer.getChannelData(ch);
        for (let i = 0; i < fade; i += 1) data[data.length - 1 - i] *= i / fade;
      }
      return { buffer, step: plan.seconds, gain: loudnessGain(buffer, 0.055, 0.45) };
    }

    // Morceau de l'utilisateur : fondu de 2 s à chaque bout, le suivant démarre
    // pendant le fondu de sortie.
    async function renderOwn(ctx, index) {
      const buffer = await opts.ownMusic(index, ctx);
      if (!buffer || buffer.duration < 3) return null;
      const fade = Math.floor(2 * buffer.sampleRate);
      for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
        const data = buffer.getChannelData(ch);
        const n = data.length;
        for (let i = 0; i < fade; i += 1) {
          const k = Math.sin((i / fade) * Math.PI / 2);
          data[i] *= k;
          data[n - 1 - i] *= k;
        }
      }
      return { buffer, step: buffer.duration - 2, gain: loudnessGain(buffer, 0.07, 0.6) };
    }


    return audio;
  }

  root.AirFocusEngine = { create: createEngine };
})(typeof globalThis !== 'undefined' ? globalThis : self);
