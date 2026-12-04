import { useEffect } from 'react';
import { Radio, Play, Pause, X, SkipForward, Music2 } from 'lucide-react';
import { useOndaStore, refreshOnda } from '../../lib/ondaStore';
import { playOccurrence, togglePause, stop, next, answerChain, playEpisode } from '../../lib/ondaPlayer';
import { openNativeApp } from '../../lib/nativeApps';

// Onda en arrière-plan : reçoit les événements du processus principal
// (« c'est l'heure », clic sur une notification, données modifiées), affiche
// la carte « C'est l'heure » et un mini-lecteur quand l'app est fermée.
// Monté seulement si l'extension Onda est active.
export default function OndaHost() {
  const due = useOndaStore((s) => s.due);
  const open = useOndaStore((s) => s.open);
  const player = useOndaStore((s) => s.player);
  const data = useOndaStore((s) => s.data);

  useEffect(() => {
    refreshOnda();
    const off = window.electronAPI?.onda?.onEvent?.(async (ev) => {
      const st = useOndaStore.getState();
      if (ev.type === 'changed') {
        refreshOnda();
        return;
      }
      if (ev.type === 'due') {
        const fresh = await refreshOnda();
        const occ = (fresh?.upcoming || []).find((o) => o.key === ev.key) || { key: ev.key, showId: ev.showId, at: ev.at, episodeId: ev.episodeId };
        // Déjà en train d'enchaîner vers ce passage : rien à demander.
        if (st.player.queue?.length && st.player.item?.kind === 'filler') return;
        if (ev.autoplay) playOccurrence(occ, { fadeIn: true });
        else st.setDue(occ);
        return;
      }
      if (ev.type === 'open') {
        // Clic sur une notification : « C'est l'heure » → on lance la lecture.
        const fresh = await refreshOnda();
        if (ev.key === 'missed') {
          openNativeApp('onda');
          st.setTab('today');
          return;
        }
        if (ev.episodeId) {
          playEpisode(ev.episodeId);
          return;
        }
        const occ = (fresh?.upcoming || []).find((o) => o.key === ev.key);
        if (occ) {
          st.setDue(null);
          playOccurrence(occ);
        } else openNativeApp('onda');
      }
    });
    return () => off?.();
  }, []);

  const showName = (id) => (id === 'matinale' ? 'Ma matinale' : data?.shows?.find((s) => s.id === id)?.name || 'Émission');

  return (
    <>
      {due && (
        <div
          className="fixed bottom-4 right-4 z-[9001] w-[min(360px,calc(100vw-2rem))] rounded-xl border border-border bg-bg-elevated p-3 shadow-xl"
          role="alertdialog"
          aria-label="Onda — c'est l'heure"
        >
          <div className="flex items-start gap-2">
            <Radio size={16} className="mt-0.5 shrink-0 text-sky-400" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-text-primary">C’est l’heure : {showName(due.showId)}</div>
              <div className="truncate text-xs text-text-muted">
                {data?.episodes?.find((e) => e.id === due.episodeId)?.title || 'Prêt à écouter'}
              </div>
            </div>
            <button type="button" onClick={() => useOndaStore.getState().setDue(null)} className="rounded p-0.5 text-text-muted hover:bg-bg-hover" aria-label="Plus tard">
              <X size={14} />
            </button>
          </div>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => useOndaStore.getState().setDue(null)}>
              Plus tard
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                useOndaStore.getState().setDue(null);
                playOccurrence(due);
              }}
            >
              <Play size={13} /> Écouter
            </button>
          </div>
        </div>
      )}

      {player.ask && (
        <div className="fixed bottom-4 right-4 z-[9001] w-[min(380px,calc(100vw-2rem))] rounded-xl border border-border bg-bg-elevated p-3 shadow-xl" role="alertdialog" aria-label="Onda — enchaîner">
          <div className="flex items-start gap-2">
            <Music2 size={16} className="mt-0.5 shrink-0 text-sky-400" />
            <p className="min-w-0 flex-1 text-sm text-text-primary">
              « {player.ask.title} » commence dans {player.ask.minutes} min.
              Mettre de la musique d’ici là, comme à la radio ?
            </p>
          </div>
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => answerChain('never')}>Jamais pour ces deux</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => answerChain('no')}>Non</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => answerChain('always')}>Toujours</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => answerChain('yes')}>Oui</button>
          </div>
        </div>
      )}

      {/* Mini-lecteur : seulement quand quelque chose joue et que l'app est fermée. */}
      {!open && player.item && !due && !player.ask && (
        <div className="fixed bottom-4 right-4 z-[8999] flex max-w-[min(360px,calc(100vw-2rem))] items-center gap-1 rounded-full border border-border bg-bg-elevated py-1 pl-3 pr-1 shadow-lg">
          <button type="button" onClick={() => openNativeApp('onda')} className="flex min-w-0 items-center gap-2 text-left" title="Ouvrir Onda">
            <Radio size={14} className="shrink-0 text-sky-400" />
            <span className="truncate text-xs text-text-primary">{player.item.title}</span>
          </button>
          <button type="button" onClick={togglePause} className="rounded-full p-1.5 text-text-secondary hover:bg-bg-hover" aria-label={player.playing ? 'Pause' : 'Lecture'}>
            {player.playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button type="button" onClick={next} className="rounded-full p-1.5 text-text-secondary hover:bg-bg-hover" aria-label="Suivant">
            <SkipForward size={14} />
          </button>
          <button type="button" onClick={stop} className="rounded-full p-1.5 text-text-secondary hover:bg-bg-hover" aria-label="Arrêter">
            <X size={14} />
          </button>
        </div>
      )}
    </>
  );
}
