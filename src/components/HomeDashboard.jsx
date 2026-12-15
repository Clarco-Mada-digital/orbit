import { useEffect, useMemo, useState } from 'react';
import { Search, Settings2, Plus, CloudSun, Clock3, LayoutGrid } from 'lucide-react';
import { useStore } from '../stores/useStore';
import AppIcon from './AppIcon';
import { useT, resolveLang } from '../lib/i18n';
import { isMac } from '../lib/shortcuts';
import { normalizeHome, resolveBackground, backgroundStyle, greetingKey } from '../lib/home';
import { describeWeather, readWeatherCache, fetchWeather } from '../lib/weather';
import { migrateThemeSetting, resolveTheme } from '../lib/themes';
import { orbitLayout, overflowApps } from '../lib/orbitLayout';
import { homeAppsLayout, homeBackgroundCss, themeBackgroundApplies } from '../lib/themeHome';

// ---------------------------------------------------------------------------
// Page d'accueil d'un profil : ce qui remplace l'écran noir quand aucune app
// n'est ouverte. Trois idées, et rien de plus :
//   • un FOND personnalisable (dégradé prêt à l'emploi ou image) qu'on laisse
//     respirer — d'où les widgets volontairement rares ;
//   • le CHAMP D'ALT+K directement sur la page (ouvrir la palette au clic ou
//     au clavier), pour ne pas avoir à se souvenir du raccourci ;
//   • quelques PETITS widgets utiles : heure/date, météo (si une ville est
//     réglée) et un accès rapide aux apps du profil.
// Tout est en blanc sur fond sombre : le fond reste une image, on ne peut pas
// faire dépendre la lisibilité du thème clair/sombre.
// ---------------------------------------------------------------------------

// Carte de verre commune aux widgets — discrète, pour laisser voir le fond.
const CARD = 'rounded-2xl bg-white/10 border border-white/10 backdrop-blur-md';

