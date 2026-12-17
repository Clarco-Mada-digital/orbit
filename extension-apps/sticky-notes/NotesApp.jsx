// ---------------------------------------------------------------------------
// Bibliothèque de notes — app de l'extension Notes (construite dans son ZIP).
//
// À gauche : recherche plein texte, épinglées, dossiers, corbeille. À droite :
// l'éditeur d'Orbit (components/editor/DocumentEditor), en ENREGISTREMENT
// AUTOMATIQUE — une note n'a pas de bouton « Enregistrer » à oublier.
//
// Les notes sont de vrais fichiers .md/.txt dans le profil d'Orbit
// (electron/notes-library.js) : ce composant ne garde que l'affichage.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  NotebookPen,
  Plus,
  FolderPlus,
  Folder,
  FolderOpen,
  Search,
  Pin,
  PinOff,
  Trash2,
  RotateCcw,
  X,
  Inbox,
  FileText,
  ExternalLink,
  MoreVertical,
  FolderInput,
  Loader2,
  Volume2,
  Square,
} from 'lucide-react';
import { call } from '../shared/bridge.js';
import { speakableText, speechChunks } from './speech.js';
import { notesCall, useNotesStore } from './notesStore';
import DocumentEditor from '../../src/components/editor/DocumentEditor';

const AUTOSAVE_MS = 700;

