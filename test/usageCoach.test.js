import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  candidateTips,
  pickTip,
  frequentPair,
  recordOpen,
  pruneOpens,
  WARMUP_MS,
  IDLE_APP_MS,
} from '../src/lib/usageCoach.js';
import { looksLikeSecret, createClipboardHistory } from '../electron/clipboard-history.js';

const NOW = new Date(2026, 11, 3, 10, 0).getTime();
const base = (extra = {}) => ({
  now: NOW,
  startedAt: NOW - 2 * IDLE_APP_MS,
  apps: [
    { id: 'a', name: 'Gmail', url: 'https://mail.google.com' },
    { id: 'b', name: 'Slack', url: 'https://app.slack.com' },
  ],
  activeApp: 'a',
  split: [],
  playing: {},
  autoSleepMinutes: 0,
  lastSeen: { a: NOW, b: NOW },
  counters: {},
  transitions: [],
  history: [],
  opens: {},
  rules: [],
  ...extra,
});

test('rien pendant l’échauffement ni juste après un conseil', () => {
  const snap = base({ startedAt: NOW - WARMUP_MS + 1000, lastSeen: {} });
  assert.equal(pickTip(snap), null);
  assert.equal(pickTip(base({ lastSeen: {} }), { lastTipAt: NOW - 1000 }), null);
});

test('app oubliée → veille ; pas si la veille auto est active ou si elle joue', () => {
  const snap = base({ lastSeen: { a: NOW, b: NOW - IDLE_APP_MS - 1 } });
  assert.equal(pickTip(snap).type, 'idle-app');
  assert.equal(candidateTips({ ...snap, autoSleepMinutes: 30 }).some((t) => t.type === 'idle-app'), false);
  assert.equal(candidateTips({ ...snap, playing: { b: true } }).some((t) => t.type === 'idle-app'), false);
});

test('aller-retour entre deux apps → écran partagé', () => {
  const transitions = Array.from({ length: 6 }, (_, i) => ({
    from: i % 2 ? 'a' : 'b', to: i % 2 ? 'b' : 'a', at: NOW - i * 1000,
  }));
  assert.deepEqual(frequentPair(transitions, NOW).appIds.sort(), ['a', 'b']);
  const tip = pickTip(base({ transitions }));
  assert.equal(tip.type, 'split-pair');
  // Déjà côte à côte : rien à proposer.
  assert.equal(candidateTips(base({ transitions, split: ['a', 'b'] })).some((t) => t.type === 'split-pair'), false);
});

test('conseil masqué ou déjà montré aujourd’hui : on passe', () => {
  const snap = base({ lastSeen: { a: NOW, b: 0 } });
  assert.equal(pickTip(snap, { dismissed: ['idle-app'] }), null);
  assert.equal(pickTip(snap, { shownAt: { 'idle-app:b': NOW - 1000 } }), null);
});

test('site fréquent hors des apps → créer une app', () => {
  const history = [{ url: 'https://github.com/x', title: 'x', visits: 9 }, { url: 'https://mail.google.com/y', visits: 50 }];
  const tip = candidateTips(base({ history })).find((t) => t.type === 'frequent-site');
  assert.equal(tip.vars.host, 'github.com');
  assert.equal(tip.actions[0].run.url, 'https://github.com');
});

test('habitude : même app, même heure, 3 jours → automatisation', () => {
  let opens = {};
  for (let d = 0; d < 3; d++) opens = recordOpen(opens, 'a', NOW - d * 86400000);
  const tip = candidateTips(base({ opens })).find((t) => t.type === 'routine');
  assert.equal(tip.vars.at, '10:00');
  // Déjà automatisée : rien.
  const rules = [{ trigger: 'time', actions: [{ type: 'openApp', appId: 'a' }] }];
  assert.equal(candidateTips(base({ opens, rules })).some((t) => t.type === 'routine'), false);
  // Les jours de plus d'une semaine disparaissent.
  assert.deepEqual(pruneOpens(recordOpen({}, 'a', NOW - 30 * 86400000), NOW), {});
});

test('raccourcis : beaucoup de clics, aucun raccourci', () => {
  const tips = candidateTips(base({ counters: { sidebarSwitches: 30 } }));
  assert.ok(tips.some((t) => t.type === 'shortcut-switch'));
  assert.ok(tips.some((t) => t.type === 'palette'));
  assert.equal(candidateTips(base({ counters: { sidebarSwitches: 30, keyboardSwitches: 1, paletteOpens: 2 } })).length, 0);
});

test('presse-papiers : les secrets ne sont jamais gardés', async () => {
  assert.equal(looksLikeSecret('Tr0ub4dor&3x'), true);
  // Forme d'une clef d'API, composée ici pour ne ressembler à aucune vraie.
  assert.equal(looksLikeSecret(`sk-${'x'.repeat(24)}`), true);
  assert.equal(looksLikeSecret('bonjour à tous'), false);
  assert.equal(looksLikeSecret('https://example.com/A1b2?x=Y'), false);
  assert.equal(looksLikeSecret('jean.dupont@example.com'), false);

  let clip = 'avant';
  const history = createClipboardHistory({
    read: async () => clip,
    write: async (t) => { clip = t; return true; },
    isSecret: (t) => t === 'marqué',
  });
  history.setEnabled(true);
  await new Promise((r) => setTimeout(r, 5));
  await history.poll(); // « avant » était déjà là : ignoré
  clip = 'premier texte';
  await history.poll();
  clip = 'marqué';
  await history.poll();
  clip = 'Xy9$abcdEF';
  await history.poll();
  assert.deepEqual(history.list().map((i) => i.text), ['premier texte']);
  history.setEnabled(false);
  assert.equal(history.list().length, 0);
});

test('longue séance : compteur remis à zéro par une vraie pause, conseil après 90 min', async () => {
  const { trackActivity, LONG_SESSION_MS, BREAK_MS } = await import('../src/lib/usageCoach.js');
  let streak = null;
  const start = NOW - LONG_SESSION_MS - 60000;
  for (let t = start; t <= NOW; t += 120000) streak = trackActivity(streak, true, t);
  assert.equal(streak.since, start);
  const tip = pickTip(base({ activity: streak, breakAvailable: true }));
  assert.equal(tip.type, 'long-session');
  assert.equal(tip.actions[0].run.type, 'breathe');
  assert.equal(candidateTips(base({ activity: streak })).find((t) => t.type === 'long-session').actions[0].run.type, 'rest');
  // Une absence de plus de 5 min : nouvelle séance.
  const after = trackActivity(streak, true, NOW + BREAK_MS + 1000);
  assert.equal(after.since, NOW + BREAK_MS + 1000);
  // Fenêtre sans focus : le temps ne s'accumule pas.
  assert.equal(trackActivity(streak, false, NOW + 1000).lastActive, streak.lastActive);
});
