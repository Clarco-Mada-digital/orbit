// ---------------------------------------------------------------------------
// Compteurs d'usage pour les conseils (voir usageCoach.js) — en mémoire.
//
// Les raccourcis passent par runShortcut (App.jsx), qui appelle noteShortcut ;
// le reste (clics dans la barre latérale, changements d'app) est observé par
// components/UsageCoach.jsx. Coût : quelques incréments, rien d'autre.
// ---------------------------------------------------------------------------
const state = {
  sidebarSwitches: 0,
  keyboardSwitches: 0,
  paletteOpens: 0,
  lastKeyboardAt: 0,
};

export function noteShortcut(action) {
  const a = String(action || '');
  if (a === 'search') state.paletteOpens += 1;
  if (/^app-\d$/.test(a) || a === 'next-app' || a === 'prev-app') {
    state.keyboardSwitches += 1;
    state.lastKeyboardAt = Date.now();
  }
}

export function noteSidebarSwitch() {
  state.sidebarSwitches += 1;
}

export function usageCounters() {
  return { ...state };
}
