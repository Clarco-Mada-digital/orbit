// ---------------------------------------------------------------------------
// Éditeur de documents d'Orbit : markdown, texte et code.
//
// Utilisé par la visionneuse (bouton « Modifier », nouveaux documents de la
// palette Alt+K) et par la bibliothèque de notes. Il ne sait RIEN de l'endroit
// où le texte est rangé : l'appelant lui donne le texte et deux fonctions,
// `onSave` et `onSaveAs`, et lui dit où en est l'enregistrement.
//
// Tout ce qui pèse (CodeMirror, langages, export) est chargé à l'ouverture de
// l'éditeur, jamais avant — et rien ne tourne quand il est fermé.
// ---------------------------------------------------------------------------
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  Italic,
  Strikethrough,
  Code,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  ListChecks,
  Quote,
  Link2,
  Table,
  SquareCode,
  Minus,
  PenLine,
  Columns2,
  Eye,
  ListTree,
  Search,
  MoreHorizontal,
  Save,
  Check,
  Loader2,
  Maximize2,
  Minimize2,
  WrapText,
  FileDown,
  Printer,
  FileText,
  FileCode2,
  Copy,
  AlertTriangle,
  CalendarDays,
  Sigma,
} from 'lucide-react';
import { outline as outlineOf, writingStats } from '../../lib/mdEdit.js';

const MarkdownView = lazy(() => import('../docviewer/MarkdownView'));

const PREFS_KEY = 'orbit.editor.prefs';
const DEFAULT_PREFS = { view: 'split', outline: false, fontSize: 15, wrap: true, narrow: true };
function readPrefs() {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch {
    return DEFAULT_PREFS;
  }
}

