// Air Focus — page de réglages. Même stockage que le panneau : les réglages
// faits ici s'appliquent partout (orbit.sharedSettings recopie la copie de
// référence dans chaque session d'Orbit).
(() => {
  'use strict';

  const LIB = globalThis.AirFocus;
  if (!LIB) return;

  const KEYS = {
    config: 'airFocus.config',
    stats: 'airFocus.stats',
  };
  const $ = (id) => document.getElementById(id);
  let cfg = LIB.normalizeConfig(null);
  let stats = LIB.emptyStats();
  let savedTimer = null;

  function storageGet(keys, done) {
    try {
      chrome.storage.local.get(keys, (res) => done(res || {}));
    } catch {
      done({});
    }
  }

  function storageSet(values, done) {
    try {
      chrome.storage.local.set(values, () => done?.());
    } catch {
      done?.();
    }
  }

  function showSaved() {
    const node = $('saved');
    node.classList.add('show');
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => node.classList.remove('show'), 1400);
  }

  function save() {
    storageSet({ [KEYS.config]: cfg }, showSaved);
  }

  function slider(id, value, onChange) {
    const input = $(id);
    if (!input) return;
    input.value = String(value);
    const output = input.parentElement.querySelector('output');
    if (output) output.textContent = `${Math.round(Number(value) * 100)} %`;
    input.addEventListener('input', () => {
      const next = LIB.clamp(input.value, 0, 1);
      if (output) output.textContent = `${Math.round(next * 100)} %`;
      onChange(next);
    });
  }

  function renderStats() {
    const summary = LIB.statsSummary(stats, LIB.dayKey());
    const items = [
      [LIB.formatMinutes(summary.todaySeconds), 'Focus aujourd’hui'],
      [LIB.formatMinutes(summary.weekSeconds), 'Cette semaine'],
      [LIB.formatMinutes(summary.totalSeconds), 'Depuis toujours'],
      [summary.streak > 0 ? `${summary.streak} jour${summary.streak > 1 ? 's' : ''}` : '—', 'Série en cours'],
      [String(summary.boosts), 'Boosts lancés'],
      [String(summary.breaks), 'Pauses terminées'],
    ];
    // argus-ignore SEC-INNERHTML : gabarit fait de constantes et de nombres, aucun texte saisi.
    $('stats').innerHTML = items
      .map(([value, label]) => `<div class="stat"><b>${value}</b><span>${label}</span></div>`)
      .join('');
  }

  function renderReminderChoices() {
    // argus-ignore SEC-INNERHTML : gabarit fait de constantes et de nombres, aucun texte saisi.
    $('reminderChoices').innerHTML = LIB.REMINDER_CHOICES.map(
      (minutes) =>
        `<button type="button" class="chip ${cfg.reminderMinutes === minutes ? 'on' : ''}" data-minutes="${minutes}">${minutes} min</button>`,
    ).join('');
    $('reminderChoices').querySelectorAll('[data-minutes]').forEach((button) => {
      button.addEventListener('click', () => {
        cfg.reminderMinutes = Number(button.dataset.minutes);
        renderReminderChoices();
        save();
      });
    });
  }

  function renderBeatModes() {
    // argus-ignore SEC-INNERHTML : gabarit fait de constantes et de nombres, aucun texte saisi.
    $('beatModes').innerHTML = LIB.BEAT_MODES.map(
      (mode) =>
        `<button type="button" class="chip ${cfg.beatMode === mode.id ? 'on' : ''}" data-mode="${mode.id}">${mode.label}</button>`,
    ).join('');
    $('beatModes').querySelectorAll('[data-mode]').forEach((button) => {
      button.addEventListener('click', () => {
        cfg.beatMode = button.dataset.mode === 'speakers' ? 'speakers' : 'binaural';
        renderBeatModes();
        save();
      });
    });
  }

  function renderForm() {
    renderBeatModes();
    $('reminderEnabled').checked = cfg.reminderEnabled;
    $('voice').checked = cfg.voice;
    $('miniPlayer').checked = cfg.miniPlayer;
    $('reduceMotion').checked = cfg.reduceMotion;
    renderReminderChoices();
    slider('masterVolume', cfg.masterVolume, (value) => {
      cfg.masterVolume = value;
      save();
    });
    slider('lvlBinaural', cfg.levels.binaural, (value) => {
      cfg.levels.binaural = value;
      save();
    });
    slider('lvlAmbient', cfg.levels.ambient, (value) => {
      cfg.levels.ambient = value;
      save();
    });
    slider('lvlMusic', cfg.levels.music, (value) => {
      cfg.levels.music = value;
      save();
    });
  }

  function exportData() {
    const payload = {
      extension: 'Air Focus',
      exportedAt: new Date().toISOString(),
      config: cfg,
      stats: LIB.statsSummary(stats, LIB.dayKey()),
      days: stats.days,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `air-focus-${LIB.dayKey()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function bind() {
    ['reminderEnabled', 'voice', 'miniPlayer', 'reduceMotion'].forEach((id) => {
      $(id).addEventListener('change', (event) => {
        cfg[id] = event.target.checked;
        save();
      });
    });
    $('export').addEventListener('click', exportData);
    $('clear').addEventListener('click', () => {
      if (!window.confirm('Effacer toutes les statistiques d’Air Focus ? Vos réglages sont conservés.')) return;
      stats = LIB.emptyStats();
      storageSet({ [KEYS.stats]: stats }, () => {
        renderStats();
        showSaved();
      });
    });
  }

  storageGet([KEYS.config, KEYS.stats], (res) => {
    cfg = LIB.normalizeConfig(res[KEYS.config]);
    stats = LIB.normalizeStats(res[KEYS.stats]);
    renderStats();
    renderForm();
    bind();
  });
})();
