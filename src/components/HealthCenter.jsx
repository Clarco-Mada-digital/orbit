import { useCallback, useEffect, useState } from 'react';
import { HeartPulse, Moon, RefreshCw, Loader2 } from 'lucide-react';
import { useT } from '../lib/i18n';
import { useStore } from '../stores/useStore';
import { useMediaStore } from '../lib/mediaStore';
import { getRegisteredWebviews, getWebContentsIdFor } from '../lib/webviewRegistry';
import { isAppBusy, memorySummary, sleepCandidates } from '../lib/health';
import { formatBytes } from './StorageSettings';

// ---------------------------------------------------------------------------
// Réglages → Santé : ce que chaque app consomme (mémoire, données), la mise en
// veille en un clic, l'économie de données et l'état des moteurs.
// ---------------------------------------------------------------------------
const REFRESH_MS = 3000;
const SWITCH =
  "w-12 h-6 flex-shrink-0 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6";

export default function HealthCenter() {
  const t = useT();
  const apps = useStore((s) => s.apps);
  const activeApp = useStore((s) => s.activeApp);
  const splitView = useStore((s) => s.splitView);
  const dataSaver = useStore((s) => s.settings.dataSaver === true);
  const updateSettings = useStore((s) => s.updateSettings);
  const toggleAppSleep = useStore((s) => s.toggleAppSleep);
  const media = useMediaStore((s) => s.media);
  const [live, setLive] = useState({ open: new Set(), memory: {}, usage: {} });
  const [engines, setEngines] = useState(null);
  const [updating, setUpdating] = useState(false);
  const [updateFailed, setUpdateFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    const read = async () => {
      const ids = getRegisteredWebviews().map(([appId]) => [appId, getWebContentsIdFor(appId)]);
      const [byId, usage] = await Promise.all([
        window.electronAPI?.getAppsMemory?.(ids.map(([, id]) => id).filter(Boolean)),
        window.electronAPI?.dataSaver?.usage(),
      ]);
      if (!alive) return;
      const memory = Object.fromEntries(ids.filter(([, id]) => byId?.[id]).map(([appId, id]) => [appId, byId[id]]));
      setLive({ open: new Set(ids.map(([appId]) => appId)), memory, usage: usage || {} });
    };
    read().catch(() => {});
    const timer = setInterval(() => read().catch(() => {}), REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [apps]);

  const loadEngines = useCallback(
    () => window.electronAPI?.health?.engines().then((list) => setEngines(Array.isArray(list) ? list : [])).catch(() => setEngines([])),
    [],
  );
  useEffect(() => {
    loadEngines();
  }, [loadEngines]);

  const updateYtdlp = async () => {
    setUpdating(true);
    const res = await window.electronAPI?.health?.updateYtdlp().catch(() => null);
    setUpdating(false);
    setUpdateFailed(!res?.success);
    loadEngines();
  };

  const state = { activeApp, splitIds: splitView?.appIds || [], media };
  const idle = sleepCandidates(apps, live.open, state);
  const { totalKb, shared } = memorySummary(live.memory);
  const received = Object.values(live.usage).reduce((n, u) => n + u.received, 0);
  const avoided = Object.values(live.usage).reduce((n, u) => n + u.avoided, 0);
  const rows = apps
    .filter((a) => live.open.has(a.id) || live.usage[a.id]?.received)
    .sort((a, b) => (live.memory[b.id]?.residentSet || 0) - (live.memory[a.id]?.residentSet || 0));

  const engineText = (e) => {
    if (!e.installed) return t('hc.engineAbsent');
    if (e.stale) return t('hc.engineStale');
    if (e.updatedAt) return t('hc.engineUpdated', { date: new Date(e.updatedAt).toLocaleDateString() });
    if (e.id === 'piper') return t('hc.engineVoices', { count: e.voices });
    return e.version ? t('hc.engineVersion', { version: e.version }) : t('hc.engineInstalled');
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="mb-1 flex items-center gap-2 text-lg font-semibold">
          <HeartPulse size={18} /> {t('hc.title')}
        </h3>
        <p className="text-sm text-text-muted">{t('hc.desc')}</p>
      </div>

      <div className="card">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <div className="mr-auto">
            <h4 className="font-semibold">{t('hc.apps')}</h4>
            <p className="text-xs text-text-muted">
              {t('hc.totals', { memory: formatBytes(totalKb * 1024), data: formatBytes(received) })}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!idle.length}
            onClick={() => idle.forEach((a) => toggleAppSleep(a.id))}
          >
            <Moon size={14} /> {t('hc.sleepIdle', { count: idle.length })}
          </button>
        </div>
        {rows.length === 0 ? (
          <p className="text-sm text-text-muted">{t('hc.noApp')}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-text-muted">
                <th className="py-1 font-medium">{t('hc.colApp')}</th>
                <th className="py-1 text-right font-medium">{t('hc.colMemory')}</th>
                <th className="py-1 text-right font-medium">{t('hc.colData')}</th>
                <th className="w-28" />
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => {
                const mem = live.memory[a.id];
                return (
                  <tr key={a.id} className="border-t border-border">
                    <td className="max-w-0 truncate py-2 pr-2">{a.name}</td>
                    <td className="whitespace-nowrap py-2 text-right tabular-nums" title={shared.has(a.id) ? t('hc.shared') : undefined}>
                      {mem ? `${formatBytes(mem.residentSet * 1024)}${shared.has(a.id) ? ' *' : ''}` : '—'}
                    </td>
                    <td className="whitespace-nowrap py-2 pl-3 text-right tabular-nums">{formatBytes(live.usage[a.id]?.received)}</td>
                    <td className="py-1 pl-3 text-right">
                      {a.sleeping ? (
                        <span className="text-xs text-text-muted">{t('hc.asleep')}</span>
                      ) : isAppBusy(a.id, state) ? (
                        <span className="text-xs text-text-muted">{t('hc.inUse')}</span>
                      ) : live.open.has(a.id) ? (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => toggleAppSleep(a.id)}>
                          <Moon size={13} /> {t('hc.sleep')}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-xs text-text-muted">
          {shared.size > 0 && `* ${t('hc.shared')} `}
          {t('hc.dataNote')}
        </p>
      </div>

      <div className="card">
        <label className="flex cursor-pointer items-center justify-between gap-4">
          <div>
            <div className="font-semibold">{t('hc.saver')}</div>
            <div className="text-sm text-text-muted">{t('hc.saverDesc')}</div>
          </div>
          <input type="checkbox" className={SWITCH} checked={dataSaver} onChange={(e) => updateSettings({ dataSaver: e.target.checked })} />
        </label>
        {avoided > 0 && <p className="mt-2 text-sm text-success">{t('hc.avoided', { size: formatBytes(avoided) })}</p>}
      </div>

      <div className="card">
        <h4 className="mb-2 font-semibold">{t('hc.engines')}</h4>
        {!engines ? (
          <Loader2 size={16} className="animate-spin text-text-muted" />
        ) : (
          engines.map((e) => (
            <div key={e.id} className="flex items-center gap-3 border-t border-border py-2 text-sm first-of-type:border-t-0">
              <div className="mr-auto">
                <div className="font-medium">{t(`hc.engine.${e.id}`)}</div>
                <div className={`text-xs ${e.stale ? 'text-warning' : 'text-text-muted'}`}>{engineText(e)}</div>
                {e.id === 'ytdlp' && updateFailed && <div className="text-xs text-error">{t('hc.updateFailed')}</div>}
              </div>
              {e.id === 'ytdlp' && e.managed && (
                <button type="button" className="btn btn-secondary btn-sm" disabled={updating} onClick={updateYtdlp}>
                  <RefreshCw size={13} className={updating ? 'animate-spin' : ''} /> {t('hc.update')}
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
