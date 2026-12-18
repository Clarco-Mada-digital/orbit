import { Bluetooth, Globe, Wifi } from 'lucide-react';
import { hasPortalNotice, isWireless } from '../phoneActions.js';

export default function ConnectionActions({ serial, open, busy, notifications, compact = false }) {
  const portal = hasPortalNotice(notifications);
  return (
    <div className={compact ? 'mt-2' : 'border-b border-white/10 px-3 py-2'}>
      <div className="flex flex-wrap gap-1.5">
        {[
          ['internet', Wifi, 'Réseaux Wi-Fi', 'Choisir un réseau et saisir son mot de passe dans Android'],
          ['bluetooth', Bluetooth, 'Associer', 'Rechercher et associer un appareil Bluetooth'],
          ['portal', Globe, portal ? 'Se connecter' : 'Portail', 'Ouvrir http://neverssl.com/ sur le téléphone pour déclencher le portail Wi-Fi'],
        ].map(([id, Icon, label, title]) => (
          <button key={id} type="button" title={title} aria-label={title} disabled={busy}
            onClick={() => open(id)}
            className="flex items-center justify-center gap-1 rounded-lg bg-white/10 px-2 py-1.5 text-[11px] font-medium text-white/90 hover:bg-violet-500/40 disabled:opacity-40">
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-[10px] leading-relaxed text-white/60">
        {portal ? 'Android demande une connexion. Ouvre le portail ou touche la notification dans le volet Android.'
          : isWireless(serial)
          ? 'Changer de réseau peut couper le miroir. Branche le téléphone en USB pour rester connecté.'
          : 'Choisis le réseau ou l’appareil dans le miroir Android. Si le Wi-Fi demande une connexion, ouvre le portail.'}
      </p>
    </div>
  );
}
