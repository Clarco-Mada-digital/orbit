import { useState, useEffect, useRef } from 'react';
import {
  Compass,
  X,
  User,
  Palette,
  Bell,
  Zap,
  Info,
  Keyboard,
  Puzzle,
  Check,
  KeyRound,
  ShieldCheck,
  Ban,
  Archive,
  Stethoscope,
  HardDrive, HeartPulse,
  Volume2,
  Workflow,
  Home,
  FolderOpen,
  Upload,
  Link2,
  Download,
  Network,
  Bot,
} from 'lucide-react';
import { useStore } from '../stores/useStore';
import { useShallow } from 'zustand/react/shallow';
import ProfileManager from './ProfileManager';
import Extensions from './Extensions';
import KeepassSettings from './KeepassSettings';
import SecuritySettings from './SecuritySettings';
import BackupSettings from './BackupSettings';
import PrivateNetworkSettings from './PrivateNetworkSettings';
import PanicSettings from './PanicSettings';
import RulesSettings from './RulesSettings';
import Diagnostics from './Diagnostics';
import PasswordVault from './PasswordVault';
import ReleaseNotes from './ReleaseNotes';
import ResetSettingsCard from './ResetSettingsCard';
import OrbitLogo from './OrbitLogo';

// Noms des langues « toujours traduire » (clés explicites : le contrôle des
// traductions lit les appels t('…') tels quels).
const TRANSLATE_LANG_KEYS = {
  en: 'st.tlang.en',
  fr: 'st.tlang.fr',
  es: 'st.tlang.es',
  de: 'st.tlang.de',
  it: 'st.tlang.it',
  pt: 'st.tlang.pt',
  mg: 'st.tlang.mg',
  ar: 'st.tlang.ar',
  zh: 'st.tlang.zh',
  ja: 'st.tlang.ja',
  ru: 'st.tlang.ru',
  nl: 'st.tlang.nl',
};
import VoiceSettings from './VoiceSettings';
import StorageSettings from './StorageSettings';
import HealthCenter from './HealthCenter';
import AssistantSettings from './AssistantSettings';
import TopbarSettings from './TopbarSettings';
import ShortcutsSettings from './ShortcutsSettings';
import { useT } from '../lib/i18n';
import { DEFAULT_ZOOM_CHOICES, defaultZoomOf, hasOwnZoom } from '../lib/pageZoom.js';
import SitePermissions from './SitePermissions';
import ShieldSettings from './ShieldSettings';
import HistorySettings from './HistorySettings';
import SearchSettings from './SearchSettings';
import ThemePicker from './ThemePicker';
import { getBuiltinSound, resolveSoundUrl, playSound } from '../lib/sounds';
import SoundPicker from './SoundPicker';
import { normalizeHome, HOME_BACKGROUNDS, ACCENT_BACKGROUND } from '../lib/home';
import { migrateThemeSetting, resolveTheme } from '../lib/themes';
import { homeBackgroundCss } from '../lib/themeHome';

// Polices proposées, groupées par style. Chaque entrée est rendue
// dans sa propre police → aperçu en direct avant de choisir.
const fontGroups = [
  {
    label: 'Sans-serif',
    fonts: [
      { value: 'Inter', label: 'Inter' },
      { value: 'Roboto', label: 'Roboto' },
      { value: 'Open Sans', label: 'Open Sans' },
      { value: 'Poppins', label: 'Poppins' },
      { value: 'Montserrat', label: 'Montserrat' },
      { value: 'Lato', label: 'Lato' },
      { value: 'Nunito', label: 'Nunito' },
      { value: 'DM Sans', label: 'DM Sans' },
      { value: 'Ubuntu', label: 'Ubuntu' },
      { value: 'Source Sans 3', label: 'Source Sans 3' },
      { value: 'system-ui', label: 'Système' },
      { value: 'Arial', label: 'Arial' },
      { value: 'Helvetica', label: 'Helvetica' },
      { value: 'Verdana', label: 'Verdana' },
    ],
  },
  {
    label: 'Serif',
    fonts: [
      { value: 'Georgia', label: 'Georgia' },
      { value: 'Merriweather', label: 'Merriweather' },
      { value: 'Playfair Display', label: 'Playfair Display' },
      { value: 'Lora', label: 'Lora' },
      { value: 'Times New Roman', label: 'Times New Roman' },
    ],
  },
  {
    label: 'Monospace',
    fonts: [
      { value: 'JetBrains Mono', label: 'JetBrains Mono' },
      { value: 'Fira Code', label: 'Fira Code' },
      { value: 'IBM Plex Mono', label: 'IBM Plex Mono' },
      { value: 'Courier New', label: 'Courier New' },
    ],
  },
];

