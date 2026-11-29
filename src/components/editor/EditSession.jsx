// ---------------------------------------------------------------------------
// Session d'édition d'un document de la visionneuse.
//
// Trois origines, une seule règle d'enregistrement :
//   • fichier local ouvert par l'utilisateur → Ctrl+S réécrit CE fichier
//     (IPC documents:write, qui n'accepte que les fichiers ouverts par lui) ;
//   • document distant (NAS, GitHub…) → on n'écrit jamais sur le serveur :
//     « Enregistrer » propose d'en garder une copie sur la machine ;
//   • nouveau document (palette Alt+K) → la première sauvegarde demande où.
// Après un « Enregistrer sous », la page devient ce fichier : Ctrl+S suivant
// l'écrit sans redemander.
//
// Filet de sécurité : tant que le texte diffère du dernier enregistrement, il
// est recopié en brouillon (lib/drafts.js) — rien n'est perdu sur un
// plantage ou une fermeture distraite.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../../stores/useStore';
import { isViewerKind, kindForPath } from '../../lib/fileTypes';
import { draftIdForFile, getDraft, removeDraft, saveDraft } from '../../lib/drafts';
import { suggestedName } from '../../lib/mdEdit';
import DocumentEditor from './DocumentEditor';

const DRAFT_DELAY_MS = 800;

const timeLabel = (at) =>
  `Enregistré à ${new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;

export default function EditSession({ app, initialText = '', onSaved }) {
  const draftId = app.draft || (app.filePath ? draftIdForFile(app.filePath) : `url:${app.url}`);
  // Un brouillon plus récent que le fichier (plantage pendant l'édition) est
  // repris tel quel : c'est le texte que l'utilisateur avait sous les yeux.
  const [recovered, setRecovered] = useState(() => {
    const d = getDraft(draftId);
    return d && d.text !== initialText ? d.text : null;
  });
  const [text, setText] = useState(recovered ?? initialText);
  const saved = useRef(app.draft ? null : initialText);
  const current = useRef(recovered ?? initialText);
  const [status, setStatus] = useState({ dirty: recovered !== null || Boolean(app.draft && initialText), saving: false, error: '', savedLabel: '' });
  const timer = useRef(null);

  const kind = app.kind === 'text' || app.kind === 'code' || app.kind === 'csv' ? app.kind : 'markdown';
  const name = app.filePath ? app.name : app.name || suggestedName(text, kind);

  const persistDraft = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (current.current === saved.current) removeDraft(draftId);
      else saveDraft({ id: draftId, name: app.name, kind, text: current.current, filePath: app.filePath || null });
    }, DRAFT_DELAY_MS);
  }, [draftId, app.name, app.filePath, kind]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const onChange = useCallback(
    (next) => {
      current.current = next;
      setText(next);
      const dirty = next !== saved.current;
      setStatus((s) => (s.dirty === dirty && !s.error ? s : { ...s, dirty, error: '' }));
      persistDraft();
    },
    [persistDraft]
  );

  const finish = (savedText, label) => {
    saved.current = savedText;
    clearTimeout(timer.current);
    removeDraft(draftId);
    setStatus({ dirty: current.current !== savedText, saving: false, error: '', savedLabel: label });
    onSaved?.(savedText);
  };

  const saveAs = useCallback(async () => {
    const value = current.current;
    setStatus((s) => ({ ...s, saving: true, error: '' }));
    const res = await window.electronAPI?.documents?.saveAs?.({
      defaultName: app.filePath ? app.name : suggestedName(value, kind === 'text' ? 'text' : 'markdown'),
      text: value,
      kind: kind === 'text' ? 'text' : 'markdown',
    });
    if (!res?.ok) {
      setStatus((s) => ({ ...s, saving: false, error: res?.canceled ? '' : res?.detail || 'Échec de l’enregistrement' }));
      return;
    }
    // La page devient le fichier choisi : nom, chemin, nature (un .txt choisi
    // pour une note markdown s'affiche ensuite en texte).
    const oldDraft = draftId;
    useStore.getState().updateApp(app.id, {
      filePath: res.path,
      name: res.name,
      url: res.url,
      homeUrl: res.url,
      kind: isViewerKind(kindForPath(res.path)) ? kindForPath(res.path) : 'text',
      draft: undefined,
    });
    removeDraft(oldDraft);
    finish(value, timeLabel(Date.now()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.id, app.name, app.kind, app.filePath, draftId, kind]);

  const save = useCallback(async () => {
    if (!app.filePath) return saveAs();
    const value = current.current;
    setStatus((s) => ({ ...s, saving: true, error: '' }));
    const res = await window.electronAPI?.documents?.write?.({ path: app.filePath, text: value });
    if (res?.ok) finish(value, timeLabel(Date.now()));
    else if (res?.reason === 'not-allowed') {
      // Autorisation perdue (Orbit redémarré depuis l'ouverture) : on repasse
      // par la boîte du système plutôt que d'échouer.
      setStatus((s) => ({ ...s, saving: false }));
      return saveAs();
    } else setStatus((s) => ({ ...s, saving: false, error: res?.detail || 'Échec de l’enregistrement' }));
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.filePath, saveAs]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {recovered !== null && (
        <div className="flex flex-shrink-0 items-center gap-2 border-b border-warning/30 bg-warning/10 px-3 py-1.5 text-xs text-warning">
          <span className="flex-1">Modifications non enregistrées récupérées de votre dernière session.</span>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              removeDraft(draftId);
              onChange(initialText);
              setText(initialText);
              setRecovered(null);
            }}
          >
            Revenir au fichier
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => setRecovered(null)}>
            Garder
          </button>
        </div>
      )}
      <DocumentEditor
        text={text}
        kind={kind}
        fileName={app.filePath ? app.name : name}
        title={name}
        doc={app}
        onChange={onChange}
        onSave={save}
        onSaveAs={saveAs}
        status={status}
        saveLabel={app.filePath ? 'Enregistrer' : app.url ? 'Enregistrer une copie' : 'Enregistrer…'}
      />
    </div>
  );
}
