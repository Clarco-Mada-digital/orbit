import { Bluetooth, Globe, Wifi } from 'lucide-react';
import { hasPortalNotice, isWireless } from '../phoneActions.js';

const radios = [
  ['wifi', 'internet', Wifi, 'Wi-Fi', 'Choisir un réseau Wi-Fi'],
  ['bluetooth', 'bluetooth', Bluetooth, 'Bluetooth', 'Associer un appareil Bluetooth'],
];

export function ConnectionStatus({ device, open, busy, inline = false, compact = false, light = false }) {
  return radios.map(([radio, panel, Icon, label, action]) => {
    const info = device?.connections?.[radio];
    const enabled = device?.[radio + 'Enabled'];
    const value = enabled === false ? 'Désactivé'
      : info?.connected === true ? info.name || 'Connecté'
        : info?.connected === false ? 'Non connecté' : enabled ? 'Activé' : 'État inconnu';
    const title = `${label} · ${value} — ${action}`;
    return (
      <button key={radio} type="button" disabled={busy} title={title} aria-label={title}
        onClick={() => open(panel)}
        className={`flex min-w-0 items-center gap-1.5 rounded-lg text-left transition disabled:opacity-50 ${inline ? 'max-w-[15vw] py-1' : compact ? 'w-full px-1 py-0.5' : 'flex-1 px-2 py-1.5'} ${light ? 'border border-border bg-bg-primary text-text-primary hover:bg-bg-hover' : 'text-white/90 hover:bg-white/10'}`}>
        <Icon size={inline ? 14 : 16} className={`shrink-0 ${info?.connected ? (light ? 'text-emerald-600' : 'text-emerald-300') : enabled ? (light ? 'text-accent-primary' : 'text-sky-200') : 'opacity-55'}`} />
        <span className={compact ? 'flex min-w-0 items-center gap-1' : 'min-w-0'}>
          {!inline && <span className={`block font-medium opacity-70 ${light ? 'text-[14px]' : 'w-[64px] shrink-0 text-[12px]'}`}>{label}</span>}
          <bdi className={`block truncate font-medium ${light ? 'text-[16px]' : 'text-[12px]'}`}>{value}</bdi>
        </span>
      </button>
    );
  });
}

export default function ConnectionActions({ device, open, busy, notifications, compact = false }) {
  const portal = hasPortalNotice(notifications);
  const title = portal ? 'Connexion requise · Ouvrir le portail via http://neverssl.com/' : 'Ouvrir le portail Wi-Fi via http://neverssl.com/ sur le téléphone';
  return (
    <div className={compact ? 'shrink-0 border-b border-white/10 px-2 py-1' : 'border-b border-white/10 px-3 py-2'}>
      <div className="flex items-center gap-1">
        <div className={compact ? 'min-w-0 flex-1' : 'flex min-w-0 flex-1 gap-1'}>
          <ConnectionStatus compact={compact} device={device} open={open} busy={busy} />
        </div>
        <button type="button" title={title} aria-label={title} disabled={busy} onClick={() => open('portal')}
          className={`flex shrink-0 items-center gap-1 rounded-lg p-2 text-[12px] hover:bg-white/15 disabled:opacity-40 ${portal ? 'bg-amber-300/20 text-amber-200' : 'text-white/80'}`}>
          <Globe size={16} /> {compact ? null : portal ? 'Connexion' : 'Portail'}
        </button>
      </div>
      {!compact && (
        <p className="mt-1 text-[13px] leading-relaxed text-white/70">
          {portal ? 'Android demande une connexion. Ouvre le portail ou touche la notification dans le volet Android.'
            : isWireless(device?.serial)
              ? 'Changer de réseau peut couper le miroir. Branche le téléphone en USB pour rester connecté.'
              : 'Choisis un réseau Wi-Fi ou un appareil Bluetooth dans le miroir. Si le réseau demande une connexion, ouvre le portail.'}
        </p>
      )}
    </div>
  );
}
