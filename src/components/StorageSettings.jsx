import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, FolderInput, RotateCcw, HardDrive, AlertTriangle } from 'lucide-react';
import { useT } from '../lib/i18n';

// ---------------------------------------------------------------------------
// Réglages → Stockage
//
// Où Orbit range ses fichiers (voix, modèles d'IA, données des extensions,
// sessions…), combien ils pèsent, et — pour les gros fichiers partageables —
// choisir un autre dossier. Objectif : un seul exemplaire des voix Piper ou
// des modèles pour tous les programmes de la machine, au lieu d'une copie par
// projet. Voir electron/storage-locations.js.
// ---------------------------------------------------------------------------
const api = () => window.electronAPI?.storage;

const GROUPS = ['voice', 'ai', 'extension', 'tools', 'extensions', 'browsing'];
const KNOWN_ERRORS = ['not-absolute', 'root', 'same', 'nested', 'not-movable', 'unknown-location', 'missing'];

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} o`;
  const units = ['Ko', 'Mo', 'Go', 'To'];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1).replace('.', ',')} ${units[i]}`;
}

export default function StorageSettings() {
  const t = useT();
  const [data, setData] = useState(null);
  const [sizes, setSizes] = useState({});
  const [pending, setPending] = useState(null); // { id, dir } — dossier choisi, en attente du mode
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null); // { id, kind, text }

  const label = (loc) =>
    loc.id.startsWith('extension:') ? t('stor.extension', { name: loc.title || loc.id.slice(10) }) : t(`stor.loc.${loc.id}`);

  const refresh = useCallback(async () => {
    const res = await api()?.list();
    if (!res?.success) return;
    setData(res);
    // Tailles l'une après l'autre : un profil de navigation peut compter des
    // milliers de fichiers, inutile de tout lancer en même temps.
    for (const id of ['userData', ...res.locations.map((l) => l.id)]) {
      const size = await api()?.size(id);
      if (size?.success) setSizes((prev) => ({ ...prev, [id]: size }));
    }
  }, []);

  useEffect(() => {
    // Chargement asynchrone depuis le processus principal : l'état est posé
    // dans les rappels, pas pendant l'effet lui-même.
    const timer = setTimeout(refresh, 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  const sizeText = (id) => {
    const s = sizes[id];
    if (!s) return t('stor.measuring');
    return `${s.partial ? '≥ ' : ''}${formatBytes(s.bytes)}`;
  };

  const errorText = (error) =>
    KNOWN_ERRORS.includes(error) ? t(`stor.err.${error}`) : t('stor.err.generic', { error: error || '?' });

  const report = (id, res) => {
    if (!res?.success) {
      setMessage({ id, kind: 'error', text: errorText(res?.error) });
      return;
    }
    const parts = [t('stor.done', { dir: res.dir })];
    if (res.moved) parts.push(t('stor.moved', { count: res.moved }));
    if (res.deduplicated) parts.push(t('stor.deduped', { count: res.deduplicated, size: formatBytes(res.savedBytes) }));
    if (res.conflicts?.length) parts.push(t('stor.conflicts', { list: res.conflicts.join(', ') }));
    setMessage({ id, kind: res.conflicts?.length ? 'warn' : 'ok', text: parts.join(' ') });
  };

  const choose = async (id) => {
    setMessage(null);
    const res = await api()?.pick(id);
    if (res?.success) setPending({ id, dir: res.dir });
    else if (res?.error && res.error !== 'cancelled') report(id, res);
  };

  const apply = async (move) => {
    const { id, dir } = pending;
    setPending(null);
    setBusy(id);
    const res = await api()?.set(id, dir, move);
    setBusy('');
    report(id, res);
    setSizes({});
    refresh();
  };

  const reset = async (id) => {
    setBusy(id);
    const res = await api()?.reset(id, true);
    setBusy('');
    report(id, res);
    setSizes({});
    refresh();
  };

  const open = async (id) => {
    const res = await api()?.open(id);
    if (res && !res.success) setMessage({ id, kind: 'error', text: errorText(res.error) });
  };

  if (!data) return <p className="text-sm text-text-muted">{t('stor.loading')}</p>;

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold mb-1 flex items-center gap-2">
          <HardDrive size={18} /> {t('stor.title')}
        </h3>
        <p className="text-sm text-text-muted">{t('stor.desc')}</p>
      </div>

      <div className="card flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-0">
          <div className="font-medium">{t('stor.userData')}</div>
          <div className="text-xs text-text-muted font-mono truncate" title={data.userData}>
            {data.userData}
          </div>
        </div>
        <span className="text-sm tabular-nums text-text-muted">{sizeText('userData')}</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => open('userData')}>
          <FolderOpen size={14} /> {t('stor.open')}
        </button>
      </div>

      {GROUPS.map((group) => {
        const items = data.locations.filter((l) => l.group === group);
        if (!items.length) return null;
        return (
          <div key={group} className="card space-y-1">
            <h4 className="font-semibold mb-1">{t(`stor.group.${group}`)}</h4>
            {group === 'voice' && <p className="text-xs text-text-muted mb-2">{t('stor.voiceHint')}</p>}
            {items.map((loc) => (
              <div key={loc.id} className="py-2 border-t border-border first-of-type:border-t-0">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex-1 min-w-[12rem]">
                    <div className="text-sm font-medium flex items-center gap-2">
                      {label(loc)}
                      {loc.custom && (
                        <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-accent-primary/15 text-accent-primary">
                          {t('stor.custom')}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-text-muted font-mono truncate" title={loc.dir}>
                      {loc.dir}
                    </div>
                  </div>
                  <span className="text-sm tabular-nums text-text-muted w-20 text-right">
                    {loc.exists ? sizeText(loc.id) : t('stor.empty')}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => open(loc.id)}
                    disabled={!loc.exists}
                    title={t('stor.open')}
                  >
                    <FolderOpen size={14} />
                  </button>
                  {loc.movable && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => choose(loc.id)}
                      disabled={Boolean(busy)}
                    >
                      <FolderInput size={14} /> {busy === loc.id ? t('stor.moving') : t('stor.change')}
                    </button>
                  )}
                  {loc.movable && loc.custom && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => reset(loc.id)}
                      disabled={Boolean(busy)}
                      title={t('stor.resetHint')}
                    >
                      <RotateCcw size={14} /> {t('stor.reset')}
                    </button>
                  )}
                </div>

                {pending?.id === loc.id && (
                  <div className="mt-2 p-3 rounded-lg bg-bg-hover space-y-2">
                    <div className="text-sm">
                      {t('stor.newDir')} <span className="font-mono text-xs break-all">{pending.dir}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => apply(true)}>
                        {t('stor.move')}
                      </button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => apply(false)}>
                        {t('stor.useAsIs')}
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPending(null)}>
                        {t('stor.cancel')}
                      </button>
                    </div>
                    <p className="text-xs text-text-muted">{t('stor.moveHint')}</p>
                  </div>
                )}

                {message?.id === loc.id && (
                  <p
                    role={message.kind === 'error' ? 'alert' : undefined}
                    className={`mt-2 text-xs flex items-start gap-1.5 ${
                      message.kind === 'error' ? 'text-error' : message.kind === 'warn' ? 'text-warning' : 'text-success'
                    }`}
                  >
                    {message.kind !== 'ok' && <AlertTriangle size={12} className="mt-0.5 flex-shrink-0" />}
                    {message.text}
                  </p>
                )}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
