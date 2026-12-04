// ---------------------------------------------------------------------------
// Pont des outils d'Orbit dans la fenêtre principale.
//
// • Crée l'exécuteur (lib/orbitToolExecutor.js) branché sur le store et les
//   <webview>, et l'enregistre pour l'assistant (lib/orbitToolHost.js).
// • Reçoit les appels relayés par le processus principal (agent MCP,
//   fenêtre-panneau) et, quand il le faut, demande l'accord de l'utilisateur
//   dans une carte en bas à droite de l'interface d'Orbit — jamais dans une
//   page.
// ---------------------------------------------------------------------------
import { useEffect, useMemo, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { useStore } from '../stores/useStore';
import { useHistoryStore } from '../lib/historyStore';
import { getWebview } from '../lib/webviewRegistry';
import { splitForDrop } from '../lib/splitDrop';
import { migrateThemeSetting } from '../lib/themes';
import { notesCall } from '../lib/notesStore';
import { resolveProxy } from '../lib/session';
import { networkOfRule } from '../lib/privateNetwork';
import { createOrbitToolExecutor } from '../lib/orbitToolExecutor';
import { registerToolExecutor } from '../lib/orbitToolHost';
import { describeToolCall } from '../lib/orbitTools';
import { useT } from '../lib/i18n';
import { useSecurityStore } from '../lib/securityStore';
import { startFocusBoost, stopFocusBoost, listFocusBoosts } from '../lib/airFocusHost';
import { useExtensionApps, runAppCommand } from '../lib/extensionAppsStore';

export function createAppToolExecutor() {
  return createOrbitToolExecutor({
    getState: useStore.getState,
    getWebview,
    openBeside: (url, options = {}) => {
      const st = useStore.getState();
      const anchor = st.activeApp;
      const id = st.openFlyPage(url, options);
      if (!id || !anchor || anchor === id) return id;
      const result = splitForDrop(useStore.getState().splitView, anchor, id, 'right');
      if (result?.splitView) st.setSplitView(result.splitView);
      if (result?.activeApp) st.setActiveApp(result.activeApp);
      return id;
    },
    historyEntries: () => useHistoryStore.getState().entries || [],
    createNote: ({ title, text }) => notesCall('create', { title, text, kind: 'markdown' }),
    // Apps d'extension : la page de l'app exécute ; « assistant » lui dit
    // d'où vient la demande (Onda refuse alors les adresses du réseau local).
    extensionApps: {
      list: () => useExtensionApps.getState().apps,
      call: (appId, tool, args) => runAppCommand(appId, tool, { args, origin: 'assistant' }),
    },
    focusBoost: {
      start: (args) => startFocusBoost(args),
      stop: () => stopFocusBoost(),
      list: () => listFocusBoosts(),
    },
    setThemeMode: (mode) => {
      const st = useStore.getState();
      const { skin } = migrateThemeSetting(st.settings, st.settings.customThemes || []);
      st.updateSettings({ themeSkin: skin, themeMode: mode });
    },
    canAccessProfile: (profileId) => useSecurityStore.getState().isProfileAccessible(profileId),
    isPrivateNetwork: (app) => {
      const st = useStore.getState();
      const profile = (st.profiles || []).find((p) => p.id === app.profileId);
      return networkOfRule(resolveProxy(app, profile, st.settings?.globalProxy)) === 'tor';
    },
  });
}

export default function OrbitToolBridge() {
  const t = useT();
  const executor = useMemo(() => createAppToolExecutor(), []);
  const [queue, setQueue] = useState([]);
  const apps = useStore((s) => s.apps);
  const flyPages = useStore((s) => s.flyPages);

  useEffect(() => registerToolExecutor(executor), [executor]);

  useEffect(() => {
    const off = window.electronAPI?.orbitTools?.onCall?.(async (payload) => {
      const { requestId, name, args, confirm } = payload || {};
      if (!requestId) return;
      // Orbit verrouillé (ou profil affiché verrouillé) : aucun agent n'agit.
      const security = useSecurityStore.getState();
      const activeProfile = useStore.getState().activeProfile;
      if (
        (security.appLockEnabled && !security.appUnlocked) ||
        !security.isProfileAccessible(activeProfile)
      ) {
        window.electronAPI?.orbitTools?.reply?.(requestId, { ok: false, error: 'Orbit is locked' });
        return;
      }
      if (confirm) {
        setQueue((list) => [...list, payload]);
        return;
      }
      const outcome = await executor.call(name, args);
      window.electronAPI?.orbitTools?.reply?.(requestId, outcome);
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, [executor]);

  const current = queue[0];
  const activeApp = useStore((s) => s.activeApp);
  const names = useMemo(() => {
    const map = Object.fromEntries([...apps, ...flyPages].map((a) => [a.id, a.name]));
    return { ...map, __active: map[activeApp] || '' };
  }, [apps, flyPages, activeApp]);

  if (!current) return null;

  let args = current.args;
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {
      args = {};
    }
  }
  const { key, vars } = describeToolCall(current.name, args || {}, names);

  const answer = async (allowed) => {
    setQueue((list) => list.slice(1));
    const outcome = allowed
      ? await executor.call(current.name, current.args)
      : { ok: false, error: 'the user declined this action in Orbit' };
    window.electronAPI?.orbitTools?.reply?.(current.requestId, outcome);
  };

  return (
    <div
      className="fixed bottom-4 right-4 z-[10001] w-[min(380px,calc(100vw-2rem))] rounded-xl border border-border bg-bg-elevated p-4 shadow-2xl"
      role="alertdialog"
      aria-labelledby="orbit-tool-confirm-title"
    >
      <div className="mb-2 flex items-start gap-2">
        <ShieldCheck size={18} className="mt-0.5 shrink-0 text-accent-primary" />
        <div className="min-w-0 flex-1">
          <p id="orbit-tool-confirm-title" className="text-sm font-semibold text-text-primary">
            {t('tools.confirm.title', { client: current.client || t('tools.confirm.agent') })}
          </p>
          <p className="mt-1 break-words text-sm text-text-secondary">{t(key, vars)}</p>
          {current.name === 'page_fill' && typeof args?.value === 'string' && (
            <p className="mt-2 max-h-24 overflow-y-auto whitespace-pre-wrap rounded-md bg-bg-secondary px-2 py-1 text-xs text-text-secondary">
              {args.value}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => answer(false)}
          className="rounded p-1 text-text-muted hover:bg-bg-hover"
          aria-label={t('tools.confirm.deny')}
        >
          <X size={16} />
        </button>
      </div>
      {queue.length > 1 && (
        <p className="mb-2 text-xs text-text-muted">{t('tools.confirm.queued', { count: queue.length - 1 })}</p>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => answer(false)}
          className="rounded-lg px-3 py-1.5 text-sm text-text-secondary hover:bg-bg-hover"
        >
          {t('tools.confirm.deny')}
        </button>
        <button
          type="button"
          onClick={() => answer(true)}
          className="rounded-lg bg-accent-primary px-3 py-1.5 text-sm font-medium text-white hover:opacity-90"
          autoFocus
        >
          {t('tools.confirm.allow')}
        </button>
      </div>
    </div>
  );
}
