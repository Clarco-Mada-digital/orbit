// ---------------------------------------------------------------------------
// Point d'appel unique des outils d'Orbit côté interface.
//
// La fenêtre principale enregistre son exécuteur (OrbitToolBridge) ; une
// fenêtre-panneau n'en a pas et passe par le processus principal, qui relaie
// l'appel à la fenêtre principale. L'appelant n'a pas à savoir où il est.
// ---------------------------------------------------------------------------
let localExecutor = null;

export function registerToolExecutor(executor) {
  localExecutor = executor;
  return () => {
    if (localExecutor === executor) localExecutor = null;
  };
}

export async function callOrbitTool(name, args) {
  if (localExecutor) return localExecutor.call(name, args);
  try {
    const res = await window.electronAPI?.orbitTools?.call?.(name, args);
    return res && typeof res === 'object' ? res : { ok: false, error: 'Orbit is not reachable' };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}
