import { Suspense, lazy, useEffect } from 'react';
import { useNotesStore } from '../../lib/notesStore';
import { useStore } from '../../stores/useStore';

// L'app elle-même (et l'éditeur qu'elle embarque) n'est téléchargée qu'à la
// première ouverture : sans l'extension Notes, rien de tout cela n'existe.
const NotesApp = lazy(() => import('./NotesApp'));

// Espace de travail Notes : il occupe la zone de contenu, comme le Téléphone
// et les outils développeur.
export default function NotesOverlay() {
  const open = useNotesStore((s) => s.open);
  const available = useStore((s) => Array.isArray(s.nativeApps) && s.nativeApps.includes('notes'));
  const close = () => useNotesStore.getState().setOpen(false);

  // Extension retirée ou désactivée pendant que l'app était ouverte.
  useEffect(() => {
    if (!available) useNotesStore.getState().setOpen(false);
  }, [available]);

  if (!open || !available) return null;
  return (
    <div className="absolute inset-0 z-40 flex min-h-0 flex-col bg-bg-primary" role="main" aria-label="Notes">
      <Suspense
        fallback={
          <div className="flex h-full items-center justify-center gap-2 text-sm text-text-muted">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-accent-primary" />
            Ouverture des notes…
          </div>
        }
      >
        <NotesApp onClose={close} />
      </Suspense>
    </div>
  );
}