export default function Settings({ onClose, initialTab = 'general' }) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [login, setLogin] = useState(null);
  const [loginError, setLoginError] = useState(false);
  async function syncLogin(enabled) {
    try {
      const actual = await window.electronAPI.loginStartup(enabled);
      setLogin(actual);
      setLoginError(enabled !== undefined && enabled !== actual);
    } catch {
      setLoginError(true);
    }
  }
  useEffect(() => {
    let active = true;
    window.electronAPI?.loginStartup?.().then(
      value => { if (active) setLogin(value); },
      () => { if (active) setLoginError(true); }
    );
    return () => { active = false; };
  }, []);
  const [appVersion, setAppVersion] = useState('');
  const [updateMsg, setUpdateMsg] = useState('');
  const [checking, setChecking] = useState(false);
  const [downloadFolderError, setDownloadFolderError] = useState('');
  const [pickingDownloadFolder, setPickingDownloadFolder] = useState(false);
  const [homeImageError, setHomeImageError] = useState('');
  const [homeFolderBusy, setHomeFolderBusy] = useState(false);
  const [homeFolderPath, setHomeFolderPath] = useState('');
  // Niveau de listes du bloqueur : il vit dans le processus principal (il doit
  // survivre au redémarrage et reste lié au cache du moteur), pas dans les
  // réglages de l'interface.
  const [adblockLevel, setAdblockLevel] = useState('standard');

  // Versions du moteur embarqué : c'est LUI, et non le Chrome installé sur
  // la machine, qui décide des fonctions CSS/JavaScript disponibles.
  const [engine, setEngine] = useState(null);

  useEffect(() => {
    window.electronAPI?.getVersion?.().then((v) => v && setAppVersion(v));
    window.electronAPI?.getEngineVersions?.().then((v) => v && setEngine(v));
  }, []);

  const checkUpdate = async () => {
    setChecking(true);
    setUpdateMsg('');
    const r = await window.electronAPI?.checkForUpdate?.();
    setChecking(false);
    if (!r) return;
    if (r.success === false) {
      setUpdateMsg(
        r.reason === 'unsupported'
          ? t('st.upd.unsupported')
          : r.detail
            ? t('st.upd.cantCheckDetail', { detail: r.detail })
            : t('st.upd.cantCheck')
      );
    } else if (r.version && appVersion && r.version !== appVersion) {
      setUpdateMsg(t('st.upd.available', { version: r.version }));
    } else {
      setUpdateMsg(t('st.upd.upToDate'));
    }
  };
  const { settings, updateSettings, apps, profiles, activeProfile, updateProfile } = useStore(
    useShallow((s) => ({ settings: s.settings, updateSettings: s.updateSettings, apps: s.apps, profiles: s.profiles, activeProfile: s.activeProfile, updateProfile: s.updateProfile })),
  );
  const t = useT();

  const currentProfile = profiles.find((profile) => profile.id === activeProfile);
  const animationStyle =
    settings.animationStyle ?? (settings.animationsEnabled === false ? 'none' : 'fade');
  const homeSource = currentProfile?.home || settings.home;
  const home = normalizeHome(homeSource);
  const updateHome = (updates) =>
    updateProfile(activeProfile, { home: { ...home, ...updates } });
  useEffect(() => {
    let live = true;
    setHomeFolderPath('');
    const getFolder = window.electronAPI?.homeBackground?.getFolder;
    if (!getFolder) return () => { live = false; };
    getFolder(activeProfile).then((result) => {
      if (live && result?.success) setHomeFolderPath(result.folderPath || '');
    }).catch(() => {});
    return () => { live = false; };
  }, [activeProfile]);
  const homeFileRef = useRef(null);
  // Fond d'accueil décrit par le thème actif, s'il en a un.
  const activeThemeHomeBg = (() => {
    const custom = settings.customThemes || [];
    const { skin, mode } = migrateThemeSetting(settings, custom);
    return homeBackgroundCss(resolveTheme(skin, mode, false, custom).home?.background);
  })();
  const handleHomeImage = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) {
      if (file.size > 3 * 1024 * 1024) {
        setHomeImageError(t('st.homeImageTooLarge'));
        return;
      }
      if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
        setHomeImageError(t('st.homeImageFormat'));
        return;
      }
      setHomeImageError('');
      const reader = new FileReader();
      reader.onload = () => {
        const profile = useStore.getState().profiles.find((item) => item.id === activeProfile);
        const cur = normalizeHome(profile?.home || useStore.getState().settings.home);
        useStore.getState().updateProfile(activeProfile, {
          home: { ...cur, backgroundMode: 'custom', imageUrl: String(reader.result || '') },
        });
      };
      reader.onerror = () => setHomeImageError(t('st.homeImageReadError'));
      reader.readAsDataURL(file);
    }
  };

  const chooseHomeFolder = async () => {
    const api = window.electronAPI?.homeBackground;
    if (!api) {
      setHomeImageError(t('st.homeSourceUnavailable'));
      return;
    }
    setHomeFolderBusy(true);
    setHomeImageError('');
    try {
      const picked = await api.pickFolder();
      if (!picked?.success || !picked.folderPath) return;
      const saved = await api.setFolder(activeProfile, picked.folderPath);
      if (!saved?.success) {
        setHomeImageError(saved?.error === 'folder-empty' ? t('st.homeFolderEmpty') : t('st.homeFolderReadError'));
        return;
      }
      setHomeFolderPath(picked.folderPath);
      const profile = useStore.getState().profiles.find((item) => item.id === activeProfile);
      const cur = normalizeHome(profile?.home || useStore.getState().settings.home);
      useStore.getState().updateProfile(activeProfile, {
        home: { ...cur, backgroundMode: 'folder', imageUrl: '' },
      });
    } catch {
      setHomeImageError(t('st.homeFolderReadError'));
    } finally {
      setHomeFolderBusy(false);
    }
  };

  // Téléchargements : choisir le dossier d'enregistrement. Le sélecteur est
  // ouvert par le PROCESSUS PRINCIPAL (seul qui parle au système) ; on ne garde
  // le chemin que s'il a vraiment été choisi — annulé = réglage inchangé.
  const pickDownloadFolder = async () => {
    setPickingDownloadFolder(true);
    setDownloadFolderError('');
    try {
      const pick = window.electronAPI?.pickDownloadFolder;
      if (typeof pick !== 'function') {
        setDownloadFolderError("Le sélecteur de dossier n'est disponible que dans l'application Orbit.");
        return;
      }
      const res = await pick();
      if (res?.success && res.path) updateSettings({ downloadDir: res.path });
      else if (!res?.canceled) {
        setDownloadFolderError(res?.error || 'Impossible de choisir le dossier de téléchargement.');
      }
    } catch (err) {
      setDownloadFolderError(String(err.message || err));
    } finally {
      setPickingDownloadFolder(false);
    }
  };

  // « Ouvrir avec » : on lit l'état réel auprès du processus principal (lui
  // seul sait quel fichier .desktop existe et qui ouvre quoi aujourd'hui).
  const [sysint, setSysint] = useState(null);
  const [sysintBusy, setSysintBusy] = useState(false);
  // Le niveau du bloqueur est retenu par le processus principal : on relit son
  // état réel plutôt que de le dupliquer dans les réglages de l'interface.
  useEffect(() => {
    let alive = true;
    const probe = window.electronAPI?.adblock?.getState?.();
    if (probe && typeof probe.then === 'function') {
      probe
        .then((state) => {
          if (alive && state?.level) setAdblockLevel(state.level);
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, []);

  // Le changement est immédiat côté moteur ; les pages déjà ouvertes gardent
  // leurs anciennes listes jusqu'au prochain chargement (l'interface le dit).
  const changeAdblockLevel = async (level) => {
    const previous = adblockLevel;
    setAdblockLevel(level);
    const res = await window.electronAPI?.adblock?.setLevel?.(level);
    if (!res || res.success === false) setAdblockLevel(previous);
    else setAdblockLevel(res.level || level);
  };

  useEffect(() => {
    let alive = true;
    // L'état arrive par un aller-retour IPC : on ne le pose que dans le
    // callback, et jamais si l'écran a été refermé entre-temps. En cas d'échec
    // (ou hors Electron, ex. navigateur) la carte reste simplement descriptive.
    const probe = window.electronAPI?.systemIntegration?.status?.();
    if (probe && typeof probe.then === 'function') {
      probe.then((st) => {
        if (alive && st) setSysint(st);
      });
    }
    return () => {
      alive = false;
    };
  }, []);

  const toggleSysint = async (enable) => {
    setSysintBusy(true);
    try {
      const api = window.electronAPI?.systemIntegration;
      const res = enable ? await api?.propose?.() : await api?.unpropose?.();
      // La réponse porte l'état à jour : pas d'aller-retour supplémentaire.
      if (res?.status) setSysint(res.status);
      if (res && res.success === false) {
        const msg =
          res.error === 'file-exists'
            ? t('st.sysint.errFileExists')
            : res.error === 'unsupported-platform'
              ? t('st.sysint.errUnsupported')
              : t('st.sysint.errFailed', { error: res.error });
        alert(msg);
      }
    } finally {
      setSysintBusy(false);
    }
  };

  // Ordre du volet, par groupes : ce qu'on règle pour soi, ce qui change le
  // comportement d'Orbit, ce qui protège les données, puis le système. Sans
  // repères, dix-huit entrées se lisaient comme une liste — et « Profils » se
  // retrouvait au milieu, alors qu'un profil se range en bas, avec le compte.
  // « Affichage » a rejoint « Apparence » : c'était le même sujet (et la même
  // icône) coupé en deux.
  const tabs = [
    {
      label: t('st.group.personal'),
      items: [
        { id: 'general', name: t('st.tab.general'), icon: Zap },
        { id: 'appearance', name: t('st.tab.appearance'), icon: Palette },
        { id: 'profiles', name: t('st.tab.profiles'), icon: User },
      ],
    },
    {
      label: t('st.group.browsing'),
      items: [
        { id: 'browsing', name: t('st.tab.browsing'), icon: Compass },
        { id: 'downloads', name: t('st.tab.downloads'), icon: Download },
        { id: 'notifications', name: t('st.tab.notifications'), icon: Bell },
        { id: 'voice', name: t('st.tab.voice'), icon: Volume2 },
        { id: 'assistant', name: t('st.tab.assistant'), icon: Bot },
      ],
    },
    {
      label: t('st.group.tools'),
      items: [
        { id: 'extensions', name: t('st.tab.extensions'), icon: Puzzle },
        { id: 'shortcuts', name: t('st.tab.shortcuts'), icon: Keyboard },
        { id: 'rules', name: t('st.tab.rules'), icon: Workflow },
      ],
    },
    {
      label: t('st.group.security'),
      items: [
        { id: 'security', name: t('st.tab.security'), icon: ShieldCheck },
        { id: 'passwords', name: t('st.tab.passwords'), icon: KeyRound },
        { id: 'privacy', name: t('st.tab.privacy'), icon: Ban },
        { id: 'backup', name: t('st.tab.backup'), icon: Archive },
      ],
    },
    {
      label: t('st.group.system'),
      items: [
        { id: 'health', name: t('st.tab.health'), icon: HeartPulse },
        { id: 'storage', name: t('st.tab.storage'), icon: HardDrive },
        { id: 'diagnostics', name: t('st.tab.diagnostics'), icon: Stethoscope },
        { id: 'about', name: t('st.tab.about'), icon: Info },
      ],
    },
  ];
  const allTabs = tabs.flatMap((group) => group.items);

  return (
    <>
      <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center animate-fade-in">
        <div className="w-[min(96vw,80rem)] max-w-6xl h-[86vh] bg-bg-secondary border border-border rounded-2xl shadow-2xl overflow-hidden flex animate-scale-in">
          {/* Sidebar */}
          <div className="w-64 bg-bg-primary border-r border-border flex flex-col">
            <div className="p-6 border-b border-border">
              <h2 className="text-xl font-bold">{t('common.settings')}</h2>
            </div>
            <nav className="flex-1 p-3 overflow-y-auto">
              {tabs.map((group) => (
                <div key={group.label} className="mb-3 last:mb-0">
                  <div className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                    {group.label}
                  </div>
                  {group.items.map((tab) => {
                    const Icon = tab.icon;
                    return (
                      <button
                        key={tab.id}
                        onClick={() => setActiveTab(tab.id)}
                        className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg transition-all mb-1 ${
                          activeTab === tab.id
                            ? 'bg-accent-primary text-white'
                            : 'text-text-secondary hover:bg-bg-secondary'
                        }`}
                      >
                        <Icon size={18} />
                        <span className="font-medium">{tab.name}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
          </div>

          {/* Content */}
          {/* `min-w-0` : sans lui, un enfant flex garde `min-width: auto`, donc
              la colonne refuse de descendre sous la largeur « min-content » de
              son contenu. Une seule URL longue dans une entrée du coffre
              suffisait alors à élargir toute la colonne, et le panneau
              rognait le reste — barre d'outils et textes coupés à droite. */}
          <div className="flex-1 flex flex-col min-w-0">
            <div className="h-16 border-b border-border flex items-center justify-between px-6">
              <h3 className="text-lg font-semibold">
                {allTabs.find((tab) => tab.id === activeTab)?.name}
              </h3>
              <button onClick={onClose} className="btn-icon">
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 min-w-0">
              {/* Téléchargements : où enregistrer, et si l'on demande à chaque
                  fois. Le dossier reste facultatif — rien de réglé = le dossier
                  Téléchargements du système, comme avant. */}
              {activeTab === 'downloads' && (
                <div className="space-y-6">
                  <div className="card">
                    <div className="flex items-center gap-2 mb-1">
                      <Download size={18} className="text-accent-primary" />
                      <h4 className="font-semibold">{t('st.dl.title')}</h4>
                    </div>
                    <p className="text-sm text-text-muted mb-4">{t('st.dl.desc')}</p>

                    <div className="text-sm mb-1 font-medium">{t('st.dl.folder')}</div>
                    <p className="text-xs text-text-muted font-mono break-all mb-3">
                      {settings.downloadDir || t('st.dl.folderSystem')}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={pickDownloadFolder}
                        disabled={pickingDownloadFolder}
                        className="btn btn-primary btn-sm disabled:opacity-50"
                      >
                        {pickingDownloadFolder ? 'Ouverture…' : t('st.dl.choose')}
                      </button>
                      {settings.downloadDir ? (
                        <button
                          onClick={() => updateSettings({ downloadDir: '' })}
                          className="btn btn-secondary btn-sm"
                        >
                          {t('st.dl.reset')}
                        </button>
                      ) : null}
                      <button
                        onClick={() => window.electronAPI?.openDownloadsFolder?.()}
                        className="btn btn-ghost btn-sm"
                      >
                        {t('st.dl.open')}
                      </button>
                    </div>
                    {downloadFolderError ? (
                      <p role="alert" className="mt-3 text-sm text-error">{downloadFolderError}</p>
                    ) : null}
                  </div>

                  <div className="card">
                    <label className="flex items-start justify-between gap-3">
                      <span>
                        <span className="font-medium block mb-1">{t('st.dl.ask')}</span>
                        <span className="text-sm text-text-muted">{t('st.dl.askHint')}</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={!!settings.askDownloadPath}
                        onChange={(e) => updateSettings({ askDownloadPath: e.target.checked })}
                        className="w-12 h-6 mt-0.5 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6 flex-shrink-0"
                      />
                    </label>
                    <p className="text-xs text-text-muted mt-3">{t('st.dl.askFallback')}</p>
                  </div>

                  {/* Moteur accéléré : les mêmes réglages que dans le panneau
                      Téléchargements, là où l'utilisateur les cherche aussi. */}
                  <div className="card">
                    <div className="flex items-center gap-2 mb-1">
                      <Network size={18} className="text-accent-primary" />
                      <h4 className="font-semibold">{t('st.dl.turbo')}</h4>
                    </div>
                    <p className="text-sm text-text-muted mb-4">{t('st.dl.turboDesc')}</p>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="space-y-1.5 text-sm">
                        <span className="block font-medium">{t('dl.connections')}</span>
                        <select
                          value={settings.downloadConnections ?? 8}
                          onChange={(e) => updateSettings({ downloadConnections: Number(e.target.value) })}
                          className="input w-full"
                        >
                          {[1, 2, 4, 6, 8, 12, 16].map((value) => (
                            <option key={value} value={value}>
                              {value === 1 ? t('dl.connectionsOne') : `${value}`}
                            </option>
                          ))}
                        </select>
                        <span className="block text-xs text-text-muted">{t('dl.connectionsHint')}</span>
                      </label>

                      <label className="space-y-1.5 text-sm">
                        <span className="block font-medium">{t('dl.simultaneous')}</span>
                        <select
                          value={settings.downloadMaxConcurrent ?? 3}
                          onChange={(e) => updateSettings({ downloadMaxConcurrent: Number(e.target.value) })}
                          className="input w-full"
                        >
                          {[1, 2, 3, 4, 5].map((value) => (
                            <option key={value} value={value}>{value}</option>
                          ))}
                        </select>
                        <span className="block text-xs text-text-muted">{t('dl.simultaneousHint')}</span>
                      </label>

                      <label className="space-y-1.5 text-sm">
                        <span className="block font-medium">{t('dl.globalLimit')}</span>
                        <input
                          type="number"
                          min="0"
                          step="64"
                          inputMode="numeric"
                          value={settings.downloadSpeedLimit ?? 0}
                          onChange={(e) =>
                            updateSettings({ downloadSpeedLimit: Math.max(0, Number(e.target.value) || 0) })
                          }
                          className="input w-full"
                        />
                        <span className="block text-xs text-text-muted">{t('dl.globalLimitHint')}</span>
                      </label>

                      <label className="space-y-1.5 text-sm">
                        <span className="block font-medium">{t('dl.fileLimit')}</span>
                        <input
                          type="number"
                          min="0"
                          step="64"
                          inputMode="numeric"
                          value={settings.downloadFileSpeedLimit ?? 0}
                          onChange={(e) =>
                            updateSettings({ downloadFileSpeedLimit: Math.max(0, Number(e.target.value) || 0) })
                          }
                          className="input w-full"
                        />
                        <span className="block text-xs text-text-muted">{t('dl.fileLimitHint')}</span>
                      </label>

                      <label className="space-y-1.5 text-sm">
                        <span className="block font-medium">{t('dl.autoretry')}</span>
                        <select
                          value={settings.downloadRetries ?? 3}
                          onChange={(e) => updateSettings({ downloadRetries: Number(e.target.value) })}
                          className="input w-full"
                        >
                          {[0, 1, 2, 3, 5, 8].map((value) => (
                            <option key={value} value={value}>
                              {value === 0 ? t('dl.autoretryNone') : `${value}`}
                            </option>
                          ))}
                        </select>
                        <span className="block text-xs text-text-muted">{t('dl.autoretryHint')}</span>
                      </label>

                      <label className="flex items-start justify-between gap-3 rounded-lg border border-border bg-bg-elevated/40 p-3 sm:mt-6">
                        <span>
                          <span className="block font-medium">{t('dl.categorize')}</span>
                          <span className="text-xs text-text-muted">{t('dl.categorizeHint')}</span>
                        </span>
                        <input
                          type="checkbox"
                          checked={settings.downloadCategorize === true}
                          onChange={(e) => updateSettings({ downloadCategorize: e.target.checked })}
                          className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent-primary)]"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              )}
              {activeTab === 'general' && (
                <div className="space-y-6">
                  <div className="card">
                    <h4 className="font-semibold mb-3">{t('settings.language')}</h4>
                    <select
                      value={settings.language || 'auto'}
                      onChange={(e) => updateSettings({ language: e.target.value })}
                      className="input max-w-xs"
                    >
                      <option value="auto">{t('settings.language.auto')}</option>
                      <option value="fr">Français</option>
                      <option value="en">English</option>
                    </select>
                  </div>

                  <SearchSettings />

                  <div className="card">
                    <h4 className="font-semibold mb-4">{t('st.startup')}</h4>
                    <label className="flex items-center justify-between mb-4">
                      <span>{t('st.login')}</span>
                      <input
                        type="checkbox"
                        disabled={login === null} checked={!!login}
                        onChange={(e) => { setLogin(null); syncLogin(e.target.checked); }}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                    {loginError && <p role="alert">{t('st.loginError')}</p>}
                    <label className="flex items-center justify-between mb-4">
                      <span>{t('st.startMinimized')}</span>
                      <input
                        type="checkbox"
                        checked={settings.startMinimized}
                        onChange={(e) => updateSettings({ startMinimized: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                    <label className="block text-sm font-medium mb-1.5">{t('st.startupApp')}</label>
                    <select
                      value={settings.startupApp || ''}
                      onChange={(e) => updateSettings({ startupApp: e.target.value })}
                      className="input max-w-sm"
                    >
                      <option value="">{t('st.resumeLast')}</option>
                      <option value="none">{t('st.startupNone')}</option>
                      {apps.map((a) => {
                        const prof = profiles.find((p) => p.id === a.profileId);
                        return (
                          <option key={a.id} value={a.id}>
                            {(prof ? prof.name + ' · ' : '') + a.name}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {/* « Ouvrir avec » : figurer dans la liste du système, sans
                      jamais prendre la place du navigateur par défaut. */}
                  <div className="card">
                    <div className="flex items-center gap-2 mb-1">
                      <Link2 size={18} className="text-accent-primary" />
                      <h4 className="font-semibold">{t('st.sysint.title')}</h4>
                    </div>
                    <p className="text-sm text-text-muted mb-4">{t('st.sysint.desc')}</p>

                    {sysint &&
                      (sysint.canManage ? (
                        <>
                          <div className="space-y-2 mb-4">
                            {[
                              ['web', t('st.sysint.web')],
                              ['html', t('st.sysint.html')],
                            ].map(([key, label]) => {
                              const s = sysint[key] || {};
                              return (
                                <div key={key} className="flex items-center justify-between gap-3 text-sm">
                                  <span>{label}</span>
                                  <span className="flex items-center gap-2 flex-shrink-0">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-xs ${
                                        s.proposed
                                          ? 'bg-success/15 text-success'
                                          : 'bg-bg-hover text-text-muted'
                                      }`}
                                    >
                                      {s.proposed ? t('st.sysint.proposed') : t('st.sysint.notProposed')}
                                    </span>
                                    {s.isDefault && (
                                      <span className="px-2 py-0.5 rounded-full text-xs bg-accent-primary/15 text-accent-primary">
                                        {t('st.sysint.isDefault')}
                                      </span>
                                    )}
                                  </span>
                                </div>
                              );
                            })}
                          </div>

                          <div className="flex flex-wrap items-center gap-3">
                            {sysint.managed ? (
                              <button
                                onClick={() => toggleSysint(false)}
                                disabled={sysintBusy}
                                className="btn btn-secondary btn-sm"
                              >
                                {t('st.sysint.disable')}
                              </button>
                            ) : sysint.web?.proposed && sysint.html?.proposed ? (
                              <span className="text-sm text-text-muted">
                                {t('st.sysint.alreadyInstalled')}
                              </span>
                            ) : (
                              <button
                                onClick={() => toggleSysint(true)}
                                disabled={sysintBusy}
                                className="btn btn-primary btn-sm"
                              >
                                {t('st.sysint.enable')}
                              </button>
                            )}
                          </div>
                          <p className="text-xs text-text-muted mt-3">{t('st.sysint.linuxHint')}</p>
                        </>
                      ) : (
                        <p className="text-sm text-text-muted">
                          {sysint.note === 'bundled' ? t('st.sysint.macHint') : t('st.sysint.winHint')}
                        </p>
                      ))}

                    {sysint && !sysint.packaged && (
                      <p className="text-xs text-warning mt-3">{t('st.sysint.unpackaged')}</p>
                    )}
                  </div>

                  <div className="card">
                    <h4 className="font-semibold mb-4">{t('st.tray')}</h4>
                    <label className="flex items-center justify-between mb-3">
                      <div>
                        <div className="font-medium">{t('st.closeToTray')}</div>
                        <div className="text-sm text-text-muted">{t('st.closeToTrayDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.closeToTray !== false}
                        onChange={(e) => updateSettings({ closeToTray: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                    <label className="flex items-center justify-between mb-2">
                      <div>
                        <div className="font-medium">{t('st.globalHotkey')}</div>
                        <div className="text-sm text-text-muted">{t('st.globalHotkeyDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.globalHotkeyEnabled === true}
                        onChange={async (e) => {
                          const on = e.target.checked;
                          updateSettings({ globalHotkeyEnabled: on });
                          if (on) {
                            const res = await window.electronAPI?.setSummonHotkey?.(
                              settings.globalHotkey || 'CommandOrControl+Alt+O',
                            );
                            if (res && res.success === false) {
                              alert(t('st.hotkeyUnavailable'));
                            }
                          }
                        }}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                    {settings.globalHotkeyEnabled && (
                      <div className="space-y-1.5">
                        <input
                          type="text"
                          value={settings.globalHotkey || ''}
                          onChange={(e) => updateSettings({ globalHotkey: e.target.value })}
                          onBlur={async () => {
                            const res = await window.electronAPI?.setSummonHotkey?.(
                              settings.globalHotkey || 'CommandOrControl+Alt+O',
                            );
                            if (res && res.success === false) {
                              alert(t('st.hotkeyUnavailable2'));
                            }
                          }}
                          placeholder="CommandOrControl+Alt+O"
                          className="input text-sm"
                        />
                        <p className="text-xs text-text-muted">
                          Ex. <code>CommandOrControl+Shift+O</code>, <code>Super+O</code>. Si rien
                          ne se passe, la combinaison est sûrement déjà prise par ton bureau —
                          essayes-en une autre.
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="card">
                    <h4 className="font-semibold mb-2">{t('st.resources')}</h4>
                    <p className="text-sm text-text-muted mb-3">{t('st.resourcesDesc')}</p>
                    <label className="block text-sm font-medium mb-1.5">{t('st.autoSleep')}</label>
                    <select
                      value={settings.autoSleepMinutes || 0}
                      onChange={(e) =>
                        updateSettings({ autoSleepMinutes: parseInt(e.target.value, 10) })
                      }
                      className="input max-w-xs"
                    >
                      <option value={0}>{t('st.sleepOff')}</option>
                      <option value={15}>{t('st.sleep15')}</option>
                      <option value={30}>{t('st.sleep30')}</option>
                      <option value={60}>{t('st.sleep60')}</option>
                      <option value={120}>{t('st.sleep120')}</option>
                    </select>
                  </div>
                </div>
              )}

              {activeTab === 'appearance' && (
                <div className="space-y-6">
                  {/* Thème et ambiance, thèmes importés compris : voir
                      src/components/ThemePicker.jsx. L'ancien bloc ne
                      proposait que clair/sombre/auto, c'est-à-dire l'ambiance
                      seule — l'identité visuelle n'existait pas comme réglage. */}
                  <ThemePicker />

                  <div className="card">
                    <h4 className="font-semibold mb-4">{t('st.accentColor')}</h4>
                    <div className="flex gap-3 flex-wrap">
                      {[
                        { name: 'Indigo', value: '#6366f1' },
                        { name: 'Blue', value: '#3b82f6' },
                        { name: 'Purple', value: '#a855f7' },
                        { name: 'Pink', value: '#ec4899' },
                        { name: 'Green', value: '#10b981' },
                        { name: 'Orange', value: '#f97316' },
                        { name: 'Red', value: '#ef4444' },
                        { name: 'Cyan', value: '#06b6d4' },
                      ].map((color) => (
                        <button
                          key={color.value}
                          onClick={() => updateSettings({ accentColor: color.value })}
                          className={`w-12 h-12 rounded-full border-2 transition-all ${
                            settings.accentColor === color.value
                              ? 'border-white scale-110'
                              : 'border-transparent hover:scale-105'
                          }`}
                          style={{ backgroundColor: color.value }}
                          title={color.name}
                        />
                      ))}
                    </div>
                    <label className="flex items-center justify-between mt-4 pt-4 border-t border-border">
                      <div>
                        <div className="font-medium">{t('st.accentPerProfile')}</div>
                        <div className="text-sm text-text-muted">
                          {t('st.accentPerProfileDesc')}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.accentPerProfile === true}
                        onChange={(e) => updateSettings({ accentPerProfile: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                  </div>

                  {/* Page d'accueil : le fond et les widgets affichés dans un
                      profil quand aucune app n'est ouverte. */}
                  <div className="card">
                    <div className="flex items-center gap-2 mb-1">
                      <Home size={18} className="text-accent-primary" />
                      <h4 className="font-semibold">{t('st.homeTitle')}</h4>
                    </div>
                    <p className="text-sm text-text-muted mb-4">{t('st.homeDesc')}</p>
                    <p className="mb-4 rounded-lg border border-border bg-bg-primary/50 px-3 py-2 text-xs text-text-secondary">
                      {t('st.homeProfile', { name: currentProfile?.name || '' })}
                    </p>

                    {/* Fonds proposés */}
                    <div className="text-sm font-medium mb-2">{t('st.homeBackground')}</div>
                    <label className="mb-3 block">
                      <span className="mb-1 block text-xs text-text-muted">{t('st.homeSource')}</span>
                      <select
                        className="input w-full"
                        value={home.backgroundMode}
                        onChange={(e) => {
                          const backgroundMode = e.target.value;
                          updateHome({ backgroundMode, ...(backgroundMode !== 'custom' ? { imageUrl: '' } : {}) });
                        }}
                      >
                        <option value="preset">{t('st.homeSourcePresets')}</option>
                        <option value="folder">{t('st.homeSourceFolder')}</option>
                        <option value="desktop">{t('st.homeSourceDesktop')}</option>
                        <option value="daily">{t('st.homeSourceDaily')}</option>
                        <option value="custom">{t('st.homeSourceCustom')}</option>
                      </select>
                    </label>
                    {home.backgroundMode === 'folder' ? (
                      <div className="mb-4 rounded-xl border border-border bg-bg-primary/40 p-3 space-y-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <button className="btn btn-secondary" onClick={chooseHomeFolder} disabled={homeFolderBusy}>
                            <FolderOpen size={15} />
                            {homeFolderBusy ? t('st.homeFolderChoosing') : t('st.homeFolderChoose')}
                          </button>
                          <span className="min-w-0 flex-1 truncate text-xs text-text-muted" title={homeFolderPath}>
                            {homeFolderPath || t('st.homeFolderNone')}
                          </span>
                        </div>
                        <label className="block">
                          <span className="mb-1 block text-xs text-text-muted">{t('st.homeRotateEvery')}</span>
                          <select
                            className="input w-full"
                            value={home.folderRotation === 'on-open' ? 'on-open' : home.rotateMinutes}
                            onChange={(e) => {
                              const choice = e.target.value;
                              updateHome(choice === 'on-open'
                                ? { folderRotation: choice }
                                : { folderRotation: 'interval', rotateMinutes: Number(choice) });
                            }}
                          >
                            <option value="on-open">{t('st.homeRotateOnOpen')}</option>
                            {[5, 15, 30, 60, 180, 360, 720, 1440].map((minutes) => (
                              <option key={minutes} value={minutes}>{t(`st.homeInterval.${minutes}`)}</option>
                            ))}
                          </select>
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-xs text-text-muted">{t('st.homeFolderOrder')}</span>
                          <select
                            className="input w-full"
                            value={home.folderOrder}
                            onChange={(e) => updateHome({ folderOrder: e.target.value })}
                          >
                            <option value="random">{t('st.homeFolderRandom')}</option>
                            <option value="sequence">{t('st.homeFolderSequence')}</option>
                          </select>
                        </label>
                      </div>
                    ) : null}
                    {home.backgroundMode === 'desktop' ? (
                      <p className="mb-4 rounded-lg border border-border bg-bg-primary/50 px-3 py-2 text-xs text-text-muted">
                        {t('st.homeDesktopHint')}
                      </p>
                    ) : null}
                    {home.backgroundMode === 'daily' ? (
                      <p className="mb-4 rounded-lg border border-border bg-bg-primary/50 px-3 py-2 text-xs text-text-muted">
                        {t('st.homeDailyHint')}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap gap-3">
                      {HOME_BACKGROUNDS.map((b) => {
                        const selected = home.backgroundMode === 'preset' && !home.imageUrl && home.background === b.id;
                        // Le fond par défaut laisse parler le thème : si le
                        // thème actif décrit un fond d'accueil, c'est lui que
                        // cette pastille montre (src/lib/themeHome.js).
                        const themeBg = b.accent ? activeThemeHomeBg : null;
                        const label = themeBg ? t('home.bg.theme') : t(`home.bg.${b.id}`);
                        return (
                          <button
                            key={b.id}
                            onClick={() => updateHome({ background: b.id, backgroundMode: 'preset', imageUrl: '' })}
                            title={label}
                            aria-label={label}
                            className={`h-12 w-20 rounded-xl border-2 transition-all ${
                              selected ? 'border-white scale-105' : 'border-transparent hover:scale-105'
                            }`}
                            style={{
                              backgroundImage: b.imageUrl
                                ? `url("${b.imageUrl}")`
                                : (b.accent ? themeBg || ACCENT_BACKGROUND : b.css),
                              backgroundSize: 'cover',
                              backgroundPosition: 'center',
                            }}
                          />
                        );
                      })}
                    </div>
                    {home.backgroundMode === 'preset' ? (
                      <p className="mt-2 text-xs text-text-muted">{t('st.homeImagePresetsNote')}</p>
                    ) : null}

                    {/* Image personnalisée : URL ou fichier local */}
                    <div className="mt-5 pt-4 border-t border-border space-y-3">
                      <div className="text-sm font-medium">{t('st.homeCustomImage')}</div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={home.imageUrl}
                          onChange={(e) => updateHome({ backgroundMode: 'custom', imageUrl: e.target.value })}
                          placeholder={t('st.homeImageUrl')}
                          className="input flex-1"
                        />
                        <button
                          onClick={() => homeFileRef.current?.click()}
                          className="btn btn-secondary whitespace-nowrap"
                        >
                          <Upload size={15} />
                          <span className="hidden sm:inline">{t('st.homeChooseImage')}</span>
                        </button>
                        <input
                          ref={homeFileRef}
                          type="file"
                          accept=".png,.jpg,.jpeg,.webp,.gif"
                          className="hidden"
                          onChange={handleHomeImage}
                        />
                      </div>
                      {homeImageError ? (
                        <p role="alert" className="text-xs text-error">{homeImageError}</p>
                      ) : null}

                      {home.imageUrl ? (
                        <div className="flex items-center gap-3">
                          <div
                            className="h-16 w-28 rounded-lg border border-border bg-cover bg-center"
                            style={{ backgroundImage: `url("${home.imageUrl}")` }}
                          />
                          <button
                            onClick={() => updateHome({ backgroundMode: 'preset', imageUrl: '' })}
                            className="btn btn-ghost btn-sm"
                          >
                            {t('st.homeRemoveImage')}
                          </button>
                        </div>
                      ) : null}
                      {(home.imageUrl || ['folder', 'desktop', 'daily'].includes(home.backgroundMode)) ? (
                        <label className="block">
                          <div className="flex items-center justify-between text-sm">
                            <span>{t('st.homeBlur')}</span>
                            <span className="text-text-muted tabular-nums">{home.blur} px</span>
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="24"
                            step="1"
                            value={home.blur}
                            onChange={(e) => updateHome({ blur: parseInt(e.target.value, 10) })}
                            className="w-full accent-accent-primary mt-1"
                          />
                        </label>
                      ) : null}

                      {/* Voile sombre : garde le texte lisible sur une photo claire */}
                      <label className="block">
                        <div className="flex items-center justify-between text-sm">
                          <span>{t('st.homeDim')}</span>
                          <span className="text-text-muted tabular-nums">{home.dim} %</span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="80"
                          step="5"
                          value={home.dim}
                          onChange={(e) =>
                            updateHome({ dim: parseInt(e.target.value, 10) })
                          }
                          className="w-full accent-accent-primary mt-1"
                        />
                      </label>
                    </div>

                    {/* Widgets affichés : volontairement peu nombreux */}
                    <div className="mt-5 pt-4 border-t border-border">
                      <div className="text-sm font-medium mb-3">{t('st.homeWidgets')}</div>
                      <div className="flex flex-wrap gap-6">
                        {[
                          ['clock', t('st.homeWidgetClock')],
                          ['weather', t('st.homeWidgetWeather')],
                          ['apps', t('st.homeWidgetApps')],
                        ].map(([key, label]) => (
                          <label key={key} className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={home.widgets[key] !== false}
                              onChange={(e) =>
                                updateHome({
                                  widgets: { ...home.widgets, [key]: e.target.checked },
                                })
                              }
                              className="w-4 h-4 accent-accent-primary"
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Composition de l'en-tête + widgets (horloge, météo…) */}
                  <TopbarSettings />

                  <div className="card">
                    <h4 className="font-semibold mb-1">{t('st.layout')}</h4>
                    <p className="text-sm text-text-muted mb-4">{t('st.layoutDesc')}</p>
                    {/* Côté de la barre latérale. Tout le reste (repli, mode
                        épuré, menus) suit, seul le bord change. */}
                    <div className="mb-4 flex items-center justify-between gap-4 flex-wrap">
                      <div>
                        <div className="font-medium">{t('st.sidebarSide')}</div>
                        <div className="text-sm text-text-muted">{t('st.sidebarSideDesc')}</div>
                      </div>
                      <div className="flex gap-2">
                        {[
                          { id: 'left', label: t('st.sidebarSide.left') },
                          { id: 'right', label: t('st.sidebarSide.right') },
                        ].map((opt) => {
                          const on = (settings.sidebarPosition === 'right' ? 'right' : 'left') === opt.id;
                          return (
                            <button
                              key={opt.id}
                              onClick={() => updateSettings({ sidebarPosition: opt.id })}
                              className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${
                                on
                                  ? 'border-accent-primary bg-accent-primary/10 text-accent-primary'
                                  : 'border-border text-text-secondary hover:bg-bg-hover'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    {/* Mode épuré : chaque barre peut disparaître et revenir au
                        survol du bord de l'écran. Remplace l'ancien
                        interrupteur unique, qui n'était branché à rien. */}
                    <div className="mb-4">
                      <div className="font-medium">{t('st.zen')}</div>
                      <div className="text-sm text-text-muted mb-3">{t('st.zenDesc')}</div>
                      <div className="flex flex-wrap gap-2">
                        {[
                          { id: 'top', label: t('st.zen.top') },
                          { id: 'left', label: t('st.zen.left') },
                          { id: 'bottom', label: t('st.zen.bottom') },
                        ].map((zone) => {
                          const on = Boolean(settings.autoHide?.[zone.id]);
                          return (
                            <button
                              key={zone.id}
                              onClick={() =>
                                updateSettings({
                                  autoHide: { ...(settings.autoHide || {}), [zone.id]: !on },
                                })
                              }
                              className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${
                                on
                                  ? 'border-accent-primary bg-accent-primary/10 text-accent-primary'
                                  : 'border-border text-text-secondary hover:bg-bg-hover'
                              }`}
                            >
                              {zone.label}
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-xs text-text-muted mt-2">{t('st.zenHint')}</p>
                    </div>
                  </div>

                  {/* Fenêtres secondaires : pop-ups de connexion, liens ouverts
                      dans une nouvelle fenêtre… */}
                  <div className="card">
                    <h4 className="font-semibold mb-1">{t('st.popupTitle')}</h4>
                    <p className="text-sm text-text-muted mb-4">{t('st.popupDesc')}</p>
                    <label className="flex items-center justify-between gap-3 mb-4 pb-4 border-b border-border">
                      <span className="min-w-0">
                        <span className="block font-medium text-sm">{t('st.linkPeek')}</span>
                        <span className="block text-xs text-text-muted mt-0.5">{t('st.linkPeekDesc')}</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={settings.linkPeek !== false}
                        onChange={(e) => updateSettings({ linkPeek: e.target.checked })}
                        className="flex-shrink-0 w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                    <div className="space-y-2">
                      {[
                        ['orbit', t('st.popupOrbit'), t('st.popupOrbitDesc')],
                        ['native', t('st.popupNative'), t('st.popupNativeDesc')],
                        ['external', t('st.popupExternal'), t('st.popupExternalDesc')],
                      ].map(([value, label, desc]) => (
                        <button
                          key={value}
                          onClick={() => updateSettings({ popupStyle: value })}
                          className={`w-full text-left px-4 py-3 rounded-lg border-2 transition-all ${
                            (settings.popupStyle || 'orbit') === value
                              ? 'border-accent-primary bg-accent-primary/10'
                              : 'border-border hover:border-accent-primary/50'
                          }`}
                        >
                          <div className="font-medium text-sm">{label}</div>
                          <div className="text-xs text-text-muted mt-0.5">{desc}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Typographie et échelle : le second volet de l'apparence,
                      autrefois un onglet « Affichage » à part. */}
                  <div className="card">
                    <h4 className="font-semibold mb-4">{t('st.fontSize')}</h4>
                    <div className="space-y-3">
                      <div className="flex gap-3">
                        {[
                          { value: 'small', label: t('st.small'), size: '12px' },
                          { value: 'medium', label: t('st.medium'), size: '14px' },
                          { value: 'large', label: t('st.large'), size: '16px' },
                          { value: 'xlarge', label: t('st.xlarge'), size: '18px' },
                        ].map((option) => (
                          <button
                            key={option.value}
                            onClick={() => updateSettings({ fontSize: option.value })}
                            className={`flex-1 py-3 px-4 rounded-lg border-2 transition-all ${
                              settings.fontSize === option.value
                                ? 'border-accent-primary bg-accent-primary/10'
                                : 'border-border hover:border-accent-primary/50'
                            }`}
                          >
                            <div style={{ fontSize: option.size }}>{option.label}</div>
                          </button>
                        ))}
                      </div>
                      {/* Taille libre : les quatre préréglages ne couvrent pas
                          tous les écrans. On saisit la valeur en pixels, bornée
                          à 10-24 px pour rester utilisable. */}
                      <div
                        className={`flex items-center gap-3 rounded-lg border-2 p-3 ${
                          settings.fontSize === 'custom'
                            ? 'border-accent-primary bg-accent-primary/10'
                            : 'border-border'
                        }`}
                      >
                        <button
                          onClick={() => updateSettings({ fontSize: 'custom' })}
                          className="text-sm font-medium flex-1 text-left"
                        >
                          {t('st.fontSizeCustom')}
                        </button>
                        <input
                          type="number"
                          min="10"
                          max="24"
                          step="1"
                          value={settings.fontSizePx ?? 14}
                          onChange={(e) => {
                            const px = parseInt(e.target.value, 10);
                            updateSettings({
                              fontSize: 'custom',
                              fontSizePx: Number.isFinite(px) ? px : 14,
                            });
                          }}
                          className="input w-20 text-center"
                          aria-label={t('st.fontSizePx')}
                        />
                        <span className="text-sm text-text-muted">px</span>
                      </div>
                      <p className="text-xs text-text-muted">{t('st.fontSizePxHint')}</p>
                    </div>
                  </div>

                  <div className="card">
                    <h4 className="font-semibold mb-4">{t('st.fontFamily')}</h4>
                    <p className="text-sm text-text-muted mb-4">{t('st.fontFamilyDesc')}</p>
                    <div className="space-y-5">
                      {fontGroups.map((group) => (
                        <div key={group.label}>
                          <div className="text-xs font-semibold text-text-muted uppercase mb-2">
                            {group.label}
                          </div>
                          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                            {group.fonts.map((font) => {
                              const selected = settings.fontFamily === font.value;
                              return (
                                <button
                                  key={font.value}
                                  onClick={() => updateSettings({ fontFamily: font.value })}
                                  className={`flex items-center gap-3 px-3 py-2.5 rounded-lg border-2 transition-all text-left ${
                                    selected
                                      ? 'border-accent-primary bg-accent-primary/10'
                                      : 'border-border hover:border-accent-primary/50'
                                  }`}
                                  title={font.label}
                                >
                                  <span
                                    className="text-lg leading-none"
                                    style={{ fontFamily: `'${font.value}', sans-serif` }}
                                  >
                                    Aa
                                  </span>
                                  <span
                                    className="text-sm flex-1 truncate"
                                    style={{ fontFamily: `'${font.value}', sans-serif` }}
                                  >
                                    {font.label}
                                  </span>
                                  {selected && (
                                    <Check
                                      size={15}
                                      className="text-accent-primary flex-shrink-0"
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="card">
                    <h4 className="font-semibold mb-4">{t('st.uiZoom')}</h4>
                    <div className="space-y-3">
                      <div className="flex items-center gap-4">
                        <span className="text-sm font-medium min-w-[60px]">
                          {settings.uiScale ?? 100}%
                        </span>
                        <input
                          type="range"
                          min="80"
                          max="120"
                          step="1"
                          value={settings.uiScale ?? 100}
                          onChange={(e) => updateSettings({ uiScale: parseInt(e.target.value) })}
                          className="flex-1"
                        />
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => updateSettings({ uiScale: 80 })}
                          className="btn btn-secondary btn-sm"
                        >
                          80%
                        </button>
                        <button
                          onClick={() => updateSettings({ uiScale: 100 })}
                          className="btn btn-secondary btn-sm"
                        >
                          100%
                        </button>
                        <button
                          onClick={() => updateSettings({ uiScale: 120 })}
                          className="btn btn-secondary btn-sm"
                        >
                          120%
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="card">
                    <h4 className="font-semibold mb-4">{t('st.displayOptions')}</h4>
                    <div className="space-y-3">
                      <label className="flex items-center justify-between">
                        <div>
                          <div className="font-medium">{t('st.compact')}</div>
                          <div className="text-sm text-text-muted">{t('st.compactDesc')}</div>
                        </div>
                        <input
                          type="checkbox"
                          checked={settings.compactMode}
                          onChange={(e) => updateSettings({ compactMode: e.target.checked })}
                          className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                        />
                      </label>

                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <div className="font-medium">{t('st.animationStyle')}</div>
                          <div className="text-sm text-text-muted">{t('st.animationStyleDesc')}</div>
                        </div>
                        {/* Un seul choix porte l'arrêt ET le style : « aucune »
                            coupe aussi les transitions de l'interface. */}
                        <select
                          value={animationStyle}
                          onChange={(e) =>
                            updateSettings({
                              animationStyle: e.target.value,
                              animationsEnabled: e.target.value !== 'none',
                            })
                          }
                          className="input w-40 flex-shrink-0"
                        >
                          <option value="none">{t('st.animationNone')}</option>
                          <option value="fade">{t('st.animationFade')}</option>
                          <option value="slide">{t('st.animationSlide')}</option>
                          <option value="zoom">{t('st.animationZoom')}</option>
                          <option value="flip">{t('st.animationFlip')}</option>
                          <option value="iris">{t('st.animationIris')}</option>
                          <option value="curtain">{t('st.animationCurtain')}</option>
                          <option value="glow">{t('st.animationGlow')}</option>
                        </select>
                      </div>

                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <div className="font-medium">{t('st.profileTransition')}</div>
                          <div className="text-sm text-text-muted">{t('st.profileTransitionDesc')}</div>
                        </div>
                        <select
                          value={settings.profileTransition || 'cube'}
                          onChange={(e) => updateSettings({ profileTransition: e.target.value })}
                          className="input w-40 flex-shrink-0"
                        >
                          <option value="cube">{t('st.profileTransition.cube')}</option>
                          <option value="flash">{t('st.profileTransition.flash')}</option>
                          <option value="none">{t('st.animationNone')}</option>
                        </select>
                      </div>

                      <label className="flex items-center justify-between">
                        <div>
                          <div className="font-medium">{t('st.profileHint')}</div>
                          <div className="text-sm text-text-muted">{t('st.profileHintDesc')}</div>
                        </div>
                        <input
                          type="checkbox"
                          checked={settings.profileHint !== false}
                          onChange={(e) => updateSettings({ profileHint: e.target.checked })}
                          className="toggle"
                        />
                      </label>

                      <label className="flex items-center justify-between">
                        <div>
                          <div className="font-medium">{t('st.appIcons')}</div>
                          <div className="text-sm text-text-muted">{t('st.appIconsDesc')}</div>
                        </div>
                        <input
                          type="checkbox"
                          checked={settings.showAppIcons}
                          onChange={(e) => updateSettings({ showAppIcons: e.target.checked })}
                          className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'profiles' && (
                <div className="space-y-4">
                  <p className="text-sm text-text-muted">{t('st.profilesDesc2')}</p>
                  <ProfileManager embedded />
                </div>
              )}

              {activeTab === 'shortcuts' && <ShortcutsSettings />}

              {activeTab === 'extensions' && <Extensions onClose={onClose} />}

              {activeTab === 'passwords' && (
                <div className="space-y-8">
                  <PasswordVault />
                  {/* KeePassXC : même sujet (d'où viennent les identifiants), même onglet. */}
                  <section className="space-y-4 border-t border-border pt-6">
                    <div>
                      <h3 className="text-lg font-semibold">KeePassXC</h3>
                      <p className="text-sm text-text-muted">{t('st.keepassDesc')}</p>
                    </div>
                    <KeepassSettings />
                  </section>
                </div>
              )}

              {activeTab === 'security' && (
                <div className="space-y-4">
                  <SecuritySettings />
                  <PanicSettings />
                </div>
              )}

              {activeTab === 'rules' && <RulesSettings />}
              {activeTab === 'backup' && <BackupSettings />}

              {activeTab === 'privacy' && (
                <div className="space-y-6">
                  <SitePermissions />

                  <HistorySettings />

                  <ShieldSettings />

                  <div className="card">
                    <div className="flex items-center gap-2 mb-2">
                      <Ban size={18} className="text-accent-primary" />
                      <h4 className="font-semibold">{t('st.adblockTitle')}</h4>
                    </div>
                    <p className="text-sm text-text-muted mb-4">{t('st.adblockDesc')}</p>
                    <label className="flex items-center justify-between">
                      <div>
                        <div className="font-medium">{t('st.adblockEnable')}</div>
                        <div className="text-sm text-text-muted">{t('st.adblockEnableDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.adblock !== false}
                        onChange={(e) => updateSettings({ adblock: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                    {settings.adblock !== false && (
                      <div className="mt-4 pt-4 border-t border-border">
                        <div className="flex items-center justify-between gap-4">
                          <div>
                            <div className="font-medium">{t('st.adblockLevel')}</div>
                            <div className="text-sm text-text-muted">{t('st.adblockLevelDesc')}</div>
                          </div>
                          <select
                            value={adblockLevel}
                            onChange={(e) => changeAdblockLevel(e.target.value)}
                            className="input max-w-[15rem]"
                          >
                            <option value="standard">{t('st.adblock.level.standard')}</option>
                            <option value="complet">{t('st.adblock.level.complet')}</option>
                          </select>
                        </div>
                        <p className="text-xs text-text-muted mt-3">{t('st.adblockLevelHint')}</p>
                      </div>
                    )}
                    <p className="text-xs text-text-muted mt-3">{t('st.adblockHint')}</p>
                  </div>

                  {/* Réseau privé : Tor, VPN intégré ou proxy personnalisé (remplace
                      l'ancien champ « Proxy / VPN » global, toujours accessible
                      via « Proxy… »). */}
                  <PrivateNetworkSettings />

                </div>
              )}

              {activeTab === 'browsing' && (
                <div className="space-y-6">
                  <DefaultZoomCard settings={settings} updateSettings={updateSettings} t={t} />
                  <div className="card">
                    <h4 className="font-semibold mb-1">{t('st.nav.pages')}</h4>
                    <p className="text-sm text-text-muted mb-4">{t('st.nav.pagesDesc')}</p>
                    <label className="flex items-center justify-between mb-3">
                      <div>
                        <div className="font-medium">{t('st.linkStatus')}</div>
                        <div className="text-sm text-text-muted">{t('st.linkStatusDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.linkStatus !== false}
                        onChange={(e) => updateSettings({ linkStatus: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                    <label className="flex items-center justify-between mb-3">
                      <div>
                        <div className="font-medium">{t('st.pageScrollbar')}</div>
                        <div className="text-sm text-text-muted">{t('st.pageScrollbarDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.pageScrollbar !== false}
                        onChange={(e) => updateSettings({ pageScrollbar: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                    <label className="flex items-center justify-between mb-3">
                      <div>
                        <div className="font-medium">{t('st.nativeCtxMenu')}</div>
                        <div className="text-sm text-text-muted">{t('st.nativeCtxMenuDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.nativeContextMenu === true}
                        onChange={(e) => updateSettings({ nativeContextMenu: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                  </div>
                  <div className="card">
                    <h4 className="font-semibold mb-1">{t('st.nav.mouse')}</h4>
                    <p className="text-sm text-text-muted mb-4">{t('st.nav.mouseDesc')}</p>
                    <label className="flex items-center justify-between mb-3">
                      <div>
                        <div className="font-medium">{t('st.autoScroll')}</div>
                        <div className="text-sm text-text-muted">{t('st.autoScrollDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.autoScroll !== false}
                        onChange={(e) => updateSettings({ autoScroll: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                    <label className="flex items-center justify-between mb-3">
                      <div>
                        <div className="font-medium">{t('st.mouseNav')}</div>
                        <div className="text-sm text-text-muted">{t('st.mouseNavDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.mouseNav !== false}
                        onChange={(e) => updateSettings({ mouseNav: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                  </div>
                  <div className="card">
                    <h4 className="font-semibold mb-1">{t('st.nav.media')}</h4>
                    <p className="text-sm text-text-muted mb-4">{t('st.nav.mediaDesc')}</p>
                    <label className="flex items-center justify-between mb-3">
                      <div>
                        <div className="font-medium">{t('st.autoPip')}</div>
                        <div className="text-sm text-text-muted">{t('st.autoPipDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.autoPictureInPicture !== false}
                        onChange={(e) => updateSettings({ autoPictureInPicture: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                    <label className="flex items-center justify-between mb-3">
                      <div>
                        <div className="font-medium">{t('st.mediaKeys')}</div>
                        <div className="text-sm text-text-muted">{t('st.mediaKeysDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.globalMediaKeys === true}
                        onChange={(e) => updateSettings({ globalMediaKeys: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                  </div>
                  <div className="card">
                    <h4 className="font-semibold mb-2">{t('st.translateTitle')}</h4>
                    <p className="text-sm text-text-muted mb-4">{t('st.translateDesc')}</p>

                    <label className="block text-sm font-medium mb-1.5">
                      {t('st.translateLang')}
                    </label>
                    <select
                      value={settings.translateTarget || 'fr'}
                      onChange={(e) => updateSettings({ translateTarget: e.target.value })}
                      className="input max-w-xs mb-4"
                    >
                      {[
                        { v: 'fr', l: t('st.lang.fr') },
                        { v: 'en', l: t('st.lang.en') },
                        { v: 'es', l: t('st.lang.es') },
                        { v: 'de', l: t('st.lang.de') },
                        { v: 'it', l: t('st.lang.it') },
                        { v: 'pt', l: t('st.lang.pt') },
                        { v: 'ar', l: t('st.lang.ar') },
                        { v: 'zh-CN', l: t('st.lang.zh') },
                        { v: 'ru', l: t('st.lang.ru') },
                        { v: 'ja', l: t('st.lang.ja') },
                      ].map((o) => (
                        <option key={o.v} value={o.v}>
                          {o.l}
                        </option>
                      ))}
                    </select>

                    <label className="block text-sm font-medium mb-1.5">
                      {t('st.translateEngine')}
                    </label>
                    <div className="flex gap-3 mb-3">
                      {[
                        { v: 'google', l: 'Google', d: t('st.engineGoogleDesc') },
                        { v: 'libretranslate', l: 'LibreTranslate', d: t('st.engineLibreDesc') },
                      ].map((o) => (
                        <button
                          key={o.v}
                          onClick={() => updateSettings({ translateEngine: o.v })}
                          className={`flex-1 py-2.5 px-3 rounded-lg border-2 text-left transition-all ${
                            (settings.translateEngine || 'google') === o.v
                              ? 'border-accent-primary bg-accent-primary/10'
                              : 'border-border hover:border-accent-primary/50'
                          }`}
                        >
                          <div className="font-medium text-sm">{o.l}</div>
                          <div className="text-xs text-text-muted">{o.d}</div>
                        </button>
                      ))}
                    </div>

                    {settings.translateEngine === 'libretranslate' && (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={settings.libreTranslateUrl || ''}
                          onChange={(e) => updateSettings({ libreTranslateUrl: e.target.value })}
                          placeholder={t('st.libreUrlPlaceholder')}
                          className="input"
                        />
                        <input
                          type="password"
                          value={settings.libreTranslateApiKey || ''}
                          onChange={(e) => updateSettings({ libreTranslateApiKey: e.target.value })}
                          placeholder={t('st.libreKeyPlaceholder')}
                          className="input"
                        />
                        <p className="text-xs text-text-muted">{t('st.libreHint')}</p>
                      </div>
                    )}
                    {settings.translateEngine !== 'libretranslate' && (
                      <p className="text-xs text-text-muted">{t('st.googleHint')}</p>
                    )}
                    <label className="flex items-center justify-between gap-4 mt-4 pt-4 border-t border-border">
                      <div>
                        <div className="font-medium">{t('st.translateOffer')}</div>
                        <div className="text-sm text-text-muted">{t('st.translateOfferDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.translateOffer === true}
                        onChange={(e) => updateSettings({ translateOffer: e.target.checked })}
                        className="w-12 h-6 flex-shrink-0 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                    <p className="text-xs text-text-muted mt-2">{t('st.translatePageHint')}</p>
                    {[
                      { key: 'translateAlways', label: t('st.translateAlways'), fmt: (v) => (TRANSLATE_LANG_KEYS[v] ? t(TRANSLATE_LANG_KEYS[v]) : v) },
                      { key: 'translateNever', label: t('st.translateNever'), fmt: (v) => v },
                    ].map(({ key, label, fmt }) =>
                      (settings[key] || []).length ? (
                        <div key={key} className="mt-3">
                          <div className="text-sm font-medium mb-1.5">{label}</div>
                          <div className="flex flex-wrap gap-1.5">
                            {(settings[key] || []).map((v) => (
                              <span key={v} className="inline-flex items-center gap-1 rounded-full border border-border bg-bg-primary pl-2.5 pr-1 py-0.5 text-xs">
                                {fmt(v)}
                                <button
                                  onClick={() => updateSettings({ [key]: (settings[key] || []).filter((x) => x !== v) })}
                                  className="rounded-full px-1 text-text-muted hover:text-error"
                                  title={t('st.translateRemove')}
                                >
                                  ×
                                </button>
                              </span>
                            ))}
                          </div>
                        </div>
                      ) : null
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'notifications' && (
                <div className="space-y-6">
                  <div className="card">
                    <h4 className="font-semibold mb-4">{t('tb.notifications')}</h4>
                    <label className="flex items-center justify-between">
                      <div>
                        <div className="font-medium">{t('st.notifSystem')}</div>
                        <div className="text-sm text-text-muted">{t('st.notifSystemDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.notifications}
                        onChange={(e) => updateSettings({ notifications: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                  </div>
                  <div className="card">
                    <h4 className="font-semibold mb-4">{t('tb.dnd')}</h4>
                    <label className="flex items-center justify-between mb-3">
                      <div>
                        <div className="font-medium">{t('st.dndNow')}</div>
                        <div className="text-sm text-text-muted">{t('st.dndNowDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.dnd === true}
                        onChange={(e) => updateSettings({ dnd: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                    <label className="flex items-center justify-between mb-3">
                      <div>
                        <div className="font-medium">{t('st.quietHours')}</div>
                        <div className="text-sm text-text-muted">{t('st.quietHoursDesc')}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.quietHoursEnabled === true}
                        onChange={(e) => updateSettings({ quietHoursEnabled: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6"
                      />
                    </label>
                    {settings.quietHoursEnabled && (
                      <div className="flex items-center gap-3">
                        <label className="text-sm text-text-secondary">{t('st.from')}</label>
                        <input
                          type="time"
                          value={settings.quietStart || '22:00'}
                          onChange={(e) => updateSettings({ quietStart: e.target.value })}
                          className="input max-w-[130px]"
                        />
                        <label className="text-sm text-text-secondary">{t('st.to')}</label>
                        <input
                          type="time"
                          value={settings.quietEnd || '07:00'}
                          onChange={(e) => updateSettings({ quietEnd: e.target.value })}
                          className="input max-w-[130px]"
                        />
                      </div>
                    )}
                  </div>
                  <SoundPicker
                    title={t('st.notifSound')}
                    description={t('st.notifSoundDesc')}
                    name={settings.notificationSoundName}
                    data={settings.notificationSound}
                    volume={settings.soundVolume ?? 80}
                    allowNone
                    onChange={({ name, data }) =>
                      updateSettings({ notificationSoundName: name, notificationSound: data })
                    }
                  />
                  <SoundPicker
                    title={t('st.focusWorkSound')}
                    description={t('st.focusWorkSoundDesc')}
                    name={settings.focusWorkSoundName}
                    data={settings.focusWorkSound}
                    volume={settings.soundVolume ?? 80}
                    noneLabel={t('st.noSound')}
                    onChange={({ name, data }) =>
                      updateSettings({ focusWorkSoundName: name, focusWorkSound: data })
                    }
                  />
                  <SoundPicker
                    title={t('st.focusBreakSound')}
                    description={t('st.focusBreakSoundDesc')}
                    name={settings.focusBreakSoundName}
                    data={settings.focusBreakSound}
                    volume={settings.soundVolume ?? 80}
                    noneLabel={t('st.noSound')}
                    onChange={({ name, data }) =>
                      updateSettings({ focusBreakSoundName: name, focusBreakSound: data })
                    }
                  />
                  <div className="card">
                    <div className="flex items-center justify-between mb-1">
                      <h4 className="font-semibold">{t('st.soundVolume')}</h4>
                      <span className="text-sm text-text-muted tabular-nums">
                        {settings.soundVolume ?? 80}%
                      </span>
                    </div>
                    <p className="text-sm text-text-muted mb-4">{t('st.soundVolumeDesc')}</p>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="5"
                        value={settings.soundVolume ?? 80}
                        onChange={(e) => updateSettings({ soundVolume: Number(e.target.value) })}
                        className="flex-1 accent-accent-primary"
                      />
                      <button
                        onClick={() =>
                          playSound(
                            resolveSoundUrl(
                              settings.notificationSoundName,
                              settings.notificationSound,
                            ) || getBuiltinSound('Pop'),
                            settings.soundVolume ?? 80,
                          )
                        }
                        className="btn btn-secondary btn-sm"
                      >
                        {t('st.testSound')}
                      </button>
                    </div>
                  </div>
                  <div className="card">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="font-semibold">{t('st.focusSoundEnabled')}</h4>
                        <p className="text-sm text-text-muted">{t('st.focusSoundEnabledDesc')}</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.focusSoundEnabled !== false}
                        onChange={(e) => updateSettings({ focusSoundEnabled: e.target.checked })}
                        className="w-12 h-6 bg-bg-hover rounded-full relative cursor-pointer appearance-none checked:bg-accent-primary transition-colors after:content-[''] after:absolute after:top-1 after:left-1 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform checked:after:translate-x-6 flex-shrink-0"
                      />
                    </div>
                  </div>
                  <div className="card">
                    <h4 className="font-semibold mb-4">{t('st.notifCenter')}</h4>
                    <p className="text-sm text-text-muted">{t('st.notifCenterDesc')}</p>
                  </div>
                </div>
              )}

              {activeTab === 'voice' && <VoiceSettings />}
              {activeTab === 'health' && <HealthCenter />}
              {activeTab === 'storage' && <StorageSettings />}
              {activeTab === 'assistant' && <AssistantSettings />}

              {activeTab === 'diagnostics' && <Diagnostics />}

              {activeTab === 'about' && (
                <div className="space-y-6">
                  <div className="card text-center">
                    <OrbitLogo size={80} className="mx-auto mb-4 drop-shadow-lg" />
                    <h2 className="text-2xl font-bold mb-2">Orbit</h2>
                    <p className="text-text-muted mb-1">
                      {t('about.version', { version: appVersion || '—' })}
                    </p>
                    <p className="text-sm text-text-muted mb-6">{t('about.tagline')}</p>
                    <div className="flex gap-3 justify-center flex-wrap">
                      <button
                        onClick={() =>
                          window.open('https://github.com/Clarco-Mada-digital/orbit', '_blank')
                        }
                        className="btn btn-secondary btn-sm"
                      >
                        {t('about.github')}
                      </button>
                      <button
                        onClick={() =>
                          window.open(
                            'https://github.com/Clarco-Mada-digital/orbit/releases',
                            '_blank',
                          )
                        }
                        className="btn btn-secondary btn-sm"
                      >
                        {t('about.releaseNotes')}
                      </button>
                      <button
                        onClick={checkUpdate}
                        disabled={checking}
                        className="btn btn-secondary btn-sm"
                      >
                        {checking ? t('about.checking') : t('about.checkUpdates')}
                      </button>
                    </div>
                    {updateMsg && <p className="text-xs text-text-muted mt-3">{updateMsg}</p>}
                  </div>

                  <div className="card">
                    <h4 className="font-semibold mb-2">{t('about.engine')}</h4>
                    <p className="text-sm text-text-muted mb-3">{t('about.engineDesc')}</p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
                      {[
                        ['Chromium', engine?.chrome],
                        ['Electron', engine?.electron],
                        ['V8 (JavaScript)', engine?.v8],
                        ['Node.js', engine?.node],
                      ].map(([name, version]) => (
                        <div key={name} className="rounded-lg border border-border bg-bg-primary p-2">
                          <div className="text-xs text-text-muted">{name}</div>
                          <div className="font-mono text-xs break-all select-text">
                            {version || '—'}
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-text-muted mt-3">{t('about.engineUpdate')}</p>
                    <div className="flex gap-3 flex-wrap mt-3">
                      <button
                        onClick={() => window.open('https://caniuse.com/', '_blank')}
                        className="btn btn-secondary btn-sm"
                      >
                        {t('about.engineCaniuse', {
                          version: (engine?.chrome || '').split('.')[0] || '?',
                        })}
                      </button>
                      <button
                        onClick={() =>
                          window.open('https://developer.chrome.com/release-notes', '_blank')
                        }
                        className="btn btn-secondary btn-sm"
                      >
                        {t('about.engineNews')}
                      </button>
                    </div>
                  </div>

                  {/* Ce qui a changé, à côté du numéro de version et du bouton
                      de mise à jour : les trois répondent à la même question. */}
                  <ReleaseNotes version={appVersion} />

                  <div className="card">
                    <h4 className="font-semibold mb-3">{t('about.features')}</h4>
                    <div className="text-sm text-text-muted grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5">
                      <p>🎯 Profils multiples & sessions isolées</p>
                      <p>👥 Conteneurs multi-comptes</p>
                      <p>🖥️ Écran partagé & espaces de travail</p>
                      <p>🪟 Fenêtre détachée</p>
                      <p>🔎 Recherche dans la page & zoom par app</p>
                      <p>🔐 Verrouillage (global, profil, auto)</p>
                      <p>💾 Sauvegarde chiffrée</p>
                      <p>🎬 Téléchargement vidéo/audio</p>
                      <p>🛡️ Bloqueur de pub & KeePassXC</p>
                      <p>🔄 Mises à jour automatiques</p>
                    </div>
                  </div>

                  <div className="card">
                    <h4 className="font-semibold mb-2">{t('about.tech')}</h4>
                    <div className="text-sm text-text-muted space-y-1">
                      <p>• Electron + React + Vite</p>
                      <p>• TailwindCSS + Zustand</p>
                      <p>• &lt;webview&gt; avec sessions isolées par profil</p>
                    </div>
                  </div>

                  <div className="card">
                    <h4 className="font-semibold mb-2">{t('st.license')}</h4>
                    <p className="text-sm text-text-muted">{t('st.licenseText')}</p>
                  </div>

                  <ResetSettingsCard />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

    </>
  );
}

// Zoom par défaut : appliqué à toute app, page volante ou fenêtre qui n'a pas
// son propre zoom (voir src/lib/pageZoom.js).
function DefaultZoomCard({ settings, updateSettings, t }) {
  const apps = useStore((s) => s.apps);
  const updateApp = useStore((s) => s.updateApp);
  const current = defaultZoomOf(settings);
  const custom = apps.filter(hasOwnZoom);
  const choices = DEFAULT_ZOOM_CHOICES.includes(current)
    ? DEFAULT_ZOOM_CHOICES
    : [...DEFAULT_ZOOM_CHOICES, current].sort((a, b) => a - b);
  return (
    <div className="card">
      <h4 className="font-semibold mb-1">{t('st.nav.zoom')}</h4>
      <p className="text-sm text-text-muted mb-4">{t('st.nav.zoomDesc')}</p>
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={String(current)}
          onChange={(e) => updateSettings({ defaultZoom: Number(e.target.value) })}
          className="input w-32"
          aria-label={t('st.nav.zoom')}
        >
          {choices.map((value) => (
            <option key={value} value={String(value)}>
              {Math.round(value * 100)} %
            </option>
          ))}
        </select>
        {custom.length > 0 && (
          <>
            <span className="text-sm text-text-muted">{t('st.nav.zoomCustom', { count: custom.length })}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => custom.forEach((app) => updateApp(app.id, { zoom: null }))}
            >
              {t('st.nav.zoomResetAll')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
