// ---------------------------------------------------------------------------
// Téléphone — app de l'extension « Téléphone Orbit ». Tout son code est dans
// le ZIP ; Orbit ne prête que son pont adb/scrcpy (canaux phone:*, permission
// « phone »).
// ---------------------------------------------------------------------------
import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import '../shared/app.css';
import { onCommand, onVisibility, closeApp, openApp } from '../shared/bridge.js';
import { installPhoneAPI } from './phoneBridge.js';
import { startPhoneSync, phoneChannel } from './phoneSync.js';
import { usePhoneStore } from './phoneStore.js';
import PhoneApp from './PhoneApp.jsx';

installPhoneAPI();
startPhoneSync();

// Ouvrir le téléphone, éventuellement sur une application précise. La demande
// vient de la surface flottante (clic sur une alerte, la cloche, le dock) ;
// celle faite avant le chargement de cette page lui est redemandée.
const requestOpen = (pkg) => usePhoneStore.getState().requestOpen(pkg || null);
phoneChannel?.addEventListener('message', (e) => {
  if (e.data?.type === 'open') requestOpen(e.data.pkg);
});
phoneChannel?.postMessage({ type: 'pending?' });
onCommand('open', () => {
  openApp();
  return { ok: true };
});

function Root() {
  const [visible, setVisible] = useState(false);
  useEffect(() => onVisibility(setVisible), []);
  useEffect(() => {
    usePhoneStore.getState().setOpen(visible);
    if (!visible) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') closeApp();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible]);
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-bg-primary">
      <PhoneApp visible={visible} onClose={closeApp} />
    </div>
  );
}

createRoot(document.getElementById('root')).render(<Root />);