export default function HomeDashboard({ apps = [], onOpenSearch, onOpenStore, onOpenSettings, onSelectApp }) {
  const t = useT();
  const settings = useStore((s) => s.settings);
  const profiles = useStore((s) => s.profiles);
  const activeProfile = useStore((s) => s.activeProfile);

  const profile = profiles.find((p) => p.id === activeProfile);
  const homeSettings = profile?.home || settings?.home;
  const home = useMemo(() => normalizeHome(homeSettings), [homeSettings]);
  const [deviceFolder, setDeviceFolder] = useState({ profileId: '', folderPath: '' });
  useEffect(() => {
    const profileId = profile?.id;
    const api = window.electronAPI?.homeBackground;
    let live = true;
    setDeviceFolder({ profileId: profileId || '', folderPath: '' });
    if (profileId && api?.getFolder) {
      api.getFolder(profileId).then((result) => {
        if (live && result?.success) setDeviceFolder({ profileId, folderPath: result.folderPath || '' });
      }).catch(() => {});
    }
    return () => { live = false; };
  }, [profile?.id]);
  const folderPath = deviceFolder.profileId === profile?.id ? deviceFolder.folderPath : '';
  const backgroundKey = `${profile?.id || ''}|${home.backgroundMode}|${folderPath}`;
  const [dynamicBackground, setDynamicBackground] = useState(null);
  const [backgroundError, setBackgroundError] = useState(null);

  // Les images d'un dossier restent locales à la machine. Le bureau est lu
  // via l'IPC protégé d'Orbit, et l'image du jour est mise en cache par le
  // processus principal. Chaque profil conserve son propre mode et calendrier.
  useEffect(() => {
    const mode = home.backgroundMode;
    const api = window.electronAPI?.homeBackground;
    if (!api || mode === 'preset' || mode === 'custom' || (mode === 'folder' && !folderPath)) return undefined;
    let live = true;
    let previousPath = '';
    let previousDesktopPath = '';
    let previousDesktopMtime = null;
    let previousDailyDay = '';
    const loadImage = async () => {
      try {
        let result;
        if (mode === 'folder') {
          result = await api.nextFolderImage({
            folderPath,
            previousPath,
            order: home.folderOrder,
          });
          if (result?.success) previousPath = result.filePath || '';
        } else if (mode === 'desktop') {
          result = await api.desktopImage({ previousPath: previousDesktopPath, previousMtime: previousDesktopMtime });
          if (result?.success) {
            previousDesktopPath = result.filePath || previousDesktopPath;
            previousDesktopMtime = result.mtime ?? previousDesktopMtime;
          }
        } else {
          result = await api.dailyImage(Intl.DateTimeFormat().resolvedOptions().locale, previousDailyDay);
          if (result?.success && result.day) previousDailyDay = result.day;
        }
        if (live && result?.success && result.imageUrl) {
          setDynamicBackground({ key: backgroundKey, imageUrl: result.imageUrl, credit: result.credit || '' });
          setBackgroundError(null);
        } else if (live && result?.success === false) {
          const key = mode === 'desktop'
            ? 'st.homeDesktopUnavailable'
            : mode === 'daily'
              ? 'st.homeDailyUnavailable'
              : result.error === 'folder-empty'
                ? 'st.homeFolderEmpty'
                : 'st.homeFolderReadError';
          setBackgroundError({ key: backgroundKey, message: key });
        }
      } catch {
        if (!live) return;
        const key = mode === 'desktop'
          ? 'st.homeDesktopUnavailable'
          : mode === 'daily'
            ? 'st.homeDailyUnavailable'
            : 'st.homeFolderReadError';
        setBackgroundError({ key: backgroundKey, message: key });
      }
    };
    loadImage();
    const interval = mode === 'desktop'
      ? 60_000
      : mode === 'daily'
        ? 30 * 60_000
        : home.rotateMinutes * 60_000;
    const timer = setInterval(loadImage, interval);
    return () => { live = false; clearInterval(timer); };
  }, [backgroundKey, home.backgroundMode, folderPath, home.folderOrder, home.rotateMinutes]);

  // Le thème peut décrire sa présentation de l'accueil : disposition des apps
  // et fond (champ `home`, voir src/lib/themeHome.js). L'ambiance ne compte
  // pas ici : l'accueil est toujours sombre, texte blanc.
  const customThemes = settings?.customThemes;
  const theme = useMemo(() => {
    const custom = customThemes || [];
    const { skin, mode } = migrateThemeSetting(settings || {}, custom);
    return resolveTheme(skin, mode, false, custom);
  }, [settings, customThemes]);
  const appsLayout = homeAppsLayout(theme);
  const fallbackBg = useMemo(
    () =>
      home.backgroundMode === 'preset' && !home.imageUrl && themeBackgroundApplies(homeSettings, theme)
        ? { kind: 'gradient', css: homeBackgroundCss(theme.home.background) }
        : resolveBackground(homeSettings),
    [homeSettings, theme, home.backgroundMode, home.imageUrl],
  );
  const bg = dynamicBackground?.key === backgroundKey
    ? { kind: 'image', imageUrl: dynamicBackground.imageUrl }
    : fallbackBg;

  // L'heure sert au message (« Bonjour » / « Bonsoir ») et à l'horloge.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(id);
  }, []);

  // Taille de police réglée par l'utilisateur : sur le fond d'écran on ne
  // reprend pas l'échelle de l'interface (elle est en rem, tout suivrait), on
  // l'applique en `px` — sinon l'accueil deviendrait démesuré en 120 %.
  const customPx = Number(settings?.fontSizePx);
  const basePx =
    settings?.fontSize === 'custom'
      ? Math.min(24, Math.max(10, Number.isFinite(customPx) && customPx > 0 ? customPx : 14))
      : ({ small: 12, medium: 14, large: 16, xlarge: 18 })[settings?.fontSize] ?? 14;
  const scale = (settings?.uiScale ?? 100) / 100;

  // Libellé du raccourci de recherche, adapté à la plateforme (Alt+K / ⌘K).
  const searchKeys = isMac() ? ['⌘', 'K'] : ['Alt', 'K'];

  const imageStyle =
    bg.kind === 'image'
      ? {
          ...backgroundStyle(bg),
          // Le flou laisse des bords nets : on agrandit légèrement pour les
          // repousser hors du cadre.
          filter: home.blur > 0 ? `blur(${home.blur}px)` : undefined,
          transform: home.blur > 0 ? 'scale(1.08)' : undefined,
        }
      : backgroundStyle(bg);

  return (
    <div className="absolute inset-0 overflow-hidden bg-[#07070c]">
      {/* Fond : image ou dégradé, puis voile sombre réglable (lisibilité) */}
      <div className="absolute inset-0" style={imageStyle} />
      {home.dim > 0 && (
        <div className="absolute inset-0" style={{ backgroundColor: `rgba(0,0,0,${home.dim / 100})` }} />
      )}
      {/* Léger halo en bas : l'accueil se détache du fond même sur une photo */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/10 via-transparent to-black/40" />
      {backgroundError?.key === backgroundKey ? (
        <div className="absolute bottom-3 left-3 z-10 max-w-[45vw] rounded-lg border border-white/10 bg-black/55 px-3 py-2 text-xs text-white/75 backdrop-blur">
          {t(backgroundError.message)}
        </div>
      ) : null}
      {dynamicBackground?.key === backgroundKey && dynamicBackground.credit ? (
        <a
          href="https://www.bing.com/"
          target="_blank"
          rel="noreferrer"
          className="absolute bottom-2 right-3 z-10 max-w-[45vw] truncate text-[10px] text-white/45 hover:text-white/80"
          title={dynamicBackground.credit}
        >
          {dynamicBackground.credit}
        </a>
      ) : null}

      <div
        className="relative h-full w-full flex flex-col items-center text-white overflow-y-auto"
        style={{ fontSize: basePx * scale }}
      >
        {/* Bandeau : profil courant à gauche, réglages de l'accueil à droite */}
        <div className="w-full max-w-4xl flex items-center justify-between gap-3 px-6 pt-6">
          <div className="flex items-center gap-2.5 rounded-full bg-white/10 border border-white/10 pl-2 pr-3.5 py-1.5 backdrop-blur-md">
            <span className="text-lg leading-none">{profile?.emoji || '🛰️'}</span>
            <span className="text-sm font-medium">{profile?.name || ''}</span>
          </div>
          <button
            onClick={onOpenSettings}
            className="flex items-center gap-2 h-9 px-3.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/10 backdrop-blur-md text-sm font-medium transition-colors"
            title={t('st.homeTitle')}
          >
            <Settings2 size={15} />
            <span className="hidden sm:inline">{t('home.customize')}</span>
          </button>
        </div>

        {/* Bloc central : aéré à dessein — on doit voir le fond d'écran */}
        <div className="w-full max-w-3xl flex-1 flex flex-col justify-center gap-6 px-6 py-10">
          <div className="text-center">
            <h1 className="text-3xl font-semibold drop-shadow-sm">
              {t(greetingKey(now))}
              {profile?.name ? <span className="text-white/60"> · {profile.name}</span> : null}
            </h1>
            <p className="text-sm text-white/55 mt-1.5">{t('home.subtitle')}</p>
          </div>

          {/* Le champ d'Alt+K, affiché directement sur la page */}
          <button
            onClick={onOpenSearch}
            className="group w-full flex items-center gap-3 h-14 px-5 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 backdrop-blur-md text-left shadow-2xl transition-colors"
          >
            <Search size={20} className="text-white/70 flex-shrink-0" />
            <span className="flex-1 min-w-0 truncate text-white/55">{t('home.searchPlaceholder')}</span>
            <span className="flex items-center gap-1 flex-shrink-0">
              {searchKeys.map((k, i) => (
                <span key={i} className="flex items-center gap-1">
                  {i > 0 && <span className="text-white/40 text-xs">+</span>}
                  <kbd className="px-1.5 py-0.5 rounded bg-white/10 border border-white/15 text-xs tabular-nums">
                    {k}
                  </kbd>
                </span>
              ))}
            </span>
          </button>

          {/* Widgets : l'essentiel, pas plus */}
          <div className="flex flex-wrap gap-3">
            {home.widgets.clock && <HomeClock now={now} />}
            {home.widgets.weather && <HomeWeather onConfigure={onOpenSettings} />}
            {home.widgets.apps && appsLayout !== 'dock' && (
              <HomeApps layout={appsLayout} apps={apps} onSelectApp={onSelectApp} onOpenStore={onOpenStore} />
            )}
          </div>
        </div>

        {/* Dock : les apps quittent les widgets pour une barre au bas de la
            page — la disposition qu'un thème choisit avec "apps": "dock". */}
        {home.widgets.apps && appsLayout === 'dock' && (
          <DockApps apps={apps} onSelectApp={onSelectApp} onOpenStore={onOpenStore} />
        )}
      </div>
    </div>
  );
}

