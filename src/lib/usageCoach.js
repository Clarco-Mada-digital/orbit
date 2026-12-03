// ---------------------------------------------------------------------------
// Conseils d'utilisation — RÈGLES PURES, sans IA ni réseau.
//
// Orbit observe quelques gestes (changer d'app à la souris ou au clavier,
// aller-retour entre deux apps, apps restées ouvertes sans être regardées,
// sites visités souvent, app ouverte chaque jour à la même heure) et propose
// UN conseil à la fois, avec un bouton qui le met en œuvre.
//
// Tout est local : les compteurs vivent en mémoire, seul un petit relevé des
// ouvertures d'apps par heure (7 derniers jours) est gardé dans le stockage
// local, pour reconnaître une habitude. Aucune donnée ne sort.
//
// Ce module ne fait que DÉCIDER ; components/UsageCoach.jsx observe, affiche
// et exécute.
// ---------------------------------------------------------------------------

export const TIP_COOLDOWN_MS = 24 * 60 * 60 * 1000; // même conseil, même sujet
export const MIN_GAP_MS = 20 * 60 * 1000; // deux conseils, quels qu'ils soient
export const WARMUP_MS = 3 * 60 * 1000; // rien juste après le démarrage
export const IDLE_APP_MS = 60 * 60 * 1000;
export const PINGPONG_WINDOW_MS = 10 * 60 * 1000;
export const PINGPONG_MIN = 6;
export const MANY_AWAKE = 10;
export const FREQUENT_VISITS = 8;
export const ROUTINE_DAYS = 3;
export const LONG_SESSION_MS = 90 * 60 * 1000; // travail sans vraie pause
export const BREAK_MS = 5 * 60 * 1000; // une absence plus longue = une pause

export const TIP_TYPES = [
  'split-pair',
  'idle-app',
  'many-awake',
  'shortcut-switch',
  'palette',
  'frequent-site',
  'routine',
  'long-session',
];

// --- Temps de travail continu ------------------------------------------------
// Orbit « au premier plan » compte comme travail ; une absence de plus de
// BREAK_MS (fenêtre cachée ou sans focus) remet le compteur à zéro.
// streak = { since, lastActive } → nouveau streak.
export function trackActivity(streak, active, now) {
  const cur = streak && streak.since ? streak : { since: now, lastActive: now };
  if (!active) return cur;
  if (now - cur.lastActive > BREAK_MS) return { since: now, lastActive: now };
  return { since: cur.since, lastActive: now };
}

const dayKey = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

// --- Relevé des ouvertures (persisté) ---------------------------------------
// { [appId]: { [hour]: [dayKey, …] } } — 7 jours distincts au plus par heure.
export function recordOpen(opens, appId, ts) {
  if (!appId) return opens || {};
  const hour = String(new Date(ts).getHours());
  const today = dayKey(ts);
  const byApp = { ...((opens || {})[appId] || {}) };
  const days = (byApp[hour] || []).filter((d) => d !== today);
  byApp[hour] = [today, ...days].slice(0, 7);
  return { ...(opens || {}), [appId]: byApp };
}

// Retire les jours de plus d'une semaine (appelé au chargement).
export function pruneOpens(opens, now) {
  const keep = new Set(Array.from({ length: 8 }, (_, i) => dayKey(now - i * 86400000)));
  const out = {};
  for (const [appId, hours] of Object.entries(opens || {})) {
    const nextHours = {};
    for (const [hour, days] of Object.entries(hours || {})) {
      const recent = (Array.isArray(days) ? days : []).filter((d) => keep.has(d));
      if (recent.length) nextHours[hour] = recent;
    }
    if (Object.keys(nextHours).length) out[appId] = nextHours;
  }
  return out;
}

