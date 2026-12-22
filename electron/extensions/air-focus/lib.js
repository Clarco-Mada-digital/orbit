// ---------------------------------------------------------------------------
// Air Focus (Orbit) — LOGIQUE PURE.
//
// Inspiré des fonctions « Boosts » et « Take a Break » d'Opera Air : des
// battements binauraux accompagnés d'ambiances et de musique, des pauses
// guidées, et une jauge d'énergie qui rappelle de s'arrêter.
//
// Ce fichier ne touche ni au DOM ni à `chrome.*` : il contient les données et
// les calculs délicats (phases de respiration, jauge, statistiques), utilisés
// par `content.js` et vérifiés par `node --test` sans navigateur.
// ---------------------------------------------------------------------------

(function (root) {
  'use strict';

  // ── Bandes d'ondes cérébrales ─────────────────────────────────────────────
  // Les quatre familles utilisées par Opera Air. La fréquence affichée sur
  // chaque Boost est celle du battement perçu (différence des deux oreilles),
  // pas celle du son joué dans chaque oreille.
  var BANDS = {
    theta: {
      id: 'theta',
      label: 'Imagination',
      wave: 'Thêta',
      range: [4, 7],
      description: 'Relâchement profond, méditation, accès à l’imaginaire.',
      color: '#a78bfa',
    },
    alpha: {
      id: 'alpha',
      label: 'Équilibre',
      wave: 'Alpha',
      range: [8, 13],
      description: 'Calme attentif, clarté mentale, concentration détendue.',
      color: '#5eead4',
    },
    beta: {
      id: 'beta',
      label: 'Productivité',
      wave: 'Bêta',
      range: [14, 20],
      description: 'Concentration active, résolution de problèmes, action.',
      color: '#7dd3fc',
    },
    gamma: {
      id: 'gamma',
      label: 'Conscience',
      wave: 'Gamma',
      range: [21, 40],
      description: 'Cognition de haut niveau, mémoire, performance mentale.',
      color: '#fbbf24',
    },
  };

  var CATEGORY_ORDER = ['theta', 'alpha', 'beta', 'gamma'];

  // ── Sons d'ambiance et musiques ───────────────────────────────────────────
  var AMBIENCES = [
    { id: 'none', label: 'Aucune', icon: '∅' },
    { id: 'rain', label: 'Pluie', icon: '🌧' },
    { id: 'forest', label: 'Forêt', icon: '🌲' },
    { id: 'ocean', label: 'Océan', icon: '🌊' },
    { id: 'fire', label: 'Feu de camp', icon: '🔥' },
    { id: 'night', label: 'Nuit d’été', icon: '🌙' },
    { id: 'cafe', label: 'Café', icon: '☕' },
    { id: 'brown', label: 'Bruit brun', icon: '〰️' },
  ];

  var MUSIC_TRACKS = [
    { id: 'lofi', label: 'Lo-fi feutré', icon: '🎧' },
    { id: 'piano', label: 'Piano nocturne', icon: '🎹' },
    { id: 'ambient', label: 'Nappes ambiantes', icon: '✨' },
    { id: 'none', label: 'Aucune', icon: '∅' },
  ];

  // « Ma musique » : des fichiers audio choisis par l'utilisateur, joués par
  // Orbit (pas par la page). N'apparaît que quand Orbit joue le son.
  var OWN_MUSIC = { id: 'own', label: 'Ma musique', icon: '📁' };

  // ── Les Boosts ────────────────────────────────────────────────────────────
  // 21 presets : les neuf connus d'Opera Air (noms et fréquences d'origine),
  // puis des variantes dans chaque bande pour couvrir toutes les humeurs.
  // `ambient` et `music` désignent les pistes de départ (modifiables).
  var BOOSTS = [
    // Thêta — Imagination
    { id: 'dream-recall', name: 'Rappel des rêves', band: 'theta', hz: 4, ambient: 'night', music: 'ambient', desc: 'Stimule l’imagination et la mémoire des rêves.' },
    { id: 'deep-relaxation', name: 'Détente profonde', band: 'theta', hz: 5, ambient: 'ocean', music: 'ambient', desc: 'Relâchez complètement le corps et l’esprit.' },
    { id: 'creativity', name: 'Créativité', band: 'theta', hz: 6, ambient: 'forest', music: 'piano', desc: 'Ouvre les associations libres et l’inspiration.' },
    { id: 'winter-night', name: 'Nuit d’hiver', band: 'theta', hz: 6, ambient: 'fire', music: 'piano', desc: 'Réfugiez-vous au chaud, laissez le calme venir.' },
    { id: 'emotional-navigation', name: 'Navigation émotionnelle', band: 'theta', hz: 7, ambient: 'rain', music: 'ambient', desc: 'Traversez les émotions avec plus de recul.' },
    { id: 'deep-meditation', name: 'Méditation profonde', band: 'theta', hz: 5.5, ambient: 'forest', music: 'none', desc: 'Une assise silencieuse, sans autre but que d’être là.' },

    // Alpha — Équilibre
    { id: 'focused-calm', name: 'Calme concentré', band: 'alpha', hz: 8, ambient: 'rain', music: 'lofi', desc: 'Un focus posé, sans tension ni agitation.' },
    { id: 'clear-mind', name: 'Esprit clair', band: 'alpha', hz: 9, ambient: 'brown', music: 'none', desc: 'Faites le vide avant de vous remettre au travail.' },
    { id: 'light-energy', name: 'Énergie légère', band: 'alpha', hz: 10, ambient: 'forest', music: 'lofi', desc: 'Redémarrez en douceur, sans coup de fouet.' },
    { id: 'alpha-flow', name: 'Flow tranquille', band: 'alpha', hz: 11, ambient: 'ocean', music: 'lofi', desc: 'Installez une cadence confortable et régulière.' },
    { id: 'energized-focus', name: 'Concentration énergisée', band: 'alpha', hz: 12, ambient: 'cafe', music: 'lofi', desc: 'De l’élan pour attaquer ce qui compte.' },

    // Bêta — Productivité
    { id: 'active-thinking', name: 'Pensée active', band: 'beta', hz: 14, ambient: 'brown', music: 'none', desc: 'Pour analyser, comparer, décider.' },
    { id: 'beta-focus', name: 'Focus soutenu', band: 'beta', hz: 15, ambient: 'rain', music: 'lofi', desc: 'Tenez l’attention sur une seule tâche.' },
    { id: 'deep-work', name: 'Travail profond', band: 'beta', hz: 16, ambient: 'rain', music: 'ambient', desc: 'Le silence utile pour les tâches exigeantes.' },
    { id: 'problem-solving', name: 'Résolution de problèmes', band: 'beta', hz: 18, ambient: 'cafe', music: 'none', desc: 'Décomposez, testez, avancez.' },
    { id: 'peak-productivity', name: 'Productivité intense', band: 'beta', hz: 20, ambient: 'brown', music: 'lofi', desc: 'Pour les sprints courts et les échéances.' },

    // Gamma — Conscience
    { id: 'cognitive-enhancement', name: 'Amélioration cognitive', band: 'gamma', hz: 25, ambient: 'forest', music: 'ambient', desc: 'Soutient l’attention et la clarté d’esprit.' },
    { id: 'memory-boost', name: 'Mémoire vive', band: 'gamma', hz: 30, ambient: 'rain', music: 'none', desc: 'Pour apprendre, réviser, retenir.' },
    { id: 'insight', name: 'Intuition', band: 'gamma', hz: 35, ambient: 'ocean', music: 'ambient', desc: 'Un espace pour les idées qui arrivent d’elles-mêmes.' },
    { id: 'cognitive-enhancement-38', name: 'Performance cognitive', band: 'gamma', hz: 38, ambient: 'cafe', music: 'lofi', desc: 'Stimule les fonctions cognitives supérieures.' },
    { id: 'optimal-brain', name: 'Cerveau optimal', band: 'gamma', hz: 40, ambient: 'rain', music: 'lofi', desc: 'Viser la performance mentale de pointe.' },
  ];

  var TIMERS = [
    { minutes: 15, label: '15 min' },
    { minutes: 30, label: '30 min' },
    { minutes: 45, label: '45 min' },
    { minutes: 60, label: '60 min' },
    { minutes: 90, label: '90 min' },
    { minutes: 0, label: '∞' },
  ];

  // ── Respiration ───────────────────────────────────────────────────────────
  // Les durées sont en millisecondes pour éviter les erreurs d'arrondi dans
  // l'animation. `hold` et `rest` valent 0 quand la phase n'existe pas.
  var BREATH_PATTERNS = {
    coherence: {
      id: 'coherence',
      name: 'Cohérence cardiaque',
      hint: '5 s inspirez · 5 s expirez',
      phases: { in: 5000, hold: 0, out: 5000, rest: 0 },
    },
    box: {
      id: 'box',
      name: 'Carrée 4-4-4-4',
      hint: '4 s inspirez · 4 s retenez · 4 s expirez · 4 s pause',
      phases: { in: 4000, hold: 4000, out: 4000, rest: 4000 },
    },
    relax: {
      id: 'relax',
      name: 'Relaxation 4-7-8',
      hint: '4 s inspirez · 7 s retenez · 8 s expirez',
      phases: { in: 4000, hold: 7000, out: 8000, rest: 0 },
    },
    calm: {
      id: 'calm',
      name: 'Souffle lent 4-6',
      hint: '4 s inspirez · 6 s expirez',
      phases: { in: 4000, hold: 0, out: 6000, rest: 0 },
    },
  };

  var BREATH_DURATIONS = [1, 3, 5, 10];

  var PHASE_LABELS = {
    in: 'Inspirez',
    hold: 'Retenez',
    out: 'Expirez',
    rest: 'Pause',
  };

  // Renvoie la phase courante pour un temps écoulé depuis le début.
  // `phaseProgress` va de 0 à 1 DANS la phase (pour animer le cercle) et
  // `cycleProgress` de 0 à 1 sur le cycle complet (pour le compteur).
  function breathAt(elapsedMs, pattern) {
    var phases = (pattern && pattern.phases) || BREATH_PATTERNS.coherence.phases;
    var sequence = [];
    for (var i = 0; i < 4; i += 1) {
      var key = ['in', 'hold', 'out', 'rest'][i];
      if (phases[key] > 0) sequence.push({ key: key, duration: phases[key] });
    }
    var cycle = sequence.reduce(function (sum, phase) { return sum + phase.duration; }, 0);
    if (!cycle) return { phase: 'in', label: PHASE_LABELS.in, phaseProgress: 0, cycleProgress: 0, cycle: 1, remainingMs: 0 };
    var t = Math.max(0, Number(elapsedMs) || 0);
    var cycleIndex = Math.floor(t / cycle);
    var inCycle = t - cycleIndex * cycle;
    var acc = 0;
    for (var j = 0; j < sequence.length; j += 1) {
      var phase = sequence[j];
      if (inCycle < acc + phase.duration || j === sequence.length - 1) {
        var phaseProgress = Math.min(1, Math.max(0, (inCycle - acc) / phase.duration));
        return {
          phase: phase.key,
          label: PHASE_LABELS[phase.key],
          phaseProgress: phaseProgress,
          cycleProgress: inCycle / cycle,
          cycle: cycleIndex + 1,
          remainingMs: Math.max(0, phase.duration - (inCycle - acc)),
        };
      }
      acc += phase.duration;
    }
    return { phase: 'in', label: PHASE_LABELS.in, phaseProgress: 0, cycleProgress: 0, cycle: 1, remainingMs: cycle };
  }

  var PHASES = ['in', 'hold', 'out', 'rest'];

  // ── Pauses guidées ────────────────────────────────────────────────────────
  // `kind: 'guided'` : chaque étape dure `seconds` et affiche son texte.
  // La respiration n'est pas ici : elle est pilotée par `breathAt`.
  var PROGRAMS = [
    {
      id: 'neck',
      kind: 'guided',
      name: 'Étirements du cou',
      icon: '🧘',
      desc: 'Dénouer les tensions du cou et des épaules, assis.',
      steps: [
        { label: 'Installez-vous', seconds: 20, text: 'Asseyez-vous dos droit, pieds au sol, épaules basses. Respirez trois fois profondément.' },
        { label: 'Inclinaison à droite', seconds: 40, text: 'Laissez l’oreille droite s’approcher de l’épaule droite, sans lever l’épaule. Sentez l’étirement du côté gauche du cou. Respirez lentement.' },
        { label: 'Inclinaison à gauche', seconds: 40, text: 'Revenez au centre, puis laissez l’oreille gauche descendre vers l’épaule gauche. Restez dans un étirement doux, jamais douloureux.' },
        { label: 'Rotation à droite', seconds: 40, text: 'Tournez doucement la tête vers la droite, comme pour regarder par-dessus votre épaule. Le regard reste loin, la mâchoire souple.' },
        { label: 'Rotation à gauche', seconds: 40, text: 'Ramenez la tête au centre, puis tournez lentement vers la gauche. Moins loin vaut mieux que forcer.' },
        { label: 'Épaules & nuque', seconds: 40, text: 'Montez les épaules vers les oreilles à l’inspiration, relâchez d’un coup à l’expiration. Répétez trois fois, puis laissez la nuque s’allonger.' },
      ],
    },
    {
      id: 'meditation-3',
      kind: 'guided',
      name: 'Méditation — 3 min',
      icon: '🌿',
      desc: 'Une courte assise pour revenir au moment présent.',
      steps: [
        { label: 'Accueil', seconds: 20, text: 'Installez-vous confortablement. Fermez les yeux si vous le souhaitez. Prenez une grande inspiration, puis laissez tout redescendre.' },
        { label: 'Ancrage', seconds: 60, text: 'Portez l’attention sur votre souffle. Sentez l’air entrer, puis sortir. Quand l’esprit part ailleurs, ramenez-le simplement, sans jugement.' },
        { label: 'Observation', seconds: 60, text: 'Laissez les pensées passer comme des nuages. Vous n’avez rien à résoudre maintenant. Le souffle est votre point d’appui.' },
        { label: 'Retour', seconds: 40, text: 'Élargissez l’attention à votre corps, à la pièce autour de vous. Bougez doucement les doigts, puis ouvrez les yeux.' },
      ],
    },
    {
      id: 'meditation-5',
      kind: 'guided',
      name: 'Méditation — 5 min',
      icon: '🌬',
      desc: 'Plus d’espace : souffle, sensations, pensées.',
      steps: [
        { label: 'Accueil', seconds: 20, text: 'Asseyez-vous, dos soutenu et relâché. Laissez le poids du corps descendre dans la chaise.' },
        { label: 'Le souffle', seconds: 70, text: 'Observez le souffle naturel, sans le modifier. Notez le début de l’inspiration, le passage à l’expiration, le petit silence entre les deux.' },
        { label: 'Les sensations', seconds: 80, text: 'Parcourez les sensations du corps : contact des pieds au sol, mains posées, air sur le visage. Accueillez ce qui est là.' },
        { label: 'Les pensées', seconds: 70, text: 'Sans vous laisser emporter, remarquez les pensées. Nommez-les doucement : « planifier », « se souvenir », « imaginer ».' },
        { label: 'Retour', seconds: 60, text: 'Revenez au souffle et à la pièce. Prenez une respiration plus profonde, étirez-vous si vous voulez, puis reprenez votre journée.' },
      ],
    },
    {
      id: 'bodyscan-5',
      kind: 'guided',
      name: 'Scan corporel — 5 min',
      icon: '🔆',
      desc: 'Traverser le corps, zone par zone, pour relâcher.',
      steps: [
        { label: 'Installation', seconds: 25, text: 'Allongé ou assis, laissez le corps être porté. Fermez les yeux et sentez le sol sous vous.' },
        { label: 'Pieds & jambes', seconds: 40, text: 'Portez l’attention aux pieds, aux chevilles, aux mollets. Sentez la température, le contact, les petites tensions. Laissez-les fondre.' },
        { label: 'Bassin & ventre', seconds: 40, text: 'Remontez vers le bassin et le ventre. Laissez le ventre se gonfler à l’inspiration, s’apaiser à l’expiration.' },
        { label: 'Mains & bras', seconds: 40, text: 'Sentez les mains, les doigts, les avant-bras. Relâchez les poings, laissez les épaules descendre.' },
        { label: 'Poitrine & dos', seconds: 40, text: 'Observez la poitrine qui se soulève et le dos qui s’appuie. Aucune zone n’a besoin d’être changée pour être sentie.' },
        { label: 'Cou & visage', seconds: 40, text: 'Déposez l’attention sur la mâchoire, les yeux, le front. Laissez le visage devenir lisse et immobile.' },
        { label: 'Corps entier', seconds: 40, text: 'Ressentez le corps comme un tout, traversé par le souffle. Vous êtes là, simplement.' },
        { label: 'Retour', seconds: 35, text: 'Reprenez contact avec la pièce. Bougez lentement, ouvrez les yeux quand vous êtes prêt.' },
      ],
    },
    {
      id: 'bodyscan-10',
      kind: 'guided',
      name: 'Scan corporel — 10 min',
      icon: '🌕',
      desc: 'Le parcours complet, du sommet du crâne aux pieds.',
      steps: [
        { label: 'Installation', seconds: 40, text: 'Prenez une position confortable. Laissez les yeux se fermer et le souffle trouver son rythme.' },
        { label: 'Le souffle', seconds: 50, text: 'Suivez trois respirations complètes. À chaque expiration, laissez un peu plus de poids au corps.' },
        { label: 'Le crâne', seconds: 50, text: 'Sentez le sommet du crâne, le front, les tempes. Relâchez le front, desserrez la mâchoire.' },
        { label: 'Le visage', seconds: 50, text: 'Les joues, les paupières, la langue. Laissez le visage se reposer complètement.' },
        { label: 'Le cou', seconds: 50, text: 'Le cou, la gorge, la nuque. Laissez la tête être simplement posée. Sentez l’espace entre les épaules.' },
        { label: 'Les épaules', seconds: 50, text: 'Les épaules, les omoplates, le haut du dos. À l’expiration, laissez-les s’éloigner des oreilles.' },
        { label: 'Les bras', seconds: 50, text: 'Les bras, les coudes, les poignets, les mains, les doigts. Relâchez chaque articulation.' },
        { label: 'La poitrine', seconds: 50, text: 'La poitrine, le cœur, les côtes. Accueillez le mouvement de la respiration sans le contrôler.' },
        { label: 'Le ventre', seconds: 50, text: 'Le ventre, le bassin, le bas du dos. Laissez cette zone s’adoucir à chaque expiration.' },
        { label: 'Les jambes', seconds: 50, text: 'Les cuisses, les genoux, les mollets, les chevilles, les pieds. Sentez le corps entier, posé.' },
        { label: 'Retour', seconds: 60, text: 'Élargissez l’attention. Remerciez-vous pour cette pause. Étirez-vous doucement et ouvrez les yeux.' },
      ],
    },
  ];

  function programSeconds(program) {
    if (!program || !Array.isArray(program.steps)) return 0;
    return program.steps.reduce(function (sum, step) { return sum + (Number(step.seconds) || 0); }, 0);
  }


  // ── Composition générative ────────────────────────────────────────────────
  // La musique n'est plus une boucle de 16 s : chaque « segment » (8 mesures)
  // est composé à la volée, sur une grille d'accords choisie pour le style, avec
  // des variations aléatoires (rythme, mélodie, renversements). Ce module ne
  // fait que décrire les notes ; content.js les joue avec ses instruments.
  //
  // Événement : { inst, at (s), dur (s), midi?, vel (0–1), pan (-1…1) }
  // inst : piano | epiano | pad | bass | bell | kick | snare | hat

  // Générateur pseudo-aléatoire reproductible (mulberry32) : utile aux tests,
  // et pour qu'une même graine redonne exactement le même segment.
  function makeRng(seed) {
    var a = (Number(seed) >>> 0) || 1;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var CHORDS = {
    maj7: [0, 4, 7, 11],
    maj9: [0, 4, 7, 11, 14],
    add9: [0, 4, 7, 14],
    m7: [0, 3, 7, 10],
    m9: [0, 3, 7, 10, 14],
    madd9: [0, 3, 7, 14],
    dom9: [0, 4, 7, 10, 14],
    sus: [0, 5, 7, 10, 14],
  };

  // Grilles par style : [degré (demi-tons depuis la tonique), type d'accord].
  var PROGRESSIONS = {
    lofi: [
      [[2, 'm9'], [7, 'dom9'], [0, 'maj9'], [9, 'm9']],
      [[0, 'maj9'], [9, 'm9'], [5, 'maj9'], [7, 'sus']],
      [[5, 'maj9'], [4, 'm7'], [2, 'm9'], [0, 'maj9']],
      [[9, 'm9'], [5, 'maj9'], [0, 'maj9'], [7, 'sus']],
    ],
    piano: [
      [[0, 'madd9'], [8, 'maj7'], [3, 'maj7'], [10, 'add9']],
      [[0, 'm9'], [5, 'm7'], [8, 'maj9'], [7, 'sus']],
      [[0, 'madd9'], [10, 'add9'], [8, 'maj7'], [7, 'sus']],
      [[8, 'maj9'], [10, 'add9'], [0, 'madd9'], [0, 'madd9']],
    ],
    ambient: [
      [[0, 'add9'], [2, 'add9'], [0, 'maj9'], [2, 'add9']],
      [[0, 'maj9'], [5, 'add9'], [9, 'm9'], [5, 'maj9']],
      [[0, 'add9'], [7, 'sus'], [5, 'add9'], [0, 'maj9']],
    ],
  };

  // Tonalités possibles (classe de hauteur de la tonique) : C, D, F, G, A.
  var MUSIC_KEYS = [0, 2, 5, 7, 9];

  // Énergie d'un Boost : 0 (thêta, sans batterie) → 2 (bêta/gamma).
  function bandEnergy(bandId) {
    if (bandId === 'theta') return 0;
    if (bandId === 'alpha') return 1;
    return 2;
  }

  // Fréquence porteuse des battements, accordée sur la tonique de la musique
  // (octave 3, 130–220 Hz) : le battement se fond dans l'harmonie au lieu de
  // bourdonner à côté.
  function carrierHz(key) {
    var midi = 48 + ((Number(key) % 12) + 12) % 12;
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  // Place les notes d'un accord dans une tessiture, au plus près de l'accord
  // précédent (conduite des voix : rien ne saute d'une octave sans raison).
  function voiceChord(rootPc, type, low, high, previous) {
    var intervals = CHORDS[type] || CHORDS.maj7;
    var center = previous && previous.length
      ? previous.reduce(function (sum, n) { return sum + n; }, 0) / previous.length
      : (low + high) / 2;
    var notes = [];
    for (var i = 0; i < intervals.length; i += 1) {
      var pc = (rootPc + intervals[i]) % 12;
      var candidates = [];
      for (var midi = low; midi <= high; midi += 1) {
        if (((midi % 12) + 12) % 12 === pc && notes.indexOf(midi) === -1) candidates.push(midi);
      }
      candidates.sort(function (x, y) { return Math.abs(x - center) - Math.abs(y - center); });
      // Pas de seconde mineure entre deux voix : elle sonne « fausse » dans un
      // accord tenu. On prend l'octave suivante quand c'est possible.
      var clean = candidates.filter(function (m) {
        return notes.every(function (n) { return Math.abs(m - n) !== 1; });
      });
      var best = clean.length ? clean[0] : candidates[0];
      if (best !== undefined) notes.push(best);
    }
    return notes.sort(function (a, b) { return a - b; });
  }

  function composeSegment(trackId, options) {
    var opts = options || {};
    var rng = opts.rng || Math.random;
    var key = ((Number(opts.key) || 0) % 12 + 12) % 12;
    var energy = Math.max(0, Math.min(2, Number(opts.energy) || 0));
    var list = PROGRESSIONS[trackId] || PROGRESSIONS.lofi;
    var progression = list[(Number(opts.progression) || 0) % list.length];
    var events = [];
    var pick = function (arr) { return arr[Math.floor(rng() * arr.length)]; };
    var jitter = function (amount) { return (rng() * 2 - 1) * amount; };
    var push = function (ev) {
      if (ev.at < 0) ev.at = 0;
      events.push(ev);
    };

    var tempo;
    var barsPerChord;
    if (trackId === 'piano') {
      tempo = 60 + Math.floor(rng() * 6);
      barsPerChord = 1;
    } else if (trackId === 'ambient') {
      tempo = 60;
      barsPerChord = 2;
    } else {
      tempo = 70 + energy * 4 + Math.floor(rng() * 4);
      barsPerChord = 1;
    }
    var beat = 60 / tempo;
    var bar = beat * 4;
    var repeats = trackId === 'ambient' ? 1 : Math.max(1, Math.min(2, Number(opts.repeats) || 2));
    var chordBars = [];
    for (var r = 0; r < repeats; r += 1) {
      for (var c = 0; c < progression.length; c += 1) chordBars.push(progression[c]);
    }
    var previous = null;

    chordBars.forEach(function (chord, index) {
      var at = index * barsPerChord * bar;
      var length = barsPerChord * bar;
      var rootPc = (key + chord[0]) % 12;
      var voicing = voiceChord(rootPc, chord[1], 55, 77, previous);
      previous = voicing;
      var bassMidi = 36 + ((rootPc - 36 % 12) + 12) % 12;
      var tones = (CHORDS[chord[1]] || CHORDS.maj7).map(function (i) { return (rootPc + i) % 12; });

      if (trackId === 'lofi') {
        voicing.forEach(function (midi) {
          push({ inst: 'epiano', at: at + jitter(0.012), dur: beat * 1.8, midi: midi, vel: 0.42 + rng() * 0.1, pan: (midi - 64) / 40 });
          if (rng() < 0.55) {
            push({ inst: 'epiano', at: at + beat * 2.5 + jitter(0.012), dur: beat * 1.2, midi: midi, vel: 0.28 + rng() * 0.08, pan: (midi - 64) / 40 });
          }
        });
        push({ inst: 'bass', at: at, dur: beat * 1.6, midi: bassMidi, vel: 0.7, pan: 0 });
        if (rng() < 0.6) push({ inst: 'bass', at: at + beat * 2.5, dur: beat * 1.2, midi: bassMidi + pick([7, 12, 0]), vel: 0.55, pan: 0 });
        // Mélodie discrète : une ou deux notes d'accord, une octave au-dessus.
        var melodyNotes = Math.floor(rng() * 3);
        for (var m = 0; m < melodyNotes; m += 1) {
          var pc = pick(tones);
          var midi = 72 + ((pc - 72 % 12) + 12) % 12;
          push({ inst: rng() < 0.3 ? 'bell' : 'epiano', at: at + beat * pick([1, 1.5, 3, 3.5]) + jitter(0.02), dur: beat * 1.5, midi: midi, vel: 0.3 + rng() * 0.1, pan: 0.25 });
        }
        if (energy > 0) {
          var swing = beat * 0.16;
          push({ inst: 'kick', at: at, dur: 0.4, vel: 0.85, pan: 0 });
          push({ inst: 'kick', at: at + beat * 2.5, dur: 0.4, vel: 0.65, pan: 0 });
          if (rng() < 0.35) push({ inst: 'kick', at: at + beat * 1.75, dur: 0.4, vel: 0.45, pan: 0 });
          push({ inst: 'snare', at: at + beat + jitter(0.008), dur: 0.3, vel: 0.55, pan: 0.05 });
          push({ inst: 'snare', at: at + beat * 3 + jitter(0.008), dur: 0.3, vel: 0.6, pan: 0.05 });
          for (var h = 0; h < 8; h += 1) {
            if (energy < 2 && h % 2 === 0 && rng() < 0.5) continue;
            push({ inst: 'hat', at: at + h * beat / 2 + (h % 2 ? swing : 0), dur: 0.08, vel: (h % 2 ? 0.32 : 0.45) * (0.7 + rng() * 0.3), pan: -0.25 });
          }
        }
      } else if (trackId === 'piano') {
        push({ inst: 'piano', at: at, dur: bar * 0.95, midi: bassMidi + 12, vel: 0.5, pan: -0.3 });
        if (rng() < 0.5) push({ inst: 'piano', at: at + beat * 2, dur: beat * 1.9, midi: bassMidi + 19, vel: 0.35, pan: -0.25 });
        // Arpège brisé à la main droite, montant puis descendant, avec un
        // léger rubato : un pianiste ne joue jamais pile sur la grille.
        var arp = voicing.concat([voicing[0] + 12]);
        var order = rng() < 0.5 ? arp : arp.concat(arp.slice(1, -1).reverse());
        for (var a = 0; a < 8; a += 1) {
          if (rng() < 0.12) continue;
          var note = order[a % order.length];
          push({ inst: 'piano', at: at + a * beat / 2 + jitter(0.018), dur: beat * 1.6, midi: note, vel: 0.26 + rng() * 0.12, pan: (note - 60) / 36 });
        }
        if (rng() < 0.6) {
          var top = voicing[voicing.length - 1] + pick([0, 2, 3]);
          push({ inst: 'piano', at: at + beat * pick([0, 2]) + jitter(0.02), dur: beat * 2, midi: top + 12, vel: 0.42, pan: 0.35 });
        }
        push({ inst: 'pad', at: at, dur: length + beat, midi: voicing[0], vel: 0.12, pan: 0 });
      } else {
        // Ambient : nappes longues qui se chevauchent, basse ronde, cloches.
        voicing.forEach(function (midi, i) {
          push({ inst: 'pad', at: at + i * 0.08, dur: length + beat * 1.5, midi: midi, vel: 0.32, pan: (i % 2 ? 0.4 : -0.4) });
        });
        push({ inst: 'bass', at: at, dur: length, midi: bassMidi, vel: 0.35, pan: 0 });
        var bells = 1 + Math.floor(rng() * 3);
        for (var b = 0; b < bells; b += 1) {
          var bellPc = pick(tones);
          push({ inst: 'bell', at: at + rng() * (length - beat), dur: beat * 3, midi: 79 + ((bellPc - 79 % 12) + 12) % 12, vel: 0.18 + rng() * 0.1, pan: jitter(0.7) });
        }
      }
    });

    events.sort(function (x, y) { return x.at - y.at; });
    var seconds = chordBars.length * barsPerChord * bar;
    return {
      track: trackId,
      tempo: tempo,
      seconds: seconds,
      tail: trackId === 'ambient' ? 6 : 4,
      events: events.filter(function (ev) { return ev.at < seconds; }),
    };
  }

  // Modes des battements : au casque (binaural, une fréquence par oreille) ou
  // sur enceintes (isochrone : la même onde, pulsée doucement — le binaural ne
  // fonctionne pas sans casque, les deux oreilles entendant les deux sons).
  var BEAT_MODES = [
    { id: 'binaural', label: 'Casque (binaural)' },
    { id: 'speakers', label: 'Enceintes (pulsé)' },
  ];

  // ── Réglages ──────────────────────────────────────────────────────────────
  var REMINDER_CHOICES = [45, 60, 90, 120, 180];

  var DEFAULTS = {
    reminderEnabled: true,
    reminderMinutes: 60,
    voice: true,
    // Voix qui lit les consignes, dans Orbit (1.27.0 et plus) : 'orbit' = la
    // voix choisie dans Orbit ; 'lang:fr' = une voix installée dans cette
    // langue ; 'voice:<id>' = une voix précise. Les consignes sont en
    // français : une voix française par défaut, quelle que soit celle d'Orbit.
    voicePick: 'lang:fr',
    reduceMotion: false,
    miniPlayer: true,
    masterVolume: 0.7,
    levels: { binaural: 0.35, ambient: 0.5, music: 0.45 },
    lastBoost: 'focused-calm',
    lastAmbient: 'rain',
    lastMusic: 'lofi',
    customHz: 8,
    beatMode: 'binaural',
    playInOrbit: true,
    orbitDnd: true,
    pauseOnda: false,
    orbitDim: false,
    favorites: [],
    recent: [],
  };

  var MAX_FAVORITES = 40;
  var MAX_RECENT = 6;

  function clamp(value, min, max) {
    var n = Number(value);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
  }

  function isBoostId(id) {
    for (var i = 0; i < BOOSTS.length; i += 1) {
      if (BOOSTS[i].id === id) return true;
    }
    return false;
  }

  // Liste d'identifiants : doublons et presets disparus retirés, ordre gardé.
  function normalizeIdList(raw, max) {
    var out = [];
    if (!Array.isArray(raw)) return out;
    for (var i = 0; i < raw.length && out.length < max; i += 1) {
      var id = raw[i];
      if (typeof id === 'string' && isBoostId(id) && out.indexOf(id) === -1) out.push(id);
    }
    return out;
  }

  function normalizeFavorites(raw) {
    return normalizeIdList(raw, MAX_FAVORITES);
  }

  // Ajoute ou retire un favori, en renvoyant une NOUVELLE liste : l'appelant
  // l'affecte ensuite à la configuration, sans effet de bord sur l'entrée.
  function toggleFavorite(list, id) {
    var current = normalizeFavorites(list);
    if (!isBoostId(id)) return current;
    var at = current.indexOf(id);
    if (at === -1) return current.concat(id);
    current.splice(at, 1);
    return current;
  }

  // Historique : le dernier Boost utilisé passe en tête, sans doublon.
  function pushRecent(list, id) {
    var current = normalizeIdList(list, MAX_RECENT).filter(function (item) { return item !== id; });
    if (!isBoostId(id)) return current;
    return [id].concat(current).slice(0, MAX_RECENT);
  }

  function normalizeMiniPos(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var right = Number(raw.right);
    var bottom = Number(raw.bottom);
    if (!isFinite(right) || !isFinite(bottom)) return null;
    return { right: Math.round(clamp(right, 0, 10000)), bottom: Math.round(clamp(bottom, 0, 10000)) };
  }

  var VOICE_PICK = /^(orbit|lang:[a-z]{2,3}|voice:[A-Za-z0-9][\w.-]{0,119}(#\d{1,4})?)$/;
  function normalizeVoicePick(raw) {
    var value = String(raw || '');
    return VOICE_PICK.test(value) ? value : DEFAULTS.voicePick;
  }

  // Paramètres de l'outil `tts` d'Orbit pour ce choix ({} : voix d'Orbit).
  // `voices` (facultatif, de `tts.voices`) : la langue d'une voix précise,
  // en secours si elle a été désinstallée.
  function voiceParams(pick, voices) {
    var value = normalizeVoicePick(pick);
    if (value.indexOf('lang:') === 0) return { lang: value.slice(5) };
    if (value.indexOf('voice:') === 0) {
      var id = value.slice(6);
      var model = id.split('#')[0];
      var found = (voices || []).filter(function (v) { return v && v.id === model; })[0];
      var lang = found && /^[a-z]{2,3}$/.test(String(found.lang || '')) ? found.lang : 'fr';
      return { voice: id, lang: lang };
    }
    return {};
  }

  // Choix proposés : [{ value, label, group }] — la voix d'Orbit, une entrée
  // par langue installée (le français toujours), puis chaque voix.
  function voicePicks(voices, langName) {
    var name = typeof langName === 'function' ? langName : function (l) { return l; };
    var list = (Array.isArray(voices) ? voices : []).filter(function (v) { return v && typeof v.id === 'string' && VOICE_PICK.test('voice:' + v.id); });
    var out = [{ value: 'orbit', label: 'Voix choisie dans Orbit', group: '' }];
    var langs = ['fr'];
    list.forEach(function (v) {
      var l = String(v.lang || '').toLowerCase();
      if (/^[a-z]{2,3}$/.test(l) && langs.indexOf(l) === -1) langs.push(l);
    });
    langs.forEach(function (l) { out.push({ value: 'lang:' + l, label: name(l), group: 'Par langue (la voix installée)' }); });
    list.forEach(function (v) {
      var details = [/^[a-z]{2,3}$/.test(String(v.lang || '')) ? name(v.lang) : '', v.country, v.quality].filter(Boolean).join(' · ');
      out.push({ value: 'voice:' + v.id, label: String(v.name || v.id) + (details ? ' (' + details + ')' : ''), group: 'Voix précise' });
    });
    return out;
  }

  // Locuteurs d'une voix à plusieurs : [{ value, label }] (vide sinon), 256
  // au plus. Noms donnés par Orbit (1.28.0 et plus), sinon « Locuteur n ».
  function speakerOptions(voice) {
    var n = Math.min(256, Number(voice && voice.speakers) || 1);
    if (n < 2) return [];
    var names = voice && Array.isArray(voice.speakerNames) ? voice.speakerNames : [];
    var out = [];
    for (var i = 0; i < n; i += 1) {
      var name = String(names[i] || '').trim();
      out.push({ value: i, label: name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Locuteur ' + (i + 1) });
    }
    return out;
  }

  function normalizeConfig(raw) {
    var source = raw && typeof raw === 'object' ? raw : {};
    var levels = source.levels && typeof source.levels === 'object' ? source.levels : {};
    var reminder = Number(source.reminderMinutes);
    if (REMINDER_CHOICES.indexOf(reminder) === -1) reminder = DEFAULTS.reminderMinutes;
    var boost = BOOSTS.some(function (item) { return item.id === source.lastBoost; })
      ? source.lastBoost
      : DEFAULTS.lastBoost;
    return {
      reminderEnabled: source.reminderEnabled !== false,
      reminderMinutes: reminder,
      voice: source.voice !== false,
      voicePick: normalizeVoicePick(source.voicePick),
      reduceMotion: source.reduceMotion === true,
      miniPlayer: source.miniPlayer !== false,
      // Position du mini-lecteur déplacé : distance aux bords droit et bas.
      miniPos: normalizeMiniPos(source.miniPos),
      masterVolume: clamp(source.masterVolume ?? DEFAULTS.masterVolume, 0, 1),
      levels: {
        binaural: clamp(levels.binaural ?? DEFAULTS.levels.binaural, 0, 1),
        ambient: clamp(levels.ambient ?? DEFAULTS.levels.ambient, 0, 1),
        music: clamp(levels.music ?? DEFAULTS.levels.music, 0, 1),
      },
      lastBoost: boost,
      lastAmbient: AMBIENCES.some(function (item) { return item.id === source.lastAmbient; })
        ? source.lastAmbient
        : DEFAULTS.lastAmbient,
      lastMusic: source.lastMusic === OWN_MUSIC.id || MUSIC_TRACKS.some(function (item) { return item.id === source.lastMusic; })
        ? source.lastMusic
        : DEFAULTS.lastMusic,
      customHz: clamp(source.customHz ?? DEFAULTS.customHz, 4, 40),
      beatMode: source.beatMode === 'speakers' ? 'speakers' : 'binaural',
      playInOrbit: source.playInOrbit !== false,
      orbitDnd: source.orbitDnd !== false,
      pauseOnda: source.pauseOnda === true,
      orbitDim: source.orbitDim === true,
      favorites: normalizeFavorites(source.favorites),
      recent: normalizeIdList(source.recent, MAX_RECENT),
    };
  }

  function boostById(id) {
    for (var i = 0; i < BOOSTS.length; i += 1) {
      if (BOOSTS[i].id === id) return BOOSTS[i];
    }
    return BOOSTS[0];
  }

  // ── Jauge d'énergie (Body Battery) ────────────────────────────────────────
  // Trois barres : pleines au début, elles s'éteignent au fil du temps continu
  // d'utilisation. 3 = frais, 0 = pause recommandée.
  function batteryLevel(activeSeconds, intervalMinutes) {
    var interval = Math.max(1, Number(intervalMinutes) || 60) * 60;
    var ratio = Math.max(0, Number(activeSeconds) || 0) / interval;
    if (ratio >= 1) return 0;
    if (ratio >= 2 / 3) return 1;
    if (ratio >= 1 / 3) return 2;
    return 3;
  }

  function shouldRemind(activeSeconds, intervalMinutes) {
    var interval = Math.max(1, Number(intervalMinutes) || 60) * 60;
    return (Number(activeSeconds) || 0) >= interval;
  }

  // ── Statistiques ──────────────────────────────────────────────────────────
  function dayKey(date) {
    var d = date instanceof Date ? date : new Date(date || Date.now());
    var year = d.getFullYear();
    var month = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return year + '-' + month + '-' + day;
  }

  // Décalage de jours sur une clé « AAAA-MM-JJ », sans piège de fuseau :
  // on construit une date LOCALE à midi, puis on lit ses composantes locales.
  function shiftDayKey(key, delta) {
    var parts = String(key || '').split('-').map(Number);
    if (parts.length !== 3 || !parts[0]) return key;
    var d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
    d.setDate(d.getDate() + (Number(delta) || 0));
    return dayKey(d);
  }

  function emptyStats() {
    return { focusSeconds: 0, boosts: 0, breaks: 0, days: {} };
  }

  function normalizeStats(raw) {
    var out = emptyStats();
    if (!raw || typeof raw !== 'object') return out;
    out.focusSeconds = Math.max(0, Math.floor(Number(raw.focusSeconds) || 0));
    out.boosts = Math.max(0, Math.floor(Number(raw.boosts) || 0));
    out.breaks = Math.max(0, Math.floor(Number(raw.breaks) || 0));
    var days = raw.days && typeof raw.days === 'object' ? raw.days : {};
    var keys = Object.keys(days)
      .filter(function (key) { return /^\d{4}-\d{2}-\d{2}$/.test(key); })
      .sort()
      .slice(-90);
    for (var i = 0; i < keys.length; i += 1) {
      var entry = days[keys[i]] || {};
      out.days[keys[i]] = {
        focusSeconds: Math.max(0, Math.floor(Number(entry.focusSeconds) || 0)),
        boosts: Math.max(0, Math.floor(Number(entry.boosts) || 0)),
        breaks: Math.max(0, Math.floor(Number(entry.breaks) || 0)),
      };
    }
    return out;
  }

  function dayEntry(stats, key) {
    if (!stats.days[key]) stats.days[key] = { focusSeconds: 0, boosts: 0, breaks: 0 };
    return stats.days[key];
  }

  // Les fonctions de statistiques MUTENT l'objet reçu (l'appelant le range
  // ensuite) et le renvoient : sur un objet normalisé, c'est sans surprise.
  function recordFocus(stats, seconds, key) {
    var amount = Math.max(0, Math.round(Number(seconds) || 0));
    if (!stats || !amount) return stats;
    stats.focusSeconds += amount;
    dayEntry(stats, key || dayKey()).focusSeconds += amount;
    return stats;
  }

  function recordBoost(stats, key) {
    if (!stats) return stats;
    stats.boosts += 1;
    dayEntry(stats, key || dayKey()).boosts += 1;
    return stats;
  }

  function recordBreak(stats, key) {
    if (!stats) return stats;
    stats.breaks += 1;
    dayEntry(stats, key || dayKey()).breaks += 1;
    return stats;
  }

  function statsSummary(stats, todayKey, weekLength) {
    var safe = normalizeStats(stats);
    var today = todayKey || dayKey();
    var last7 = [];
    var weekSeconds = 0;
    var length = Number(weekLength) || 7;
    for (var i = length - 1; i >= 0; i -= 1) {
      var key = shiftDayKey(today, -i);
      var entry = safe.days[key] || { focusSeconds: 0 };
      weekSeconds += entry.focusSeconds;
      last7.push({ key: key, seconds: entry.focusSeconds });
    }
    // Série : jours consécutifs avec du focus. Si aujourd'hui est vide, la
    // série peut encore courir depuis hier (la journée n'est pas finie).
    var streak = 0;
    var cursor = today;
    if (!(safe.days[today] && safe.days[today].focusSeconds > 0)) cursor = shiftDayKey(today, -1);
    while (safe.days[cursor] && safe.days[cursor].focusSeconds > 0 && streak < 400) {
      streak += 1;
      cursor = shiftDayKey(cursor, -1);
    }
    return {
      todaySeconds: (safe.days[today] && safe.days[today].focusSeconds) || 0,
      weekSeconds: weekSeconds,
      totalSeconds: safe.focusSeconds,
      boosts: safe.boosts,
      breaks: safe.breaks,
      streak: streak,
      last7: last7,
    };
  }

  // ── Formatage ─────────────────────────────────────────────────────────────
  function formatClock(seconds) {
    var total = Math.max(0, Math.ceil(Number(seconds) || 0));
    var minutes = Math.floor(total / 60);
    var rest = total % 60;
    return minutes + ':' + String(rest).padStart(2, '0');
  }

  function formatMinutes(seconds) {
    var total = Math.max(0, Number(seconds) || 0);
    var minutes = Math.floor(total / 60);
    if (total < 60) return 'moins d’1 min';
    if (minutes < 60) return minutes + ' min';
    var hours = Math.floor(minutes / 60);
    var rest = minutes % 60;
    return hours + ' h' + (rest ? ' ' + String(rest).padStart(2, '0') : '');
  }

  root.AirFocus = {
    BANDS: BANDS,
    CATEGORY_ORDER: CATEGORY_ORDER,
    BOOSTS: BOOSTS,
    AMBIENCES: AMBIENCES,
    MUSIC_TRACKS: MUSIC_TRACKS,
    OWN_MUSIC: OWN_MUSIC,
    TIMERS: TIMERS,
    BREATH_PATTERNS: BREATH_PATTERNS,
    BREATH_DURATIONS: BREATH_DURATIONS,
    PHASES: PHASES,
    PHASE_LABELS: PHASE_LABELS,
    PROGRAMS: PROGRAMS,
    REMINDER_CHOICES: REMINDER_CHOICES,
    DEFAULTS: DEFAULTS,
    normalizeConfig: normalizeConfig,
    boostById: boostById,
    clamp: clamp,
    MAX_FAVORITES: MAX_FAVORITES,
    MAX_RECENT: MAX_RECENT,
    normalizeFavorites: normalizeFavorites,
    toggleFavorite: toggleFavorite,
    pushRecent: pushRecent,
    breathAt: breathAt,
    programSeconds: programSeconds,
    batteryLevel: batteryLevel,
    shouldRemind: shouldRemind,
    dayKey: dayKey,
    shiftDayKey: shiftDayKey,
    emptyStats: emptyStats,
    normalizeStats: normalizeStats,
    recordFocus: recordFocus,
    recordBoost: recordBoost,
    recordBreak: recordBreak,
    statsSummary: statsSummary,
    formatClock: formatClock,
    formatMinutes: formatMinutes,
    makeRng: makeRng,
    CHORDS: CHORDS,
    PROGRESSIONS: PROGRESSIONS,
    MUSIC_KEYS: MUSIC_KEYS,
    BEAT_MODES: BEAT_MODES,
    bandEnergy: bandEnergy,
    carrierHz: carrierHz,
    voiceChord: voiceChord,
    composeSegment: composeSegment,
    normalizeVoicePick: normalizeVoicePick,
    voiceParams: voiceParams,
    voicePicks: voicePicks,
    speakerOptions: speakerOptions,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