// --- Heure + date ---------------------------------------------------------
function HomeClock({ now }) {
  const t = useT();
  const settings = useStore((s) => s.settings);
  const lang = resolveLang(settings?.language);
  const locale = lang === 'en' ? 'en-US' : 'fr-FR';
  const cfg = settings?.clock || {};

  const time = now.toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    ...(cfg.seconds ? { second: '2-digit' } : {}),
    hour12: cfg.format === '12',
  });
  const date = now.toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <div className={`${CARD} flex-1 min-w-[200px] px-4 py-3`}>
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-white/50 mb-1">
        <Clock3 size={12} /> {t('home.clock')}
      </div>
      <div className="text-2xl font-semibold tabular-nums leading-tight">{time}</div>
      <div className="text-xs text-white/60 capitalize truncate">{date}</div>
    </div>
  );
}

// --- Météo (uniquement si une ville est réglée) ---------------------------
function HomeWeather({ onConfigure }) {
  const t = useT();
  const cfg = useStore((s) => s.settings?.weather) || {};
  const city = (cfg.city || '').trim();
  const units = cfg.units;

  const [data, setData] = useState(() => (city ? readWeatherCache(city, units) : null));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!city) {
      setData(null);
      return undefined;
    }
    // Valeurs en cache : affichage immédiat, l'appel réseau rafraîchit ensuite.
    setData(readWeatherCache(city, units));
    setFailed(false);
    let alive = true;
    fetchWeather(city, units)
      .then((payload) => {
        if (alive) {
          setData(payload);
          setFailed(false);
        }
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [city, units]);

  // Sans ville : on invite à en choisir une plutôt que de cacher le widget
  // (sinon il semble cassé).
  if (!city) {
    return (
      <button onClick={onConfigure} className={`${CARD} flex-1 min-w-[200px] px-4 py-3 text-left hover:bg-white/15 transition-colors`}>
        <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-white/50 mb-1">
          <CloudSun size={12} /> {t('home.weather')}
        </div>
        <div className="text-sm text-white/60">{t('home.weatherSetCity')}</div>
      </button>
    );
  }

  const [emoji, label] = data ? describeWeather(data.current.weather_code) : ['🌡️', ''];
  return (
    <div className={`${CARD} flex-1 min-w-[200px] px-4 py-3`}>
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-white/50 mb-1">
        <CloudSun size={12} /> {t('home.weather')}
      </div>
      {failed && !data ? (
        <div className="text-sm text-white/60">{t('home.weatherError')}</div>
      ) : (
        <div className="flex items-center gap-3">
          <span className="text-2xl leading-none">{data ? emoji : '…'}</span>
          <div className="min-w-0">
            <div className="text-xl font-semibold tabular-nums leading-tight">
              {data ? `${Math.round(data.current.temperature_2m)}${data.tempUnit}` : '—'}
            </div>
            <div className="text-xs text-white/60 truncate">{data ? data.place : label}</div>
          </div>
        </div>
      )}
    </div>
  );
}

