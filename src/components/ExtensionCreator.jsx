import { useState } from 'react';
import { FolderOpen, Hammer, RotateCw, ShieldCheck, AlertTriangle, Check, X, Loader2 } from 'lucide-react';
import { useT } from '../lib/i18n';
import { useStore } from '../stores/useStore';
import { checkExtension, reloadExtension, useExtensionDev } from '../lib/extensionDev';

// Nouvelle extension : un nom, un type, puis le dossier où la créer.
export function ExtensionCreator({ busy, onCreate }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('page');

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} disabled={busy} className="btn btn-secondary">
        <Hammer size={16} /> {t('exdev.create')}
      </button>
    );
  }
  return (
    <form
      className="mt-4 w-full space-y-3 border-t border-border pt-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (name.trim() && (await onCreate({ name: name.trim(), kind }))) {
          setOpen(false);
          setName('');
        }
      }}
    >
      <label className="block text-sm">
        <span className="mb-1.5 block font-medium">{t('exdev.name')}</span>
        <input className="input" value={name} maxLength={45} autoFocus onChange={(e) => setName(e.target.value)} />
      </label>
      {['page', 'app'].map((k) => (
        <label key={k} className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="radio" name="extension-kind" className="mt-1" checked={kind === k} onChange={() => setKind(k)} />
          <span>
            <span className="block font-medium">{t(`exdev.kind.${k}`)}</span>
            <span className="block text-xs text-text-muted">{t(`exdev.kindDesc.${k}`)}</span>
          </span>
        </label>
      ))}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !name.trim()} className="btn btn-primary">
          {busy ? <Loader2 size={16} className="animate-spin" /> : <FolderOpen size={16} />} {t('exdev.pickFolder')}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn btn-secondary">
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}

// Outils d'une extension installée depuis un dossier.
export function ExtensionDevTools({ ext }) {
  const t = useT();
  const report = useExtensionDev((s) => s.reports[ext.id]);
  const [busy, setBusy] = useState(false);
  const run = async (fn) => {
    setBusy(true);
    try {
      await fn(ext);
    } finally {
      setBusy(false);
    }
  };
  const setWatch = (watch) => {
    const { extensions, updateExtensions } = useStore.getState();
    updateExtensions(extensions.map((e) => (e.id === ext.id ? { ...e, watch } : e)));
  };

  return (
    <div className="space-y-2 border-t border-border px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <label className="mr-auto flex cursor-pointer items-center gap-2" title={ext.path}>
          <input type="checkbox" checked={ext.watch === true} onChange={(e) => setWatch(e.target.checked)} />
          {t('exdev.watch')}
        </label>
        <button type="button" disabled={busy} onClick={() => run(checkExtension)} className="btn btn-secondary text-xs">
          <ShieldCheck size={13} /> {t('exdev.check')}
        </button>
        <button type="button" disabled={busy || !ext.enabled} onClick={() => run(reloadExtension)} className="btn btn-secondary text-xs">
          <RotateCw size={13} className={busy ? 'animate-spin' : ''} /> {t('exdev.reload')}
        </button>
        <button type="button" disabled={!ext.enabled} onClick={() => window.electronAPI?.extensionDev?.openFolder(ext.id)} className="btn btn-secondary text-xs">
          <FolderOpen size={13} /> {t('exdev.open')}
        </button>
      </div>
      {report && (
        <div role="status" className="space-y-1">
          {report.ok && (
            <p className="flex items-center gap-1.5 text-success">
              <Check size={13} /> {t('exdev.ok', { time: new Date(report.at).toLocaleTimeString() })}
            </p>
          )}
          {report.errors.map((text) => (
            <p key={text} className="flex items-start gap-1.5 text-error">
              <X size={13} className="mt-0.5 flex-shrink-0" /> {text}
            </p>
          ))}
          {report.warnings.map((text) => (
            <p key={text} className="flex items-start gap-1.5 text-text-muted">
              <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" /> {text}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
