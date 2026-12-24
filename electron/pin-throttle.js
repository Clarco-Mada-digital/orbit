// ---------------------------------------------------------------------------
// Limitation des essais de code (verrou d'Orbit et des profils).
//
// Un code de 4 chiffres n'a que 10 000 valeurs : sans délai, on peut les
// essayer toutes devant l'écran. Cinq essais libres, puis une attente qui
// double à chaque échec (30 s, 1 min, 2 min… 15 min au plus).
//
// Logique pure ; l'état est un simple objet, enregistré par security.js pour
// qu'un redémarrage d'Orbit ne remette pas le compteur à zéro.
// ---------------------------------------------------------------------------
export const FREE_ATTEMPTS = 5;
export const FIRST_WAIT_MS = 30_000;
export const MAX_WAIT_MS = 15 * 60_000;

export function waitFor(fails) {
  if (!(fails >= FREE_ATTEMPTS)) return 0;
  return Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** Math.min(20, fails - FREE_ATTEMPTS));
}

// Temps restant avant le prochain essai autorisé (0 = tout de suite).
export function remainingMs(entry, now = Date.now()) {
  const wait = waitFor(entry?.fails);
  if (!wait) return 0;
  // Horloge reculée : on repart pour l'attente prévue, jamais davantage.
  const elapsed = Math.max(0, now - (Number(entry.at) || 0));
  return Math.max(0, wait - elapsed);
}

export function noteFailure(entry, now = Date.now()) {
  return { fails: (entry?.fails || 0) + 1, at: now };
}