// --- Aller-retour entre deux apps -------------------------------------------
// `transitions` : [{ from, to, at }]. Renvoie la paire la plus fréquente sur
// la fenêtre, si elle atteint le seuil.
export function frequentPair(transitions, now, { windowMs = PINGPONG_WINDOW_MS, min = PINGPONG_MIN } = {}) {
  const counts = new Map();
  for (const t of transitions || []) {
    if (!t?.from || !t?.to || t.from === t.to || now - t.at > windowMs) continue;
    const key = [t.from, t.to].sort().join('|');
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  let best = null;
  for (const [key, count] of counts) {
    if (count >= min && (!best || count > best.count)) best = { appIds: key.split('|'), count };
  }
  return best;
}

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

// --- Évaluation -------------------------------------------------------------
//
// snapshot = {
//   now, startedAt, apps, activeApp, split, playing: { [appId]: bool },
//   autoSleepMinutes, lastSeen: { [appId]: ts }, counters: { sidebarSwitches,
//   keyboardSwitches, paletteOpens }, transitions, history, opens, rules, mac,
// }
// memory = { dismissed: [type], shownAt: { [tipId]: ts }, lastTipAt }
//
// Renvoie le conseil à montrer, ou null :
//   { id, type, key, vars, actions: [{ id, labelKey, run: descriptor }] }
export function candidateTips(snapshot) {
  const s = snapshot;
  const now = s.now;
  const tips = [];
  const apps = (s.apps || []).filter((a) => a && !a.native);
  const byId = new Map((s.apps || []).map((a) => [a.id, a]));
  const split = new Set(s.split || []);
  const mod = s.mac ? '⌘' : 'Alt';

  // 1. Aller-retour fréquent → écran partagé.
  const pair = frequentPair(s.transitions, now);
  if (pair && !pair.appIds.every((id) => split.has(id)) && pair.appIds.every((id) => byId.has(id))) {
    const [a, b] = pair.appIds.map((id) => byId.get(id));
    tips.push({
      id: `split-pair:${pair.appIds.join('|')}`,
      type: 'split-pair',
      key: 'coach.splitPair',
      vars: { a: a.name, b: b.name, mod },
      actions: [{ id: 'split', labelKey: 'coach.action.split', run: { type: 'split', appIds: pair.appIds } }],
    });
  }

  // 2. App éveillée mais pas regardée depuis longtemps → veille.
  if (!s.autoSleepMinutes) {
    const idle = apps
      .filter((a) => !a.sleeping && a.id !== s.activeApp && !split.has(a.id) && !s.playing?.[a.id])
      .map((a) => ({ app: a, since: s.lastSeen?.[a.id] ?? s.startedAt }))
      .filter(({ since }) => now - since >= IDLE_APP_MS)
      .sort((x, y) => x.since - y.since)[0];
    if (idle) {
      tips.push({
        id: `idle-app:${idle.app.id}`,
        type: 'idle-app',
        key: 'coach.idleApp',
        vars: { app: idle.app.name, minutes: Math.round((now - idle.since) / 60000) },
        actions: [
          { id: 'sleep', labelKey: 'coach.action.sleep', run: { type: 'sleep', appId: idle.app.id } },
          { id: 'auto', labelKey: 'coach.action.autoSleep', run: { type: 'autoSleep', minutes: 30 } },
        ],
      });
    }
  }

  // 3. Beaucoup d'apps éveillées → mettre les autres en veille.
  const awake = apps.filter((a) => !a.sleeping);
  if (awake.length >= MANY_AWAKE) {
    tips.push({
      id: 'many-awake',
      type: 'many-awake',
      key: 'coach.manyAwake',
      vars: { count: awake.length, mod },
      actions: [{ id: 'sleepOthers', labelKey: 'coach.action.sleepOthers', run: { type: 'sleepOthers' } }],
    });
  }

  const c = s.counters || {};
  // 4. Toujours à la souris → raccourcis Alt+1…9.
  if ((c.sidebarSwitches || 0) >= 15 && !(c.keyboardSwitches > 0)) {
    tips.push({
      id: 'shortcut-switch',
      type: 'shortcut-switch',
      key: 'coach.shortcutSwitch',
      vars: { count: c.sidebarSwitches, mod },
      actions: [{ id: 'shortcuts', labelKey: 'coach.action.seeShortcuts', run: { type: 'help' } }],
    });
  }

  // 5. Jamais la palette → Alt+K.
  if ((c.sidebarSwitches || 0) >= 25 && !(c.paletteOpens > 0)) {
    tips.push({
      id: 'palette',
      type: 'palette',
      key: 'coach.palette',
      vars: { mod },
      actions: [{ id: 'palette', labelKey: 'coach.action.tryPalette', run: { type: 'palette' } }],
    });
  }

  // 6. Site visité souvent hors des apps → en faire une app.
  const appHosts = new Set(apps.map((a) => hostOf(a.url || a.homeUrl)).filter(Boolean));
  const visits = new Map();
  for (const entry of s.history || []) {
    const host = hostOf(entry.url);
    if (!host || appHosts.has(host) || !/^https:/i.test(entry.url)) continue;
    const prev = visits.get(host) || { count: 0, url: entry.url, title: entry.title };
    prev.count += entry.visits || 1;
    visits.set(host, prev);
  }
  const frequent = [...visits.entries()].filter(([, v]) => v.count >= FREQUENT_VISITS).sort((x, y) => y[1].count - x[1].count)[0];
  if (frequent) {
    const [host, info] = frequent;
    let origin = '';
    try {
      origin = new URL(info.url).origin;
    } catch {
      origin = '';
    }
    if (origin) {
      tips.push({
        id: `frequent-site:${host}`,
        type: 'frequent-site',
        key: 'coach.frequentSite',
        vars: { host, count: info.count },
        actions: [{ id: 'createApp', labelKey: 'coach.action.createApp', run: { type: 'createApp', name: host, url: origin } }],
      });
    }
  }

  // 7. Même app, même heure, plusieurs jours → automatisation.
  const scheduled = new Set(
    (s.rules || [])
      .filter((r) => r.trigger === 'time')
      .flatMap((r) => (r.actions || []).filter((a) => a.type === 'openApp').map((a) => a.appId))
  );
  let routine = null;
  for (const [appId, hours] of Object.entries(s.opens || {})) {
    if (!byId.has(appId) || scheduled.has(appId)) continue;
    for (const [hour, days] of Object.entries(hours)) {
      if (days.length >= ROUTINE_DAYS && (!routine || days.length > routine.days)) {
        routine = { appId, hour: Number(hour), days: days.length };
      }
    }
  }
  if (routine) {
    const app = byId.get(routine.appId);
    const at = `${String(routine.hour).padStart(2, '0')}:00`;
    tips.push({
      id: `routine:${routine.appId}:${routine.hour}`,
      type: 'routine',
      key: 'coach.routine',
      vars: { app: app.name, at, days: routine.days },
      actions: [{
        id: 'automation',
        labelKey: 'coach.action.automate',
        run: { type: 'automation', name: `${app.name} — ${at}`, at, appId: routine.appId },
      }],
    });
  }

  // 8. Longue séance sans pause → respirer une minute (Air Focus).
  const streak = s.activity;
  if (streak && streak.lastActive - streak.since >= LONG_SESSION_MS && now - streak.lastActive < BREAK_MS) {
    tips.unshift({
      id: `long-session:${streak.since}`,
      type: 'long-session',
      key: 'coach.longSession',
      vars: { minutes: Math.round((streak.lastActive - streak.since) / 60000) },
      actions: s.airFocus
        ? [{ id: 'breathe', labelKey: 'coach.action.breathe', run: { type: 'breathe' } }]
        : [{ id: 'rest', labelKey: 'coach.action.rest', run: { type: 'rest' } }],
    });
  }

  return tips;
}

export function pickTip(snapshot, memory = {}) {
  const now = snapshot.now;
  if (now - (snapshot.startedAt || 0) < WARMUP_MS) return null;
  if (memory.lastTipAt && now - memory.lastTipAt < MIN_GAP_MS) return null;
  const dismissed = new Set(memory.dismissed || []);
  const shownAt = memory.shownAt || {};
  return candidateTips(snapshot).find(
    (tip) => !dismissed.has(tip.type) && !(shownAt[tip.id] && now - shownAt[tip.id] < TIP_COOLDOWN_MS)
  ) || null;
}
