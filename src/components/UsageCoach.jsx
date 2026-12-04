// ---------------------------------------------------------------------------
// Conseils d'utilisation — une petite carte dans l'interface d'Orbit (jamais
// dans une page, jamais d'icône dans la barre), au plus une toutes les
// 20 minutes, avec un bouton qui applique le conseil.
//
// Coût : un abonnement au store (changement d'app), un écouteur de clic
// passif, et une évaluation toutes les 2 minutes. Rien ne tourne si les
// conseils sont désactivés.
// ---------------------------------------------------------------------------
import { useEffect, useRef, useState } from 'react';
import { Lightbulb, X } from 'lucide-react';
import { useStore } from '../stores/useStore';
import { useExtensionApps, runAppCommand } from '../lib/extensionAppsStore';
import { useHistoryStore } from '../lib/historyStore';
import { useMediaStore } from '../lib/mediaStore';
import { pickTip, recordOpen, pruneOpens, trackActivity } from '../lib/usageCoach';
import { getWebview } from '../lib/webviewRegistry';
import { noteSidebarSwitch, usageCounters } from '../lib/usageTracker';
import { useT } from '../lib/i18n';

const STORAGE_KEY = 'orbit-usage-v1';
const EVAL_MS = 2 * 60 * 1000;
const AUTO_HIDE_MS = 30 * 1000;

function loadMemory() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      opens: pruneOpens(raw.opens || {}, Date.now()),
      shownAt: raw.shownAt && typeof raw.shownAt === 'object' ? raw.shownAt : {},
      lastTipAt: Number(raw.lastTipAt) || 0,
    };
  } catch {
    return { opens: {}, shownAt: {}, lastTipAt: 0 };
  }
}

function saveMemory(memory) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
  } catch {
    /* stockage plein : les conseils resteront simplement moins pertinents */
  }
}

// Commande d'app d'extension qui propose une pause (`provides: "break"`).
function breakCommand() {
  for (const app of useExtensionApps.getState().apps) {
    const cmd = app.commands.find((c) => c.provides === 'break');
    if (cmd) return { appId: app.id, command: cmd.id };
  }
  return null;
}