function relativeDate(ms) {
  const diff = Date.now() - ms;
  const min = Math.round(diff / 60000);
  if (min < 1) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

export default function NotesApp({ onClose }) {
  const [lib, setLib] = useState({ notes: [], folders: [], loaded: false });
  const [scope, setScope] = useState({ kind: 'all' }); // all | pinned | folder | trash
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState(null);
  const [current, setCurrent] = useState(null); // { id, text, kind }
  const [status, setStatus] = useState({});
  // Lecture à voix haute de la note : `speech.current` = la lecture en cours
  // ({ stopped }), pour l'arrêter entre deux morceaux.
  const [speaking, setSpeaking] = useState(false);
  const speech = useRef(null);
  const [trash, setTrash] = useState([]);
  const [menuFor, setMenuFor] = useState(null);
  const [error, setError] = useState('');
  const pending = useRef(null);
  const saveTimer = useRef(null);
  // Texte vivant de la note ouverte : sert quand l'éditeur doit être recréé
  // (renommage, déplacement) sans perdre ce qui vient d'être tapé.
  const liveText = useRef('');
  const openId = useRef(null);
  const sessionSeq = useRef(0);
  const [folderDraft, setFolderDraft] = useState(null);
  // Note qui vient d'être créée : le curseur se place après « # ».
  const [freshId, setFreshId] = useState(null);
  const request = useNotesStore((s) => s.request);

  const refresh = useCallback(async () => {
    const res = await notesCall('list');
    if (res.ok) setLib({ notes: res.notes, folders: res.folders, loaded: true });
    else {
      setLib((l) => ({ ...l, loaded: true }));
      setError(res.reason === 'extension-missing' ? 'L’extension Notes est désactivée.' : 'Bibliothèque illisible.');
    }
    return res;
  }, []);

  // Écrit la note en attente (frappe récente) — appelé avant de changer de
  // note, de fermer, ou sur Ctrl+S.
  const flush = useCallback(async () => {
    clearTimeout(saveTimer.current);
    const job = pending.current;
    if (!job) return true;
    pending.current = null;
    setStatus((s) => ({ ...s, saving: true }));
    const res = await notesCall('write', { id: job.id, text: job.text });
    setStatus({
      saving: false,
      dirty: Boolean(pending.current),
      error: res.ok ? '' : res.detail || 'Échec de l’enregistrement',
      savedLabel: res.ok ? 'Enregistré' : '',
    });
    if (res.ok) {
      setLib((l) => ({
        ...l,
        notes: l.notes.map((n) => (n.id === job.id ? { ...n, modified: res.modified, title: titleOf(job.text, n.name), excerpt: excerptOf(job.text) } : n)),
      }));
    }
    return res.ok;
  }, []);

  // Une note encore « Sans titre » prend le nom de son premier titre quand on
  // la quitte — jamais pendant la frappe (elle s'appellerait « Id », puis
  // « Idé »…), et jamais si l'utilisateur l'a nommée lui-même.
  const autoName = useCallback(async () => {
    const id = openId.current;
    if (!id) return null;
    // Rien d'écrit : la note disparaît au lieu d'encombrer la liste.
    if (!liveText.current.replace(/^\s*#*\s*$/gm, '').trim()) {
      const gone = await notesCall('discardIfEmpty', { id });
      if (gone.ok) openId.current = null;
      return gone.ok ? id : null;
    }
    const base = id.split('/').pop().replace(/\.(md|txt)$/, '');
    const heading = /^\s*#\s+(.+)$/m.exec(liveText.current)?.[1]?.trim();
    if (!heading || !/^Sans titre( \d+)?$/.test(base)) return null;
    const res = await notesCall('rename', { id, name: heading });
    return res.ok ? res.id : null;
  }, []);

  const select = useCallback(
    async (id) => {
      await flush();
      if (await autoName()) await refresh();
      const res = await notesCall('read', { id });
      if (!res.ok) {
        setError('Cette note n’existe plus.');
        refresh();
        return;
      }
      setError('');
      setStatus({});
      liveText.current = res.text;
      openId.current = res.id;
      // `session` identifie CETTE ouverture, pas le fichier : un nom peut être
      // repris par une autre note (« Sans titre » libéré par un renommage), et
      // l'éditeur doit alors repartir de zéro, pas garder l'ancien texte.
      sessionSeq.current += 1;
      setCurrent({ id: res.id, text: res.text, kind: res.id.endsWith('.txt') ? 'text' : 'markdown', session: sessionSeq.current });
    },
    [flush, refresh, autoName]
  );

  const create = useCallback(
    async (kind = 'markdown') => {
      await flush();
      // La note qu'on quitte prend son nom AVANT d'en créer une autre : sinon
      // la nouvelle s'appellerait « Sans titre 2 » à côté d'un nom libéré.
      if (await autoName()) openId.current = null;
      const folder = scope.kind === 'folder' ? scope.folder : '';
      const res = await notesCall('create', { folder, title: 'Sans titre', kind, text: kind === 'text' ? '' : '# ' });
      if (!res.ok) return setError('Impossible de créer la note.');
      await refresh();
      if (scope.kind === 'trash' || scope.kind === 'pinned') setScope({ kind: 'all' });
      setFreshId(res.id);
      return select(res.id);
    },
    [flush, refresh, scope, select, autoName]
  );

  // Premier chargement, et demandes venues de la palette.
  useEffect(() => {
    // Chargement asynchrone (IPC) : l'état n'est publié qu'à la réponse.
    Promise.resolve()
      .then(refresh)
      .then((res) => {
        if (!res.ok || useNotesStore.getState().request) return;
        if (res.notes[0]) select(res.notes[0].id);
      });
    return () => {
      // Fermeture de l'app : la dernière frappe ne doit pas se perdre.
      const job = pending.current;
      if (job) notesCall('write', { id: job.id, text: job.text });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Une demande n'est traitée qu'une fois, même si l'effet est rejoué.
  const handledRequest = useRef(null);
  useEffect(() => {
    if (!request || handledRequest.current === request) return;
    handledRequest.current = request;
    useNotesStore.getState().consumeRequest();
    Promise.resolve().then(() => (request.create ? create(request.create) : request.id ? select(request.id) : null));
  }, [request, create, select]);

  // Recherche plein texte (contenu), après une courte pause de frappe.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return undefined;
    const timer = setTimeout(async () => {
      const res = await notesCall('search', { query: q });
      if (res.ok) setHits(res.hits);
    }, 220);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (scope.kind !== 'trash') return;
    notesCall('trash').then((res) => res.ok && setTrash(res.items));
  }, [scope, lib]);

  const stopSpeaking = useCallback(() => {
    if (!speech.current) return;
    speech.current.stopped = true;
    speech.current = null;
    setSpeaking(false);
    call('tts', 'stop');
  }, []);

  // La note est lue par la voix d'Orbit, dans sa langue (`lang: 'auto'`).
  const speakNote = async () => {
    if (speech.current) return stopSpeaking();
    const chunks = speechChunks(speakableText(liveText.current));
    if (!chunks.length) return setError('Rien à lire dans cette note.');
    const run = { stopped: false };
    speech.current = run;
    setSpeaking(true);
    for (const text of chunks) {
      const res = await call('tts', 'speak', { text, lang: 'auto' });
      if (run.stopped) return;
      if (!res.ok) {
        setError(`Lecture impossible (${res.error || 'erreur'}).`);
        break;
      }
    }
    if (speech.current === run) {
      speech.current = null;
      setSpeaking(false);
    }
  };

  // Une autre note, ou l'app fermée : on se tait.
  useEffect(() => stopSpeaking, [current?.id, stopSpeaking]);

  const onChange = (text) => {
    if (!current) return;
    liveText.current = text;
    pending.current = { id: current.id, text };
    setStatus((s) => ({ ...s, dirty: true, error: '', savedLabel: '' }));
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, AUTOSAVE_MS);
  };

  const rename = async (id, name) => {
    await flush();
    const res = await notesCall('rename', { id, name });
    if (!res.ok) return;
    await refresh();
    if (current?.id === id) {
      openId.current = res.id;
      setCurrent((c) => ({ ...c, id: res.id, text: liveText.current }));
    }
  };

  const moveTo = async (id, folder) => {
    setMenuFor(null);
    await flush();
    const res = await notesCall('rename', { id, folder });
    if (!res.ok) return;
    await refresh();
    if (current?.id === id) {
      openId.current = res.id;
      setCurrent((c) => ({ ...c, id: res.id, text: liveText.current }));
    }
  };

  const remove = async (id) => {
    setMenuFor(null);
    if (current?.id === id) {
      pending.current = null;
      clearTimeout(saveTimer.current);
      openId.current = null;
      setCurrent(null);
    }
    await notesCall('remove', { id });
    refresh();
  };

  const togglePin = async (note) => {
    setMenuFor(null);
    await notesCall('pin', { id: note.id, pinned: !note.pinned });
    refresh();
  };

  const newFolder = async (name) => {
    setFolderDraft(null);
    if (!name?.trim()) return;
    const res = await notesCall('createFolder', { name, parent: scope.kind === 'folder' ? scope.folder : '' });
    if (res.ok) {
      await refresh();
      setScope({ kind: 'folder', folder: res.folder });
    }
  };

  const saveCopy = async () => {
    if (!current) return;
    await flush();
    const note = lib.notes.find((n) => n.id === current.id);
    await window.electronAPI?.documents?.saveAs?.({
      defaultName: `${note?.name || 'Note'}${current.kind === 'text' ? '.txt' : '.md'}`,
      text: pending.current?.text ?? current.text,
      kind: current.kind,
    });
  };

  const counts = useMemo(() => {
    const byFolder = {};
    for (const n of lib.notes) byFolder[n.folder] = (byFolder[n.folder] || 0) + 1;
    return byFolder;
  }, [lib.notes]);

  // Résultats de recherche seulement pour la recherche en cours : effacer le
  // champ revient à la liste, sans attendre une nouvelle réponse.
  const activeHits = query.trim().length >= 2 ? hits : null;
  const visible = useMemo(() => {
    if (activeHits) return activeHits;
    if (scope.kind === 'pinned') return lib.notes.filter((n) => n.pinned);
    if (scope.kind === 'folder') return lib.notes.filter((n) => n.folder === scope.folder || n.folder.startsWith(`${scope.folder}/`));
    // Épinglées d'abord, puis les plus récentes.
    return [...lib.notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.modified - a.modified);
  }, [activeHits, scope, lib.notes]);

  const currentNote = current && lib.notes.find((n) => n.id === current.id);

  return (
    <div className="flex h-full min-h-0 bg-bg-primary">
      {/* Colonne de navigation */}
      <aside className="flex w-72 flex-shrink-0 flex-col border-r border-border bg-bg-secondary">
        <div className="flex items-center gap-2 px-3 pb-2 pt-3">
          <NotebookPen size={18} className="text-accent-primary" />
          <h2 className="flex-1 text-sm font-semibold">Notes</h2>
          <button className="btn-icon h-7 w-7" title="Nouveau dossier" onClick={() => setFolderDraft('')}>
            <FolderPlus size={15} />
          </button>
          <button className="btn-icon h-7 w-7" title="Ouvrir le dossier des notes" onClick={() => notesCall('reveal', {})}>
            <ExternalLink size={14} />
          </button>
          <button className="btn-icon h-7 w-7" title="Fermer" onClick={async () => (await flush(), await autoName(), onClose())}>
            <X size={15} />
          </button>
        </div>
        <div className="flex gap-2 px-3 pb-2">
          <button className="btn btn-primary btn-sm flex-1" onClick={() => create('markdown')}>
            <Plus size={14} /> Nouvelle note
          </button>
          <button className="btn btn-secondary btn-sm" title="Nouvelle note en texte brut" onClick={() => create('text')}>
            <FileText size={14} />
          </button>
        </div>
        <label className="mx-3 mb-2 flex items-center gap-2 rounded-lg border border-border bg-bg-primary px-2.5 py-1.5">
          <Search size={14} className="flex-shrink-0 text-text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Chercher dans les notes"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-text-muted"
          />
          {query && (
            <button onClick={() => setQuery('')} className="text-text-muted hover:text-text-primary" aria-label="Effacer">
              <X size={13} />
            </button>
          )}
        </label>

        {!query && (
          <nav className="space-y-0.5 px-2 pb-2 text-sm">
            <ScopeButton icon={Inbox} label="Toutes les notes" count={lib.notes.length} active={scope.kind === 'all'} onClick={() => setScope({ kind: 'all' })} />
            <ScopeButton icon={Pin} label="Épinglées" count={lib.notes.filter((n) => n.pinned).length} active={scope.kind === 'pinned'} onClick={() => setScope({ kind: 'pinned' })} />
            {lib.folders.map((f) => (
              <ScopeButton
                key={f}
                icon={scope.kind === 'folder' && scope.folder === f ? FolderOpen : Folder}
                label={f.split('/').pop()}
                indent={f.split('/').length - 1}
                count={counts[f] || 0}
                active={scope.kind === 'folder' && scope.folder === f}
                onClick={() => setScope({ kind: 'folder', folder: f })}
                onRemove={!counts[f] ? async () => (await notesCall('removeFolder', { folder: f }), setScope({ kind: 'all' }), refresh()) : null}
              />
            ))}
            {folderDraft !== null && (
              <div className="flex items-center gap-2 rounded-md bg-bg-primary px-2 py-1.5">
                <FolderPlus size={14} className="flex-shrink-0 text-accent-primary" />
                <input
                  autoFocus
                  value={folderDraft}
                  onChange={(e) => setFolderDraft(e.target.value)}
                  onBlur={() => newFolder(folderDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') newFolder(folderDraft);
                    if (e.key === 'Escape') setFolderDraft(null);
                  }}
                  placeholder="Nom du dossier"
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                />
              </div>
            )}
            <ScopeButton icon={Trash2} label="Corbeille" active={scope.kind === 'trash'} onClick={() => setScope({ kind: 'trash' })} />
          </nav>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto border-t border-border">
          {!lib.loaded ? (
            <div className="flex items-center gap-2 p-4 text-sm text-text-muted">
              <Loader2 size={14} className="animate-spin" /> Chargement…
            </div>
          ) : scope.kind === 'trash' && !query ? (
            <TrashList items={trash} onChange={refresh} />
          ) : visible.length === 0 ? (
            <p className="p-4 text-sm text-text-muted">{query ? 'Aucune note ne correspond.' : 'Aucune note ici pour l’instant.'}</p>
          ) : (
            <ul>
              {visible.map((n) => (
                <li key={n.id} className="relative">
                  <button
                    onClick={() => select(n.id)}
                    className={`block w-full border-b border-border/60 px-3 py-2.5 text-left transition-colors ${
                      current?.id === n.id ? 'bg-accent-primary/10' : 'hover:bg-bg-hover'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      {n.pinned && <Pin size={11} className="flex-shrink-0 text-accent-primary" />}
                      <span className="truncate text-sm font-medium">{n.title || 'Sans titre'}</span>
                    </div>
                    <div className="mt-0.5 line-clamp-2 text-xs text-text-muted">{n.snippet || n.excerpt || 'Note vide'}</div>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-text-muted/80">
                      <span>{relativeDate(n.modified)}</span>
                      {n.folder && (
                        <>
                          <span>·</span>
                          <span className="truncate">{n.folder}</span>
                        </>
                      )}
                    </div>
                  </button>
                  <button
                    className="absolute right-1.5 top-2 rounded p-1 text-text-muted opacity-60 hover:bg-bg-hover hover:opacity-100"
                    onClick={() => setMenuFor(menuFor === n.id ? null : n.id)}
                    aria-label="Actions"
                  >
                    <MoreVertical size={14} />
                  </button>
                  {menuFor === n.id && (
                    <NoteMenu
                      note={n}
                      folders={lib.folders}
                      onPin={() => togglePin(n)}
                      onMove={(folder) => moveTo(n.id, folder)}
                      onDelete={() => remove(n.id)}
                      onClose={() => setMenuFor(null)}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* Note ouverte */}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        {error && <div className="border-b border-warning/30 bg-warning/10 px-4 py-1.5 text-xs text-warning">{error}</div>}
        {current ? (
          <>
            <div className="flex flex-shrink-0 items-center gap-2 border-b border-border bg-bg-elevated px-4 py-2">
              <TitleInput
                key={`${current.session}:${currentNote?.name || ''}`}
                value={currentNote?.name || ''}
                onCommit={(name) => name && name !== currentNote?.name && rename(current.id, name)}
              />
              {currentNote?.folder && <span className="flex-shrink-0 text-xs text-text-muted">{currentNote.folder}</span>}
              {currentNote && (
                <button className="btn-icon h-7 w-7" title={currentNote.pinned ? 'Désépingler' : 'Épingler'} onClick={() => togglePin(currentNote)}>
                  {currentNote.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                </button>
              )}
              <button
                className={`btn-icon h-7 w-7 ${speaking ? 'text-accent-primary' : ''}`}
                title={speaking ? 'Arrêter la lecture' : 'Écouter la note (dans sa langue)'}
                aria-label={speaking ? 'Arrêter la lecture' : 'Écouter la note'}
                aria-pressed={speaking}
                onClick={speakNote}
              >
                {speaking ? <Square size={13} /> : <Volume2 size={14} />}
              </button>
              <button className="btn-icon h-7 w-7" title="Mettre à la corbeille" onClick={() => remove(current.id)}>
                <Trash2 size={14} />
              </button>
            </div>
            <DocumentEditor
              key={current.session}
              text={current.text}
              kind={current.kind}
              // Nom stable : il ne sert qu'à choisir le langage, et le changer
              // (renommage) recréerait l'éditeur — l'historique d'annulation
              // serait perdu.
              fileName={current.kind === 'text' ? 'note.txt' : 'note.md'}
              title={currentNote?.name}
              doc={{}}
              onChange={onChange}
              onSave={flush}
              onSaveAs={saveCopy}
              status={status}
              saveLabel="Enregistrer"
              cursorAtEnd={freshId === current.id}
            />
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-primary/15">
              <NotebookPen size={26} className="text-accent-primary" />
            </div>
            <h3 className="text-lg font-semibold">Vos notes, toujours sous la main</h3>
            <p className="max-w-md text-sm text-text-muted">
              Chaque note est un vrai fichier Markdown, enregistré automatiquement pendant que vous écrivez. Tapez « / » pour insérer un titre, une liste de tâches ou un tableau ; retrouvez tout avec la recherche, ou depuis Alt+K.
            </p>
            <button className="btn btn-primary" onClick={() => create('markdown')}>
              <Plus size={15} /> Nouvelle note
            </button>
          </div>
        )}
      </main>
    </div>
  );
}

// --- Petits composants ------------------------------------------------------

const titleOf = (text, fallback) => /^\s*#\s+(.+)$/m.exec(text)?.[1]?.trim() || fallback;
const excerptOf = (text) =>
  text
    .replace(/^\s*#{1,6}\s+.*$/m, '')
    .replace(/[#>*_`~[\]()!-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);

function ScopeButton({ icon: Icon, label, count, active, onClick, indent = 0, onRemove }) {
  return (
    <div className="group relative">
      <button
        onClick={onClick}
        className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${
          active ? 'bg-accent-primary/15 text-accent-primary' : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'
        }`}
        style={{ paddingLeft: `${8 + indent * 14}px` }}
      >
        <Icon size={14} className="flex-shrink-0" />
        <span className="flex-1 truncate">{label}</span>
        {count !== undefined && <span className="text-xs tabular-nums text-text-muted">{count}</span>}
      </button>
      {onRemove && (
        <button
          onClick={onRemove}
          title="Supprimer ce dossier vide"
          className="absolute right-1 top-1/2 hidden -translate-y-1/2 rounded p-1 text-text-muted hover:text-error group-hover:block"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
}

function TitleInput({ value, onCommit }) {
  const [draft, setDraft] = useState(value);
  return (
    <input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onCommit(draft.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setDraft(value);
          e.currentTarget.blur();
        }
      }}
      className="min-w-0 flex-1 rounded-md bg-transparent px-1.5 py-0.5 text-sm font-semibold outline-none hover:bg-bg-hover focus:bg-bg-primary"
      title="Nom du fichier de la note"
      aria-label="Nom de la note"
    />
  );
}

function NoteMenu({ note, folders, onPin, onMove, onDelete, onClose }) {
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div className="absolute right-2 top-8 z-50 w-56 overflow-hidden rounded-xl border border-border bg-bg-elevated py-1 text-sm shadow-2xl">
        <MenuRow icon={note.pinned ? PinOff : Pin} label={note.pinned ? 'Désépingler' : 'Épingler'} onClick={onPin} />
        <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-text-muted">Déplacer vers</div>
        <MenuRow icon={Inbox} label="Racine" onClick={() => onMove('')} disabled={!note.folder} />
        {folders.map((f) => (
          <MenuRow key={f} icon={FolderInput} label={f} onClick={() => onMove(f)} disabled={note.folder === f} />
        ))}
        <div className="my-1 border-t border-border" />
        <MenuRow icon={Trash2} label="Mettre à la corbeille" onClick={onDelete} danger />
      </div>
    </>
  );
}

function MenuRow({ icon: Icon, label, onClick, disabled, danger }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex w-full items-center gap-2 px-3 py-1.5 text-left disabled:opacity-40 ${
        danger ? 'text-error hover:bg-error/10' : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'
      }`}
    >
      <Icon size={14} className="flex-shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
}

function TrashList({ items, onChange }) {
  if (!items.length) return <p className="p-4 text-sm text-text-muted">La corbeille est vide.</p>;
  return (
    <div>
      <div className="flex items-center justify-between px-3 py-2 text-xs text-text-muted">
        <span>{items.length} note{items.length > 1 ? 's' : ''}</span>
        <button
          className="text-error hover:underline"
          onClick={async () => {
            if (!window.confirm('Supprimer définitivement toutes les notes de la corbeille ?')) return;
            await notesCall('emptyTrash');
            onChange();
          }}
        >
          Vider la corbeille
        </button>
      </div>
      <ul>
        {items.map((item) => (
          <li key={item.trashId} className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm">{item.title}</div>
              <div className="truncate text-[11px] text-text-muted">
                {item.original} · supprimée {relativeDate(item.deleted)}
              </div>
            </div>
            <button
              className="btn-icon h-7 w-7"
              title="Restaurer"
              onClick={async () => (await notesCall('restore', { trashId: item.trashId }), onChange())}
            >
              <RotateCcw size={14} />
            </button>
            <button
              className="btn-icon h-7 w-7 hover:text-error"
              title="Supprimer définitivement"
              onClick={async () => (await notesCall('purge', { trashId: item.trashId }), onChange())}
            >
              <X size={14} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
