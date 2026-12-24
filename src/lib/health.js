// Centre de santé (Réglages) : calculs purs.

// Une app qu'on ne met jamais en veille d'office : affichée, ou en lecture.
export function isAppBusy(appId, { activeApp, splitIds = [], media = {} }) {
  return appId === activeApp || splitIds.includes(appId) || media[appId]?.playing === true;
}

export function sleepCandidates(apps, openIds, state) {
  return apps.filter((a) => !a.sleeping && openIds.has(a.id) && !isAppBusy(a.id, state));
}

// Plusieurs apps du même site partagent parfois un processus : sa mémoire ne
// compte qu'une fois dans le total. `memory` : appId → { residentSet (Ko), pid }.
export function memorySummary(memory) {
  const byPid = new Map();
  for (const [appId, m] of Object.entries(memory || {})) {
    if (!byPid.has(m.pid)) byPid.set(m.pid, { kb: m.residentSet || 0, apps: [] });
    byPid.get(m.pid).apps.push(appId);
  }
  const shared = new Set();
  let totalKb = 0;
  for (const { kb, apps } of byPid.values()) {
    totalKb += kb;
    if (apps.length > 1) apps.forEach((id) => shared.add(id));
  }
  return { totalKb, shared };
}