// --- Accès rapide aux apps du profil (+ boutique) -------------------------
//
// Deux dispositions, selon le thème. La rangée discrète est celle d'origine ;
// l'ORBITE est la signature du thème Tech — le seul endroit où un thème change
// la mise en page et non l'habillage (voir src/lib/orbitLayout.js).
function HomeApps({ layout, apps, onSelectApp, onOpenStore }) {
  const t = useT();

  if (layout === 'orbit' && apps.length > 0) {
    return <OrbitApps apps={apps} onSelectApp={onSelectApp} onOpenStore={onOpenStore} />;
  }
  if (layout === 'tiles' && apps.length > 0) {
    return <TileApps apps={apps} onSelectApp={onSelectApp} onOpenStore={onOpenStore} />;
  }

  // Six apps suffisent : au-delà, la page se remplit et le fond disparaît.
  const shown = apps.slice(0, 6);

  return (
    <div className={`${CARD} w-full px-4 py-3`}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-white/50">
          <LayoutGrid size={12} /> {t('home.apps')}
        </div>
        <button
          onClick={onOpenStore}
          className="text-xs text-white/60 hover:text-white transition-colors"
        >
          {t('home.browseStore')}
        </button>
      </div>

      {shown.length === 0 ? (
        <div className="flex items-center gap-3">
          <span className="text-sm text-white/60">{t('home.noApps')}</span>
          <button
            onClick={onOpenStore}
            className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-white/15 hover:bg-white/25 text-sm font-medium transition-colors"
          >
            <Plus size={14} /> {t('home.addApp')}
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2 flex-wrap">
          {shown.map((app) => (
            <button
              key={app.id}
              onClick={() => onSelectApp(app.id)}
              title={app.name}
              className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 border border-white/10 flex items-center justify-center transition-colors"
            >
              <AppIcon app={app} className="w-5 h-5 rounded" fallbackClassName="text-lg" />
            </button>
          ))}
          <button
            onClick={onOpenStore}
            title={t('sb.store')}
            className="w-10 h-10 rounded-xl bg-white/5 hover:bg-white/15 border border-dashed border-white/25 flex items-center justify-center transition-colors"
          >
            <Plus size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

// --- Les apps en orbite (thème Tech) --------------------------------------
//
// Les apps tournent autour d'un centre, et le nom de l'application prend son
// sens. Trois décisions qui ne vont pas de soi :
//
//   • le conteneur est CARRÉ (aspect-square) : sur un rectangle, un cercle
//     calculé en pourcentages devient une ellipse ;
//   • chaque pastille est décalée de la moitié de sa taille, sinon c'est son
//     COIN qui suit le cercle et non son centre — l'orbite paraît alors
//     déformée sans qu'on sache pourquoi ;
//   • les apps au-delà de l'orbite ne sont pas jetées : elles reviennent en
//     rangée sous le cercle.
function OrbitApps({ apps, onSelectApp, onOpenStore }) {
  const t = useT();
  const placed = orbitLayout(apps);
  const rest = overflowApps(apps);
  const animated = useStore((s) => s.settings.animationStyle !== 'none');

  return (
    <div className="w-full flex flex-col items-center">
      <div className="relative w-full max-w-[22rem] aspect-square">
        {/* Les orbites, dessinées : sans elles, les apps paraissent posées au
            hasard plutôt que tenues sur une trajectoire. */}
        <span
          aria-hidden="true"
          className="absolute rounded-full border border-white/15"
          style={{ inset: '17%' }}
        />
        {placed.some((p) => p.ring === 1) && (
          <span
            aria-hidden="true"
            className="absolute rounded-full border border-dashed border-white/10"
            style={{ inset: '4%' }}
          />
        )}

        {/* Le centre : l'accès à la boutique. C'est le seul geste qui n'est pas
            une app, et il a donc la place qui n'est pas sur une orbite. */}
        <button
          onClick={onOpenStore}
          title={t('sb.store')}
          aria-label={t('sb.store')}
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-14 h-14 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 backdrop-blur-md flex items-center justify-center transition-colors"
        >
          <Plus size={20} />
        </button>

        {placed.map(({ app, left, top, delay }) => (
          <button
            key={app.id}
            onClick={() => onSelectApp(app.id)}
            title={app.name}
            aria-label={app.name}
            className="absolute w-11 h-11 rounded-xl bg-white/10 hover:bg-white/25 border border-white/15 backdrop-blur-md flex items-center justify-center transition-all hover:scale-110"
            style={{
              left: `${left}%`,
              top: `${top}%`,
              // Le décalage qui centre la pastille SUR le cercle
              transform: 'translate(-50%, -50%)',
              animation: animated ? `fadeIn 0.35s ease-out ${delay}ms both` : undefined,
            }}
          >
            <AppIcon app={app} className="w-5 h-5 rounded" fallbackClassName="text-lg" />
          </button>
        ))}
      </div>

      {/* Débordement : au-delà de ce qu'un cercle peut porter lisiblement. */}
      {rest.length > 0 && (
        <div className="flex items-center justify-center gap-1.5 flex-wrap mt-1">
          {rest.map((app) => (
            <button
              key={app.id}
              onClick={() => onSelectApp(app.id)}
              title={app.name}
              className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 border border-white/10 flex items-center justify-center transition-colors"
            >
              <AppIcon app={app} className="w-4 h-4 rounded" fallbackClassName="text-base" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// --- Les apps en tuiles ("apps": "tiles") ---------------------------------
//
// De grandes tuiles avec le NOM de l'app : la rangée d'icônes demande de
// reconnaître chaque logo, la tuile se lit. Huit au plus (deux rangées de
// quatre) : au-delà, la page redevient une liste et on ne voit plus le fond.
function TileApps({ apps, onSelectApp, onOpenStore }) {
  const t = useT();
  const shown = apps.slice(0, 7);
  const animated = useStore((s) => s.settings.animationStyle !== 'none');
  return (
    <div className="w-full grid grid-cols-2 sm:grid-cols-4 gap-3">
      {shown.map((app, i) => (
        <button
          key={app.id}
          onClick={() => onSelectApp(app.id)}
          title={app.name}
          className={`${CARD} group flex flex-col items-center justify-center gap-2 h-24 px-2 hover:bg-white/20 hover:-translate-y-0.5 transition-all`}
          style={{ animation: animated ? `fadeIn 0.35s ease-out ${i * 50}ms both` : undefined }}
        >
          <span className="w-11 h-11 rounded-xl bg-white/10 border border-white/10 flex items-center justify-center group-hover:scale-110 transition-transform">
            <AppIcon app={app} className="w-6 h-6 rounded" fallbackClassName="text-xl" />
          </span>
          <span className="text-xs font-medium truncate max-w-full">{app.name}</span>
        </button>
      ))}
      <button
        onClick={onOpenStore}
        title={t('sb.store')}
        className="rounded-2xl border border-dashed border-white/25 bg-white/5 hover:bg-white/15 flex flex-col items-center justify-center gap-2 h-24 transition-colors"
      >
        <Plus size={20} />
        <span className="text-xs text-white/70">{t('home.browseStore')}</span>
      </button>
    </div>
  );
}

// --- Les apps dans un dock ("apps": "dock") --------------------------------
//
// Une barre au bas de l'accueil, les icônes grossissent sous le curseur et
// leurs voisines un peu moins : c'est cet effet de loupe qui fait un dock, pas
// la barre. Fait en CSS (groupe + survol), sans suivre la souris en JS.
function DockApps({ apps, onSelectApp, onOpenStore }) {
  const t = useT();
  const shown = apps.slice(0, 12);
  return (
    <div className="w-full flex justify-center px-6 pb-6">
      <div className={`${CARD} orbit-dock flex items-end gap-1.5 px-3 py-2.5 shadow-2xl`}>
        {shown.map((app) => (
          <button
            key={app.id}
            onClick={() => onSelectApp(app.id)}
            title={app.name}
            aria-label={app.name}
            className="orbit-dock__item relative w-12 h-12 rounded-2xl bg-white/10 border border-white/10 flex items-center justify-center"
          >
            <AppIcon app={app} className="w-7 h-7 rounded-lg" fallbackClassName="text-2xl" />
            <span className="orbit-dock__label">{app.name}</span>
          </button>
        ))}
        {shown.length > 0 && <span aria-hidden="true" className="self-stretch w-px mx-1 bg-white/15" />}
        <button
          onClick={onOpenStore}
          title={t('sb.store')}
          aria-label={t('sb.store')}
          className="orbit-dock__item relative w-12 h-12 rounded-2xl border border-dashed border-white/30 bg-white/5 flex items-center justify-center"
        >
          <Plus size={20} />
          <span className="orbit-dock__label">{t('sb.store')}</span>
        </button>
      </div>
    </div>
  );
}
