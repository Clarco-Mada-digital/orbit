import { Suspense, lazy, useEffect } from 'react';
import { useOndaStore } from '../../lib/ondaStore';
import { useStore } from '../../stores/useStore';

// L'app n'est téléchargée qu'à la première ouverture.
const OndaApp = lazy(() => import('./OndaApp'));

// Espace de travail Onda : il occupe la zone de contenu, comme Notes.
export default function OndaOverlay() {
  const open = useOndaStore((s) => s.open);
  const available = useStore((s) => Array.isArray(s.nativeApps) && s.nativeApps.includes('onda'));
  const close = () => useOndaStore.getState().setOpen(false);

  useEffect(() => {
    if (!available) useOndaStore.getState().setOpen(false);
  }, [available]);

  if (!open || !available) return null;
  return (
    <div className="absolute inset-0 z-40 flex min-h-0 flex-col bg-bg-primary" role="main" aria-label="Onda">
      <Suspense
        fallback={
          <div className="flex h-full items-center justify-center gap-2 text-sm text-text-muted">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-accent-primary" />
            Ouverture d’Onda…
          </div>
        }
      >
        <OndaApp onClose={close} />
      </Suspense>
    </div>
  );
}