export default function UsageCoach({ onOpenHelp, onOpenPalette }) {
  const t = useT();
  const enabled = useStore((s) => s.settings?.usageTipsEnabled !== false);
  const [tip, setTip] = useState(null);
  const memoryRef = useRef(null);
  const startedAtRef = useRef(0);
  const lastSeenRef = useRef({});
  const transitionsRef = useRef([]);
  const sidebarClickRef = useRef(0);
  const activityRef = useRef(null);

  useEffect(() => {
    if (!enabled) return undefined;
    if (!memoryRef.current) memoryRef.current = loadMemory();
    if (!startedAtRef.current) startedAtRef.current = Date.now();

    // Clic dans la barre latérale : un changement d'app juste après est
    // compté comme « à la souris ».
    const onPointer = (event) => {
      if (event.target?.closest?.('aside')) sidebarClickRef.current = Date.now();
    };
    window.addEventListener('pointerdown', onPointer, { passive: true, capture: true });

    const unsubscribe = useStore.subscribe((state, prev) => {
      if (!state.activeApp || state.activeApp === prev.activeApp) return;
      const now = Date.now();
      if (now - sidebarClickRef.current < 800) noteSidebarSwitch();
      if (prev.activeApp) lastSeenRef.current[prev.activeApp] = now;
      lastSeenRef.current[state.activeApp] = now;
      transitionsRef.current = [
        ...transitionsRef.current.slice(-39),
        { from: prev.activeApp, to: state.activeApp, at: now },
      ];
      if ((state.apps || []).some((a) => a.id === state.activeApp)) {
        memoryRef.current.opens = recordOpen(memoryRef.current.opens, state.activeApp, now);
        saveMemory(memoryRef.current);
      }
    });

    const evaluate = () => {
      if (document.hidden) return;
      const st = useStore.getState();
      const now = Date.now();
      activityRef.current = trackActivity(activityRef.current, document.hasFocus(), now);
      // Ce qui est affiché est « vu » en continu.
      for (const id of [st.activeApp, ...(st.splitView?.appIds || [])]) {
        if (id) lastSeenRef.current[id] = now;
      }
      const media = useMediaStore.getState().media || {};
      const memory = memoryRef.current;
      const next = pickTip(
        {
          now,
          startedAt: startedAtRef.current,
          apps: (st.apps || []).filter((a) => a.scope === 'all' || a.profileId === st.activeProfile),
          activeApp: st.activeApp,
          split: st.splitView?.appIds || [],
          playing: Object.fromEntries(Object.entries(media).map(([id, m]) => [id, Boolean(m?.playing)])),
          autoSleepMinutes: st.settings?.autoSleepMinutes || 0,
          lastSeen: lastSeenRef.current,
          counters: usageCounters(),
          transitions: transitionsRef.current,
          history: (useHistoryStore.getState().entries || []).slice(0, 400),
          opens: memory.opens,
          rules: st.rules || [],
          mac: window.electronAPI?.platform === 'darwin',
          activity: activityRef.current,
          // Une app d'extension propose une pause (Air Focus : respirer).
          breakAvailable: Boolean(breakCommand()),
        },
        { ...memory, dismissed: st.settings?.usageTipsDismissed || [] }
      );
      if (!next) return;
      memory.lastTipAt = now;
      memory.shownAt = { ...memory.shownAt, [next.id]: now };
      saveMemory(memory);
      setTip(next);
    };
    const timer = setInterval(evaluate, EVAL_MS);

    return () => {
      clearInterval(timer);
      unsubscribe();
      window.removeEventListener('pointerdown', onPointer, { capture: true });
    };
  }, [enabled]);

  // Disparaît seul : un conseil ignoré n'a pas à rester à l'écran.
  useEffect(() => {
    if (!tip) return undefined;
    const timer = setTimeout(() => setTip(null), AUTO_HIDE_MS);
    return () => clearTimeout(timer);
  }, [tip]);

  if (!enabled || !tip) return null;

  const run = (descriptor) => {
    const st = useStore.getState();
    switch (descriptor.type) {
      case 'split':
        for (const id of descriptor.appIds) {
          if (st.apps.find((a) => a.id === id)?.sleeping) st.toggleAppSleep(id);
        }
        st.setSplitView({ appIds: descriptor.appIds, direction: 'row', sizes: [0.5, 0.5] });
        st.setActiveApp(descriptor.appIds[0]);
        break;
      case 'sleep':
        if (!st.apps.find((a) => a.id === descriptor.appId)?.sleeping) st.toggleAppSleep(descriptor.appId);
        break;
      case 'autoSleep':
        st.updateSettings({ autoSleepMinutes: descriptor.minutes });
        break;
      case 'sleepOthers': {
        const keep = new Set([st.activeApp, ...(st.splitView?.appIds || [])]);
        for (const app of st.apps) {
          if (!app.sleeping && !app.native && !keep.has(app.id)) st.toggleAppSleep(app.id);
        }
        break;
      }
      case 'createApp':
        st.addApp({
          profileId: st.activeProfile,
          recipeId: null,
          name: descriptor.name,
          url: descriptor.url,
          homeUrl: descriptor.url,
          icon: '🌐',
          color: '#6366f1',
          unread: 0,
          sleeping: false,
        });
        break;
      case 'automation':
        st.addRule({
          name: descriptor.name,
          trigger: 'time',
          at: descriptor.at,
          days: [1, 2, 3, 4, 5],
          actions: [{ type: 'openApp', appId: descriptor.appId }],
        });
        break;
      case 'breathe': {
        // La pause proposée par une app d'extension (Air Focus : respirer).
        activityRef.current = null;
        const cmd = breakCommand();
        if (cmd) runAppCommand(cmd.appId, cmd.command, { origin: 'orbit' });
        break;
      }
      case 'rest':
        activityRef.current = null;
        break;
      case 'help':
        onOpenHelp?.();
        break;
      case 'palette':
        onOpenPalette?.();
        break;
      default:
        break;
    }
    setTip(null);
  };

  const never = () => {
    const st = useStore.getState();
    const dismissed = new Set(st.settings?.usageTipsDismissed || []);
    dismissed.add(tip.type);
    st.updateSettings({ usageTipsDismissed: [...dismissed] });
    setTip(null);
  };

  return (
    <div
      className="fixed bottom-4 right-4 z-[9000] w-[min(360px,calc(100vw-2rem))] rounded-xl border border-border bg-bg-elevated p-3 shadow-xl"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-start gap-2">
        <Lightbulb size={16} className="mt-0.5 shrink-0 text-amber-400" />
        <p className="min-w-0 flex-1 text-sm text-text-primary">{t(tip.key, tip.vars)}</p>
        <button
          type="button"
          onClick={() => setTip(null)}
          className="rounded p-0.5 text-text-muted hover:bg-bg-hover"
          aria-label={t('coach.close')}
        >
          <X size={14} />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
        <button type="button" onClick={never} className="mr-auto text-[11px] text-text-muted hover:text-text-secondary">
          {t('coach.never')}
        </button>
        {tip.actions.map((action, index) => (
          <button
            key={action.id}
            type="button"
            onClick={() => run(action.run)}
            className={index === 0
              ? 'rounded-lg bg-accent-primary px-3 py-1 text-xs font-medium text-white hover:opacity-90'
              : 'rounded-lg px-3 py-1 text-xs text-text-secondary hover:bg-bg-hover'}
          >
            {t(action.labelKey)}
          </button>
        ))}
      </div>
    </div>
  );
}
