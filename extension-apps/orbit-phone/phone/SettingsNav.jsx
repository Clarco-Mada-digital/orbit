import { Bell, Gauge, Monitor, Palette, Smartphone, Wifi, Wrench } from 'lucide-react';

const sections = [
  ['device', Wifi, 'Connexions'],
  ['desktop', Palette, 'Bureau et icônes'],
  ['windows', Monitor, 'Applications'],
  ['mirror', Smartphone, 'Miroir'],
  ['notifications', Bell, 'Notifications'],
  ['performance', Gauge, 'Performances'],
  ['engine', Wrench, 'Moteur scrcpy'],
];

export default function SettingsNav({ page, select }) {
  return (
    <nav aria-label="Réglages du téléphone" className="shrink-0 overflow-y-auto md:w-[224px]">
      <select aria-label="Rubrique" value={page} onChange={(e) => select(e.target.value)}
        className="w-full rounded-xl border border-border bg-bg-secondary px-3 py-2 text-[16px] md:hidden">
        {sections.map(([id, , label]) => <option key={id} value={id}>{label}</option>)}
      </select>
      <div className="hidden space-y-1 md:block">
        <h2 className="mb-4 px-3 text-[22px] font-semibold">Réglages</h2>
        {sections.map(([id, Icon, label]) => (
          <button type="button" key={id} onClick={() => select(id)} aria-current={page === id ? 'page' : undefined}
            className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[16px] font-medium transition ${page === id ? 'bg-accent-primary/15 text-accent-primary' : 'text-text-secondary hover:bg-bg-hover'}`}>
            <Icon size={19} /> {label}
          </button>
        ))}
      </div>
    </nav>
  );
}
