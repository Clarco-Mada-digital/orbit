import { useEffect } from 'react';
import { handleAirFocusCommand, restoreDndAfterExit, stopFocusBoost } from '../lib/airFocusHost';

// Reçoit les commandes d'Air Focus venues des pages (voir lib/airFocusHost.js).
// Ne rend rien ; le moteur audio n'est chargé qu'au premier Boost.
export default function AirFocusHost() {
  useEffect(() => {
    const api = window.electronAPI?.airFocus;
    if (!api?.onCommand) return undefined;
    // Interface (re)chargée : rien ne joue, les pages doivent le savoir.
    restoreDndAfterExit();
    api.publish?.({ playing: false });
    const off = api.onCommand((cmd) => {
      handleAirFocusCommand(cmd).catch(() => {});
    });
    return () => {
      off?.();
      stopFocusBoost(0.2);
    };
  }, []);
  return null;
}
