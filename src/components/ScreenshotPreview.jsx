import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Clapperboard, Copy, Crop, Download, Expand, LoaderCircle, Pin, X } from 'lucide-react';
import { useT } from '../lib/i18n';
import { getPeekWebContentsId, getWebContentsIdFor } from '../lib/webviewRegistry';
import { useStore } from '../stores/useStore';
import ScreenshotEditor from './ScreenshotEditor';

export default function ScreenshotPreview() {
  const t = useT();
  const activeApp = useStore((state) => state.activeApp);
  const [capture, setCapture] = useState(null);
  const [chooseMode, setChooseMode] = useState(false);
  const [sourceWcId, setSourceWcId] = useState(null);
  // Cible choisie : 'page' (onglet de l'app active), 'orbit' (interface) ou
  // 'win:<wcId>' (fenêtre détachée, pop-up modale, capture épinglée…).
  const [target, setTarget] = useState('page');
  const [windows, setWindows] = useState([]);
  const [desktopSources, setDesktopSources] = useState([]);
  const [cropSession, setCropSession] = useState(null);
  const [cropDrag, setCropDrag] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [countdown, setCountdown] = useState(null);
  const [delaySeconds, setDelaySeconds] = useState(0);
  const cancelCountdown = useRef(false);
  const chooserRef = useRef(null);
  const cropImgRef = useRef(null);
  // L'éditeur rend l'image annotée ; `null` = capture intacte, on garde alors
  // l'originale du processus principal (pas de ré-encodage).
  const editorRef = useRef(null);

  const appWcId = getWebContentsIdFor(activeApp);
  // Aperçu de lien ouvert (Ctrl + clic) : cible à part, il recouvre l'app.
  const peekWcId = getPeekWebContentsId();
  const pageWcId = target === 'peek' && peekWcId ? peekWcId : sourceWcId || appWcId;
  // Fenêtre choisie dans la liste (détachée, pop-up) : le studio la filmera.
  const studioWcId = useCallback(() => (target.startsWith('win:') ? Number(target.slice(4)) : null), [target]);

  const isDesktopTarget = target.startsWith('desktop:');

  const captureDesktopSource = useCallback(async (sourceId, copyDirect, selectionMode = false) => {
    const prep = await window.electronAPI?.studio?.prepare?.(sourceId, { audio: false });
    if (prep && prep.success === false) throw new Error(prep.error || t('cm.screenshotError'));
    const stream = await navigator.mediaDevices.getDisplayMedia({
      audio: false,
      video: { width: { max: 3840 }, height: { max: 2160 } },
    });
    try {
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!width || !height) throw new Error('empty-frame');
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(video, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/png');
      if (selectionMode) {
        setCropDrag(null);
        setCropSession({ dataUrl, width, height, copyDirect: copyDirect === true });
        return;
      }
      const adopted = await window.electronAPI?.screenshots?.adopt?.({ dataUrl, pixelRatio: 1, copyDirect: copyDirect === true });
      if (!adopted?.success) throw new Error(adopted?.error || t('cm.screenshotError'));
    } finally {
      for (const track of stream.getTracks()) track.stop();
    }
  }, [t]);

  const chooseCaptureMode = useCallback(async (mode, copyDirect) => {
    if (isDesktopTarget && mode === 'full') return;
    const captureSource = target === 'orbit' ? 'orbit' : 'page';
    const windowId = target.startsWith('win:') ? Number(target.slice(4)) : null;
    const wcId = captureSource === 'orbit' ? null : windowId || pageWcId;
    if (!isDesktopTarget && captureSource !== 'orbit' && !wcId) {
      setError(t('cm.screenshotNoActivePage'));
      return;
    }
    setBusy(true);
    setError('');
    setChooseMode(false);
    cancelCountdown.current = false;
    try {
      for (let remaining = delaySeconds; remaining > 0; remaining -= 1) {
        if (cancelCountdown.current) return;
        setCountdown(remaining);
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
      }
      if (cancelCountdown.current) return;
      setCountdown(null);
      if (isDesktopTarget) {
        // Laisser la modale de sélection disparaître avant de capturer l'écran.
        await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
        await captureDesktopSource(target.slice(8), copyDirect, mode === 'selection');
        return;
      }
      const result = await window.electronAPI?.screenshots?.capture?.(
        wcId,
        mode,
        copyDirect,
        captureSource
      );
      if (!result?.success && !result?.cancelled) {
        throw new Error(result?.error || t('cm.screenshotError'));
      }
    } catch (err) {
      console.error('[orbit] capture via raccourci échouée:', err);
      setError(t('cm.screenshotError'));
      setChooseMode(true);
    } finally {
      setBusy(false);
      setCountdown(null);
    }
  }, [captureDesktopSource, delaySeconds, isDesktopTarget, pageWcId, t, target]);

  useEffect(() => {
    const off = window.electronAPI?.screenshots?.onPreview?.((payload) => {
      setCapture(payload);
      setChooseMode(false);
      setBusy(false);
      setError('');
    });
    const open = async (event) => {
      const detail = event.detail || {};
      const wcId = Number(detail.wcId) || null;
      setSourceWcId(wcId);
      // La liste est relue à chaque ouverture : une fenêtre a pu être ouverte
      // ou fermée depuis la dernière capture.
      let list = [];
      let desktop = [];
      const [targetsRes, sourcesRes] = await Promise.allSettled([
        window.electronAPI?.screenshots?.targets?.(),
        window.electronAPI?.studio?.sources?.(),
      ]);
      if (targetsRes.status === 'fulfilled' && Array.isArray(targetsRes.value?.targets)) {
        list = targetsRes.value.targets;
      } else if (targetsRes.status === 'rejected') {
        console.error('[orbit] liste des fenêtres capturables indisponible:', targetsRes.reason);
      }
      if (sourcesRes.status === 'fulfilled' && Array.isArray(sourcesRes.value?.sources)) {
        desktop = sourcesRes.value.sources;
      }
      setWindows(list);
      setDesktopSources(desktop);
      // Pré-sélection : la fenêtre d'où vient le raccourci (une fenêtre
      // détachée, donc absente des onglets), sinon LA PAGE ACTIVE, et
      // l'interface d'Orbit seulement s'il n'y a aucune page à capturer.
      //
      // Avant, un Alt+Maj+S pressé avec le focus dans l'interface (après un
      // clic dans la barre latérale, le cas le plus courant) visait
      // l'interface d'Orbit elle-même — et la liste, qui n'avait pas d'option
      // « orbit », affichait « Page » : « page entière » rendait alors l'écran
      // d'Orbit, sans rien dérouler. La cible choisie est désormais toujours
      // une option VISIBLE de la liste.
      const shortcutWindow = wcId ? list.find((w) => w.wcId === wcId) : null;
      const activePage = getWebContentsIdFor(useStore.getState().activeApp);
      const peek = getPeekWebContentsId();
      // Aperçu de lien ouvert : c'est lui qu'on a sous les yeux.
      if (peek && (!wcId || wcId === peek)) {
        setTarget('peek');
        setChooseMode(true);
        setError('');
        return;
      }
      const orbitWindow = list.find((w) => w.kind === 'orbit');
      if (shortcutWindow && shortcutWindow.kind !== 'orbit') setTarget(`win:${wcId}`);
      else if ((wcId && !shortcutWindow) || activePage) setTarget('page');
      else setTarget(orbitWindow ? `win:${orbitWindow.wcId}` : 'orbit');
      setChooseMode(true);
      setError('');
    };
    window.addEventListener('orbit:screenshot-open', open);
    return () => {
      if (typeof off === 'function') off();
      window.removeEventListener('orbit:screenshot-open', open);
    };
  }, []);

  useEffect(() => {
    if (!chooseMode) return undefined;
    const frame = window.requestAnimationFrame(() => chooserRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [chooseMode]);

  useEffect(() => {
    if (!chooseMode && !capture && !cropSession && countdown === null) return undefined;
    const onKeyDown = (event) => {
      // Chiffre choisi : par le caractère, OU par la position physique de la
      // touche — sur un clavier AZERTY, la touche « 2 » donne « é » sans Maj,
      // et les raccourcis 1 à 4 ne répondaient pas.
      const digit = /^[1-4]$/.test(event.key)
        ? event.key
        : (/^(?:Digit|Numpad)([1-4])$/.exec(String(event.code || '')) || [])[1];
      if (chooseMode && !busy && countdown === null && digit && !event.ctrlKey && !event.altKey && !event.metaKey) {
        const targetEl = event.target;
        if (targetEl instanceof HTMLElement && targetEl.closest('input, select, textarea, [contenteditable="true"]')) {
          return;
        }
        event.preventDefault();
        if (digit === '4') {
          setChooseMode(false);
          window.dispatchEvent(new CustomEvent('orbit:studio-open', {
            detail: { wcId: studioWcId(), sourceId: isDesktopTarget ? target.slice(8) : null },
          }));
          return;
        }
        const modes = ['visible', 'full', 'selection'];
        const chosen = modes[Number(digit) - 1];
        if (isDesktopTarget && chosen === 'full') return;
        chooseCaptureMode(chosen, false);
        return;
      }
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (countdown !== null) {
        cancelCountdown.current = true;
        setCountdown(null);
        setBusy(false);
      } else if (cropSession) {
        setCropSession(null);
        setCropDrag(null);
      } else if (capture) {
        Promise.resolve(window.electronAPI?.screenshots?.cancel?.(capture.id)).catch((err) => {
          console.error('[orbit] annulation de la capture échouée:', err);
        });
        setCapture(null);
      } else {
        setChooseMode(false);
        window.electronAPI?.screenshots?.restoreWindows?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, capture, chooseCaptureMode, chooseMode, countdown, cropSession, isDesktopTarget, studioWcId, target]);

  const close = async () => {
    try {
      await window.electronAPI?.screenshots?.cancel?.(capture.id);
    } catch (err) {
      console.error('[orbit] annulation de la capture échouée:', err);
    } finally {
      setCapture(null);
    }
  };
  const copy = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await window.electronAPI?.screenshots?.copy?.(
        capture.id,
        editorRef.current?.toPngDataUrl?.() || null
      );
      if (!result?.success) throw new Error(result?.error || t('cm.screenshotError'));
      setCapture(null);
    } catch (err) {
      console.error('[orbit] copie de la capture échouée:', err);
      setError(t('cm.screenshotError'));
    } finally {
      setBusy(false);
    }
  };
  // Épingler : la capture (annotée telle quelle) part dans une fenêtre
  // flottante et l'aperçu se ferme — c'est le geste « je garde ça sous les
  // yeux pendant que je travaille ».
  const pin = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await window.electronAPI?.screenshots?.pin?.(
        capture.id,
        editorRef.current?.toPngDataUrl?.() || null
      );
      if (!result?.success) throw new Error(result?.error || t('cm.screenshotError'));
      setCapture(null);
    } catch (err) {
      console.error('[orbit] épinglage de la capture échoué:', err);
      setError(t('cm.screenshotError'));
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await window.electronAPI?.screenshots?.save?.(
        capture.id,
        editorRef.current?.toPngDataUrl?.() || null
      );
      if (result?.success) setCapture(null);
      else if (!result?.cancelled) throw new Error(result?.error || t('cm.screenshotError'));
    } catch (err) {
      console.error('[orbit] enregistrement de la capture échoué:', err);
      setError(t('cm.screenshotError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
    {chooseMode && !capture && (
      <div className="fixed inset-0 z-[12000] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-md">
        <section
          ref={chooserRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="orbit-screenshot-chooser"
          tabIndex={-1}
          className="w-full max-w-xl overflow-hidden rounded-3xl border border-white/20 bg-white/10 p-6 text-white shadow-2xl shadow-black/40 backdrop-blur-2xl"
          style={{ backgroundImage: 'radial-gradient(circle at 10% 0%, rgba(99,102,241,.27), transparent 55%)' }}
        >
          <div className="mb-6 flex items-start justify-between gap-3">
            <div>
              <span className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-white/15 bg-white/10">
                <Camera size={20} />
              </span>
              <h2 id="orbit-screenshot-chooser" className="text-xl font-semibold">
                {t('cm.chooseScreenshot')}
              </h2>
              <p className="mt-1 text-sm text-white/65">
                {t('cm.screenshotShortcut', {
                  shortcut: window.electronAPI?.platform === 'darwin' ? '⌘ + ⇧ + S' : 'Alt + Maj + S',
                })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => { setChooseMode(false); setError(''); window.electronAPI?.screenshots?.restoreWindows?.(); }}
              className="rounded-xl p-2 text-white/70 transition hover:bg-white/10 hover:text-white"
              aria-label={t('cm.cancelScreenshot')}
            >
              <X size={18} />
            </button>
          </div>
          <label className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.05] px-4 py-3 text-sm">
            <span className="text-white/80">{t('cm.screenshotDelay')}</span>
            <select
              value={delaySeconds}
              onChange={(event) => setDelaySeconds(Number(event.target.value))}
              className="rounded-lg border border-white/15 bg-slate-900/80 px-3 py-2 text-white outline-none focus:border-indigo-300"
            >
              {[0, 1, 2, 3, 5, 10].map((seconds) => (
                <option key={seconds} value={seconds}>
                  {seconds === 0 ? t('cm.screenshotNoDelay') : t('cm.screenshotDelaySeconds', { count: seconds })}
                </option>
              ))}
            </select>
          </label>
          {(windows.length > 0 || desktopSources.length > 0) && (
            <label className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.05] px-4 py-3 text-sm">
              <span className="text-white/80">{t('cm.screenshotTarget')}</span>
              <select
                value={target}
                onChange={(event) => setTarget(event.target.value)}
                className="max-w-[60%] rounded-lg border border-white/15 bg-slate-900/80 px-3 py-2 text-white outline-none focus:border-indigo-300"
              >
                <optgroup label={t('cm.screenshotGroupOrbit')}>
                  {peekWcId && <option value="peek">{t('cm.screenshotTargetPeek')}</option>}
                  {(sourceWcId || appWcId) && (
                    <option value="page">
                      {sourceWcId && sourceWcId !== appWcId && sourceWcId !== peekWcId
                        ? t('cm.screenshotTargetSource')
                        : t('cm.screenshotTargetPage')}
                    </option>
                  )}
                  {windows.map((win) => (
                    <option key={win.wcId} value={`win:${win.wcId}`}>
                      {win.kind === 'orbit' ? t('cm.screenshotTargetOrbit') : win.title}
                    </option>
                  ))}
                </optgroup>
                {desktopSources.some((s) => s.kind === 'screen') && (
                  <optgroup label={t('cm.screenshotGroupScreens')}>
                    {desktopSources
                      .filter((s) => s.kind === 'screen')
                      .map((s) => (
                        <option key={s.id} value={`desktop:${s.id}`}>
                          {s.name}
                        </option>
                      ))}
                  </optgroup>
                )}
                {desktopSources.some((s) => s.kind === 'window') && (
                  <optgroup label={t('cm.screenshotGroupWindows')}>
                    {desktopSources
                      .filter((s) => s.kind === 'window')
                      .map((s) => (
                        <option key={s.id} value={`desktop:${s.id}`}>
                          {s.name}
                        </option>
                      ))}
                  </optgroup>
                )}
              </select>
            </label>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { mode: 'visible', label: t('cm.screenshotCurrent'), icon: Camera },
              { mode: 'full', label: t('cm.screenshotFullPage'), icon: Expand },
              { mode: 'selection', label: t('cm.screenshotSelection'), icon: Crop },
              // Quatrième voie : filmer plutôt que figer. Elle a sa place ici
              // parce que la question que l'on se pose est la même — « je veux
              // montrer ce que j'ai à l'écran » — et qu'on ne sait pas
              // toujours d'avance si une image suffira.
              { mode: 'record', label: t('cm.screenshotRecord'), icon: Clapperboard },
            ].map(({ mode, label, icon: Icon }, index) => {
              const modeDisabled = busy || (isDesktopTarget && mode === 'full');
              return (
              <button
                key={mode}
                type="button"
                disabled={modeDisabled}
                onClick={(event) => {
                  if (mode === 'record') {
                    setChooseMode(false);
                    window.dispatchEvent(new CustomEvent('orbit:studio-open', {
                      detail: { wcId: studioWcId(), sourceId: isDesktopTarget ? target.slice(8) : null },
                    }));
                    return;
                  }
                  chooseCaptureMode(mode, event.ctrlKey || event.metaKey);
                }}
                className="group flex min-h-28 flex-col items-start justify-between rounded-2xl border border-white/15 bg-white/[0.07] p-4 text-left transition hover:-translate-y-0.5 hover:border-white/30 hover:bg-white/[0.14] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0"
              >
                <span className="flex w-full items-start justify-between">
                  <Icon size={20} className="text-indigo-200 transition group-hover:scale-110" />
                  <kbd className="rounded-md border border-white/15 bg-white/10 px-2 py-0.5 text-xs text-white/75">
                    {index + 1}
                  </kbd>
                </span>
                <span className="text-sm font-medium">{label}</span>
              </button>
              );
            })}
          </div>
          {error && <p role="alert" className="mt-4 text-sm text-rose-200">{error}</p>}
          {busy && (
            <p role="status" className="mt-4 flex items-center gap-2 text-sm text-white/70">
              <LoaderCircle size={15} className="animate-spin" />
              {t('cm.screenshotCapturing')}
            </p>
          )}
        </section>
      </div>
    )}
    {countdown !== null && (
      <div
        role="status"
        className="pointer-events-none fixed left-1/2 top-5 z-[12001] -translate-x-1/2 rounded-full border border-white/20 bg-slate-950/75 px-5 py-3 text-sm font-medium text-white shadow-xl backdrop-blur-xl"
      >
        {t('cm.screenshotCountdown', { count: countdown })}
      </div>
    )}
    {cropSession && (() => {
      const box = cropDrag ? {
        left: Math.min(cropDrag.startX, cropDrag.curX),
        top: Math.min(cropDrag.startY, cropDrag.curY),
        width: Math.abs(cropDrag.curX - cropDrag.startX),
        height: Math.abs(cropDrag.curY - cropDrag.startY),
      } : null;
      const pointOnImg = (e) => {
        const rect = cropImgRef.current?.getBoundingClientRect();
        if (!rect || !rect.width || !rect.height) return null;
        return {
          rect,
          x: Math.max(0, Math.min(e.clientX - rect.left, rect.width)),
          y: Math.max(0, Math.min(e.clientY - rect.top, rect.height)),
        };
      };
      const finishCrop = async (e) => {
        if (!cropDrag) return;
        const p = pointOnImg(e);
        const endX = p ? p.x : cropDrag.curX;
        const endY = p ? p.y : cropDrag.curY;
        const rect = p?.rect || cropImgRef.current?.getBoundingClientRect();
        setCropDrag(null);
        if (!rect || !rect.width || !rect.height) return;
        const x = Math.min(cropDrag.startX, endX);
        const y = Math.min(cropDrag.startY, endY);
        const w = Math.abs(endX - cropDrag.startX);
        const h = Math.abs(endY - cropDrag.startY);
        const scaleX = cropSession.width / rect.width;
        const scaleY = cropSession.height / rect.height;
        const sx = Math.round(x * scaleX);
        const sy = Math.round(y * scaleY);
        const sw = Math.round(w * scaleX);
        const sh = Math.round(h * scaleY);
        if (sw < 8 || sh < 8) return;
        const session = cropSession;
        setCropSession(null);
        const img = new Image();
        img.src = session.dataUrl;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = sw;
        canvas.height = sh;
        canvas.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
        const croppedUrl = canvas.toDataURL('image/png');
        const adopted = await window.electronAPI?.screenshots?.adopt?.({
          dataUrl: croppedUrl,
          pixelRatio: 1,
          copyDirect: session.copyDirect,
        });
        if (!adopted?.success) setError(adopted?.error || t('cm.screenshotError'));
      };
      return (
        <div
          className="fixed inset-0 z-[12000] flex flex-col items-center justify-center bg-black/85 p-4 select-none backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={t('cm.screenshotSelection')}
        >
          <div className="mb-3 flex items-center gap-3 rounded-full border border-white/15 bg-slate-950/80 px-4 py-1.5 text-xs text-white/85 shadow-lg">
            <span>{t('cm.screenshotSelection')}</span>
            <button
              type="button"
              onClick={() => { setCropSession(null); setCropDrag(null); }}
              className="rounded-full bg-white/10 px-2.5 py-0.5 text-white hover:bg-white/20"
            >
              {t('cm.cancelScreenshot')}
            </button>
          </div>
          <div
            className="relative flex max-h-[calc(100vh-5rem)] max-w-full items-center justify-center overflow-hidden rounded-lg border border-white/15"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const p = pointOnImg(e);
              if (!p) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setCropDrag({ startX: p.x, startY: p.y, curX: p.x, curY: p.y });
            }}
            onPointerMove={(e) => {
              if (!cropDrag) return;
              const p = pointOnImg(e);
              if (p) setCropDrag((d) => (d ? { ...d, curX: p.x, curY: p.y } : null));
            }}
            onPointerUp={finishCrop}
            onPointerCancel={() => setCropDrag(null)}
          >
            <img
              ref={cropImgRef}
              src={cropSession.dataUrl}
              alt={t('cm.screenshotSelection')}
              draggable={false}
              className="block max-h-[calc(100vh-5.5rem)] max-w-full cursor-crosshair object-contain"
            />
            {box && box.width > 2 && box.height > 2 && (
              <div
                className="pointer-events-none absolute border-2 border-indigo-400 bg-indigo-500/10 shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
                style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
              />
            )}
          </div>
        </div>
      );
    })()}
    {capture && (
    <div className="fixed inset-0 z-[12000] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="orbit-screenshot-title"
        className="w-full max-w-[1400px] overflow-hidden rounded-2xl border border-border bg-bg-elevated shadow-2xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div className="min-w-0">
            <h2 id="orbit-screenshot-title" className="font-semibold text-text-primary">
              {t('cm.screenshotPreview')}
            </h2>
            <p className="truncate text-xs text-text-muted">{capture.filename}</p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={close} disabled={busy} aria-label={t('cm.cancelScreenshot')}>
            <X size={17} />
          </button>
        </header>
        <ScreenshotEditor
          ref={editorRef}
          dataUrl={capture.dataUrl}
          alt={t('cm.screenshotPreview')}
          sensitive={capture.sensitive}
          pixelRatio={capture.pixelRatio}
        />
        {error && <p role="alert" className="px-5 pt-3 text-sm text-error">{error}</p>}
        <footer className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-4">
          <button type="button" className="btn btn-ghost" onClick={close} disabled={busy}>
            {t('cm.cancelScreenshot')}
          </button>
          <button type="button" className="btn btn-ghost" onClick={pin} disabled={busy} title={t('cm.pinScreenshotHint')}>
            <Pin size={15} />
            {t('cm.pinScreenshot')}
          </button>
          <button type="button" className="btn btn-secondary" onClick={copy} disabled={busy}>
            <Copy size={15} />
            {t('cm.copyScreenshot')}
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Download size={15} />}
            {t('cm.saveScreenshot')}
          </button>
        </footer>
      </section>
    </div>
    )}
    </>
  );
}