function ToolButton({ icon: Icon, label, onClick, active, disabled }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()} // garde le focus (et la sélection) dans le texte
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md transition-colors disabled:opacity-40 ${
        active ? 'bg-accent-primary/15 text-accent-primary' : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'
      }`}
    >
      <Icon size={15} />
    </button>
  );
}

const Sep = () => <span className="mx-1 h-4 w-px flex-shrink-0 bg-border" aria-hidden="true" />;

function SaveState({ status }) {
  if (status.error) {
    return (
      <span className="flex items-center gap-1 text-error" title={status.error}>
        <AlertTriangle size={12} /> Non enregistré
      </span>
    );
  }
  if (status.saving) {
    return (
      <span className="flex items-center gap-1">
        <Loader2 size={12} className="animate-spin" /> Enregistrement…
      </span>
    );
  }
  if (status.dirty) return <span className="text-warning">Modifications non enregistrées</span>;
  if (status.savedLabel) {
    return (
      <span className="flex items-center gap-1 text-success">
        <Check size={12} /> {status.savedLabel}
      </span>
    );
  }
  return null;
}

export default function DocumentEditor({
  text,
  kind = 'markdown',
  fileName = '',
  title = '',
  doc = null,
  onChange,
  onSave,
  onSaveAs,
  status = {},
  saveLabel = 'Enregistrer',
  leading = null,
  autoFocus = true,
  cursorAtEnd = false,
}) {
  const mode = kind === 'markdown' ? 'markdown' : kind === 'code' || kind === 'json' || kind === 'csv' ? 'code' : 'text';
  const isMd = mode === 'markdown';
  const [prefs, setPrefs] = useState(readPrefs);
  const [zen, setZen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState('');
  const [value, setValue] = useState(text);
  const [cursor, setCursor] = useState({ line: 1, col: 1, selected: 0 });
  const [ready, setReady] = useState(false);
  const host = useRef(null);
  const editor = useRef(null);
  const cmApi = useRef(null);
  const previewRef = useRef(null);
  // Les rappels changent à chaque rendu du parent : l'éditeur, créé une fois,
  // passe par ces références pour toujours appeler la version courante.
  const latest = useRef({ onChange, onSave, onSaveAs });
  useEffect(() => {
    latest.current = { onChange, onSave, onSaveAs };
  });

  const view = isMd ? prefs.view : 'edit';
  const updatePrefs = (patch) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        /* préférences non gardées : sans gravité */
      }
      return next;
    });

  // Création de l'éditeur (une fois par document).
  useEffect(() => {
    let disposed = false;
    import('./codemirror.js').then(async (cm) => {
      if (disposed || !host.current) return;
      cmApi.current = cm;
      const instance = await cm.createEditor(host.current, {
        text,
        mode,
        fileName,
        wrap: prefs.wrap,
        cursorAtEnd,
        placeholder: isMd ? 'Écrivez… (tapez « / » en début de ligne pour insérer un titre, une liste, un tableau…)' : 'Écrivez…',
        onSave: () => latest.current.onSave?.(),
        onSaveAs: () => latest.current.onSaveAs?.(),
        onChange: (next, update) => {
          if (next !== null) {
            setValue(next);
            latest.current.onChange?.(next);
          }
          const sel = update.state.selection.main;
          const line = update.state.doc.lineAt(sel.head);
          setCursor({ line: line.number, col: sel.head - line.from + 1, selected: Math.abs(sel.to - sel.from) });
        },
      });
      if (disposed) {
        instance.destroy();
        return;
      }
      editor.current = instance;
      setReady(true);
      if (autoFocus) instance.view.focus();
    });
    return () => {
      disposed = true;
      editor.current?.destroy();
      editor.current = null;
    };
    // Recréer l'éditeur à chaque frappe perdrait l'historique : seul un
    // changement de nature ou de fichier le justifie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, fileName]);

  // Texte remplacé de l'extérieur (rechargé depuis le disque, autre note).
  useEffect(() => {
    if (editor.current && text !== editor.current.view.state.doc.toString()) {
      editor.current.setText(text);
      setValue(text);
    }
  }, [text]);

  useEffect(() => {
    editor.current?.setWrap(prefs.wrap);
  }, [prefs.wrap]);

  // Défilement lié en vue côte à côte : l'aperçu suit la proportion lue dans
  // l'éditeur. Approximatif sur un document très illustré, mais toujours dans
  // la bonne section — c'est ce qu'on attend en écrivant.
  useEffect(() => {
    if (!ready || view !== 'split') return undefined;
    const scroller = editor.current?.view.scrollDOM;
    const preview = previewRef.current;
    if (!scroller || !preview) return undefined;
    const onScroll = () => {
      const ratio = scroller.scrollTop / Math.max(1, scroller.scrollHeight - scroller.clientHeight);
      preview.scrollTop = ratio * (preview.scrollHeight - preview.clientHeight);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [ready, view]);

  // Échap sort du mode zen.
  useEffect(() => {
    if (!zen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setZen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zen]);

  const run = useCallback((name, arg) => {
    const cm = cmApi.current;
    const v = editor.current?.view;
    if (!cm || !v) return;
    const fn = arg === undefined ? cm.commands[name] : cm.commands[name](arg);
    fn(v);
  }, []);

  const headings = useMemo(() => (isMd ? outlineOf(value) : []), [isMd, value]);
  const stats = useMemo(() => writingStats(value), [value]);

  const exportAs = async (format) => {
    setMenu(false);
    setBusy(format);
    try {
      const ex = await import('./exportDoc.js');
      const base = (fileName || title || 'Document').replace(/\.[^.]+$/, '');
      if (format === 'md') ex.download(`${base}.md`, value, 'text/markdown');
      else if (format === 'txt') ex.download(`${base}.txt`, isMd ? ex.toPlainText(value) : value);
      else {
        const html = await ex.toHtml({ text: value, kind: isMd ? 'markdown' : 'text', title: base, doc });
        if (format === 'html') ex.download(`${base}.html`, html, 'text/html');
        else if (format === 'copy-html') await navigator.clipboard.writeText(html);
        else if (format === 'pdf') await window.electronAPI?.documents?.exportPdf?.({ html, defaultName: `${base}.pdf` });
        else if (format === 'print') await window.electronAPI?.documents?.print?.({ html });
      }
    } finally {
      setBusy('');
    }
  };

  const fontStep = (d) => updatePrefs({ fontSize: Math.min(24, Math.max(11, prefs.fontSize + d)) });

  return (
    <div
      className={`orbit-editor flex min-h-0 flex-1 flex-col bg-bg-secondary ${zen ? 'fixed inset-0 z-[60]' : 'relative'}`}
      data-narrow={prefs.narrow && mode !== 'code' ? 'true' : 'false'}
      data-zen={zen ? 'true' : 'false'}
      style={{ '--editor-font-size': `${zen ? prefs.fontSize + 2 : prefs.fontSize}px` }}
    >
      {/* Barre d'outils */}
      <div className={`flex flex-shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border bg-bg-elevated px-2 py-1.5 ${zen ? 'opacity-0 transition-opacity hover:opacity-100 focus-within:opacity-100' : ''}`}>
        {leading}
        {isMd && (
          <>
            <ToolButton icon={Bold} label="Gras (Ctrl+B)" onClick={() => run('bold')} />
            <ToolButton icon={Italic} label="Italique (Ctrl+I)" onClick={() => run('italic')} />
            <ToolButton icon={Strikethrough} label="Barré (Ctrl+Maj+X)" onClick={() => run('strike')} />
            <ToolButton icon={Code} label="Code (Ctrl+E)" onClick={() => run('code')} />
            <Sep />
            <ToolButton icon={Heading1} label="Titre 1 (Ctrl+1)" onClick={() => run('heading', 1)} />
            <ToolButton icon={Heading2} label="Titre 2 (Ctrl+2)" onClick={() => run('heading', 2)} />
            <ToolButton icon={Heading3} label="Titre 3 (Ctrl+3)" onClick={() => run('heading', 3)} />
            <Sep />
            <ToolButton icon={List} label="Liste à puces (Ctrl+Maj+8)" onClick={() => run('bullet')} />
            <ToolButton icon={ListOrdered} label="Liste numérotée (Ctrl+Maj+7)" onClick={() => run('number')} />
            <ToolButton icon={ListChecks} label="Tâches (Ctrl+Maj+9 ; Ctrl+Entrée coche)" onClick={() => run('task')} />
            <ToolButton icon={Quote} label="Citation" onClick={() => run('quote')} />
            <Sep />
            <ToolButton icon={Link2} label="Lien (Ctrl+K)" onClick={() => run('link')} />
            <ToolButton icon={Table} label="Tableau" onClick={() => run('table')} />
            <ToolButton icon={SquareCode} label="Bloc de code" onClick={() => run('codeBlock')} />
            <ToolButton icon={Sigma} label="Formule" onClick={() => run('math')} />
            <ToolButton icon={Minus} label="Séparateur" onClick={() => run('hr')} />
            <ToolButton icon={CalendarDays} label="Date du jour" onClick={() => run('date')} />
          </>
        )}
        <div className="min-w-2 flex-1" />

        {isMd && (
          <div className="mr-1 flex flex-shrink-0 items-center rounded-lg border border-border p-0.5" role="group" aria-label="Affichage">
            {[
              ['edit', PenLine, 'Écrire'],
              ['split', Columns2, 'Côte à côte'],
              ['preview', Eye, 'Aperçu'],
            ].map(([id, Icon, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => updatePrefs({ view: id })}
                title={label}
                className={`flex h-6 items-center gap-1 rounded-md px-2 text-xs transition-colors ${
                  view === id ? 'bg-accent-primary/15 text-accent-primary' : 'text-text-muted hover:text-text-primary'
                }`}
              >
                <Icon size={13} />
                <span className="hidden xl:inline">{label}</span>
              </button>
            ))}
          </div>
        )}
        {isMd && <ToolButton icon={ListTree} label="Plan du document" active={prefs.outline} onClick={() => updatePrefs({ outline: !prefs.outline })} />}
        <ToolButton icon={Search} label="Rechercher et remplacer (Ctrl+F)" onClick={() => run('search')} disabled={view === 'preview'} />
        <ToolButton icon={zen ? Minimize2 : Maximize2} label={zen ? 'Quitter le mode zen (Échap)' : 'Mode zen : rien que le texte'} onClick={() => setZen((z) => !z)} />

        <div className="relative flex-shrink-0">
          <ToolButton icon={MoreHorizontal} label="Plus : affichage, export, impression" active={menu} onClick={() => setMenu((m) => !m)} />
          {menu && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMenu(false)} />
              <div className="absolute right-0 top-full z-50 mt-1 w-64 overflow-hidden rounded-xl border border-border bg-bg-elevated py-1 text-sm shadow-2xl">
                <div className="flex items-center justify-between px-3 py-1.5 text-text-secondary">
                  <span>Taille du texte</span>
                  <span className="flex items-center gap-1">
                    <button className="btn-icon h-6 w-6" onClick={() => fontStep(-1)} aria-label="Plus petit">−</button>
                    <span className="w-8 text-center tabular-nums text-xs">{prefs.fontSize}</span>
                    <button className="btn-icon h-6 w-6" onClick={() => fontStep(1)} aria-label="Plus grand">+</button>
                  </span>
                </div>
                <MenuItem icon={WrapText} label="Retour à la ligne" checked={prefs.wrap} onClick={() => updatePrefs({ wrap: !prefs.wrap })} />
                {mode !== 'code' && (
                  <MenuItem icon={Columns2} label="Colonne de lecture centrée" checked={prefs.narrow} onClick={() => updatePrefs({ narrow: !prefs.narrow })} />
                )}
                <div className="my-1 border-t border-border" />
                <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-text-muted">Exporter</div>
                {isMd && <MenuItem icon={FileText} label="Markdown (.md)" onClick={() => exportAs('md')} />}
                <MenuItem icon={FileText} label={isMd ? 'Texte brut (.txt)' : 'Texte (.txt)'} onClick={() => exportAs('txt')} />
                <MenuItem icon={FileCode2} label="Page web (.html)" onClick={() => exportAs('html')} />
                <MenuItem icon={FileDown} label="PDF…" onClick={() => exportAs('pdf')} />
                <MenuItem icon={Copy} label="Copier en HTML" onClick={() => exportAs('copy-html')} />
                <div className="my-1 border-t border-border" />
                <MenuItem icon={Printer} label="Imprimer…" onClick={() => exportAs('print')} />
                {onSaveAs && <MenuItem icon={Save} label="Enregistrer sous… (Ctrl+Maj+S)" onClick={() => (setMenu(false), onSaveAs())} />}
              </div>
            </>
          )}
        </div>

        {onSave && (
          <button
            type="button"
            onClick={() => onSave()}
            disabled={status.saving}
            className={`btn btn-sm ml-1 flex-shrink-0 ${status.dirty || status.error ? 'btn-primary' : 'btn-secondary'}`}
            title="Ctrl+S"
          >
            {status.saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
            {saveLabel}
          </button>
        )}
      </div>

      {/* Corps : plan, éditeur, aperçu */}
      <div className="flex min-h-0 flex-1">
        {isMd && prefs.outline && !zen && (
          <nav className="w-56 flex-shrink-0 overflow-y-auto border-r border-border px-2 py-3 text-xs" aria-label="Plan du document">
            <div className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wide text-text-muted">Plan</div>
            {headings.length === 0 ? (
              <p className="px-2 text-text-muted">Les titres (#, ##…) apparaîtront ici.</p>
            ) : (
              headings.map((h, i) => (
                <button
                  key={`${h.pos}-${i}`}
                  onClick={() => editor.current?.jumpTo(h.pos)}
                  className="block w-full truncate rounded px-2 py-1 text-left text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                  style={{ paddingLeft: `${(h.level - 1) * 12 + 8}px` }}
                  title={h.title}
                >
                  {h.title}
                </button>
              ))
            )}
          </nav>
        )}

        <div className={`relative min-h-0 min-w-0 ${view === 'preview' ? 'hidden' : 'flex-1'} ${view === 'split' ? 'border-r border-border' : ''}`}>
          <div ref={host} className="absolute inset-0" />
          {!ready && (
            <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-text-muted">
              <Loader2 size={15} className="animate-spin" /> Ouverture de l’éditeur…
            </div>
          )}
        </div>

        {isMd && view !== 'edit' && (
          <div ref={previewRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-8 py-6" data-doc-scroll>
            <div className={prefs.narrow ? 'mx-auto max-w-3xl' : ''}>
              <Suspense fallback={null}>
                <MarkdownView text={value} doc={doc || {}} showToc={false} />
              </Suspense>
            </div>
          </div>
        )}
      </div>

      {/* Barre d'état */}
      <div className={`flex flex-shrink-0 items-center gap-3 border-t border-border bg-bg-elevated px-3 py-1 text-[11px] tabular-nums text-text-muted ${zen ? 'opacity-0 transition-opacity hover:opacity-100' : ''}`}>
        <span>{stats.words.toLocaleString('fr-FR')} mot{stats.words > 1 ? 's' : ''}</span>
        <span>{stats.chars.toLocaleString('fr-FR')} caractères</span>
        {isMd && stats.readingMinutes > 0 && <span>≈ {stats.readingMinutes} min de lecture</span>}
        {cursor.selected > 0 && <span className="text-accent-primary">{cursor.selected} sélectionné{cursor.selected > 1 ? 's' : ''}</span>}
        <span>
          Ligne {cursor.line}, col. {cursor.col}
        </span>
        {busy && (
          <span className="flex items-center gap-1">
            <Loader2 size={11} className="animate-spin" /> Export…
          </span>
        )}
        <span className="flex-1" />
        <SaveState status={status} />
      </div>
    </div>
  );
}

function MenuItem({ icon: Icon, label, onClick, checked }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-text-secondary hover:bg-bg-hover hover:text-text-primary">
      <Icon size={14} className="flex-shrink-0 text-text-muted" />
      <span className="flex-1">{label}</span>
      {checked !== undefined && <span className={checked ? 'text-accent-primary' : 'text-transparent'}>✓</span>}
    </button>
  );
}
