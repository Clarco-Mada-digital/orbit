// ---------------------------------------------------------------------------
// « Y a-t-il quelque chose à télécharger sur cette page ? »
//
// La question est posée à deux endroits qui n'ont rien en commun : un script
// posé DANS la page (electron/media-button-preload.cjs, qui superpose le
// bouton sur la vidéo) et la barre d'Orbit (la pastille qui s'allume). Les
// deux doivent répondre pareil, sinon le bouton apparaît là où la pastille
// reste éteinte et personne n'y comprend rien.
//
// Module SANS DÉPENDANCE (ni DOM, ni Electron) : il juge sur des faits qu'on
// lui donne. Testé par test/mediaDetect.test.js.
// ---------------------------------------------------------------------------

// Sites dont yt-dlp sait extraire un média à partir de l'URL de la PAGE, même
// quand la vidéo n'est pas une balise <video> lisible (lecteurs chiffrés,
// flux découpés en fragments). Sur ceux-là on propose sans rien détecter.
//
// Liste volontairement courte : ce sont les cas où l'on est SÛR. Partout
// ailleurs, c'est la présence d'une vidéo jouable qui décide — yt-dlp gère
// des centaines de sites, mais promettre un téléchargement qui échoue est
// pire que ne rien proposer.
const KNOWN_HOSTS = [
  'youtube.com', 'youtu.be', 'music.youtube.com',
  'facebook.com', 'fb.watch',
  'instagram.com',
  'tiktok.com',
  'twitter.com', 'x.com',
  'vimeo.com',
  'dailymotion.com',
  'twitch.tv',
  'soundcloud.com',
  'bandcamp.com',
  'reddit.com',
  'bilibili.com',
  'odysee.com',
  'rumble.com',
  'arte.tv',
  'france.tv',
];

// Pages d'un site connu où il n'y a RIEN à télécharger : l'accueil, la
// connexion, les réglages. Proposer un bouton là est du bruit.
const BARREN_PATHS = /^\/(|login|signin|signup|register|settings|account|feed|explore|results|search|about|terms|privacy)\/?$/i;

export function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

// L'hôte fait-il partie des sites connus (lui ou un de ses sous-domaines) ?
export function isKnownMediaHost(url) {
  const host = hostOf(url);
  if (!host) return false;
  return KNOWN_HOSTS.some((known) => host === known || host.endsWith(`.${known}`));
}

// Une page de site connu qui porte vraisemblablement un média.
export function isKnownMediaPage(url) {
  if (!isKnownMediaHost(url)) return false;
  let pathname = '/';
  let search = '';
  try {
    const parsed = new URL(url);
    pathname = parsed.pathname || '/';
    search = parsed.search || '';
  } catch {
    return false;
  }
  // « youtube.com/results?search_query=… » n'est pas une vidéo, mais
  // « youtube.com/watch?v=… » oui : la query tranche quand le chemin est nu.
  if (BARREN_PATHS.test(pathname) && !/[?&]v=/.test(search)) return false;
  return true;
}

// Décision finale, pour une page et ce qu'on y a trouvé.
//
//   url       l'adresse de la page
//   videos    [{ durationSeconds, width, height, src }] — les <video> jouables
//
// Rend { offer, reason } : `offer` commande l'affichage, `reason` sert au
// journal et aux tests (c'est elle qui dit POURQUOI, et c'est ce qui se
// relit dans six mois).
export function shouldOfferMedia({ url = '', videos = [] } = {}) {
  if (!/^https?:/i.test(String(url))) {
    return { offer: false, reason: 'not-web' };
  }
  if (isKnownMediaPage(url)) return { offer: true, reason: 'known-host' };

  // Ailleurs : une vidéo assez longue et assez grande pour ne pas être une
  // décoration. Les fonds animés et les aperçus au survol sont muets, courts
  // et minuscules — proposer de les télécharger décrédibilise le bouton.
  const real = (Array.isArray(videos) ? videos : []).filter((video) => {
    const duration = Number(video?.durationSeconds);
    const width = Number(video?.width) || 0;
    const height = Number(video?.height) || 0;
    if (Number.isFinite(duration) && duration > 0 && duration < 8) return false;
    if (width > 0 && width < 200) return false;
    if (height > 0 && height < 150) return false;
    return true;
  });
  if (real.length) return { offer: true, reason: 'video-element' };
  return { offer: false, reason: 'nothing-found' };
}

// --- Où afficher la proposition ------------------------------------------
//
// Réglage `mediaButtonSurface` : 'both' | 'overlay' | 'topbar' | 'none'.
// Toute valeur inconnue (réglage d'une version future, fichier abîmé) vaut
// 'both' — le défaut, plutôt qu'une fonctionnalité muette sans explication.
export function surfaceFlags(setting) {
  switch (setting) {
    case 'none':
      return { overlay: false, topbar: false };
    case 'overlay':
      return { overlay: true, topbar: false };
    case 'topbar':
      return { overlay: false, topbar: true };
    case 'both':
    default:
      return { overlay: true, topbar: true };
  }
}

// --- QUELLE adresse télécharger pour une vidéo donnée ---------------------
//
// Le bouton posé sur la vidéo envoyait toujours l'adresse de la PAGE. Sur une
// page de vidéo (youtube.com/watch?v=…), c'est juste. Sur un FIL (accueil
// Facebook, X, Reddit, Instagram, accueil YouTube avec ses aperçus), la page
// est « facebook.com/ » : yt-dlp n'y trouve rien et le bouton échouait
// précisément là où l'on voit le plus de vidéos.
//
// On regarde donc d'abord les liens qui entourent CETTE vidéo (la publication
// qui la contient) : le premier qui ressemble à une page de vidéo l'emporte.
//
//   pageUrl   l'adresse de la page
//   links     adresses trouvées autour de la vidéo (lien parent, liens de la
//             publication, attribut « permalink »…), dans l'ordre de proximité
//   src       la source de la balise <video> (souvent blob:, inutilisable)
//
// Rend { url, reason }. Copie conforme dans electron/media-button-preload.cjs.
const VIDEO_LINK =
  /\/watch\/?\?(?:.*&)?v=|\/shorts\/[\w-]+|\/videos?\/[\w.-]+|\/reels?\/[\w-]+|\/status(?:es)?\/\d+|\/p\/[\w-]+|\/comments\/\w+|\/share\/[vr]\/\w+|\/clip\/[\w-]+|\/embed\/[\w-]+/i;

export function isVideoLink(value) {
  try {
    const parsed = new URL(value);
    if (!/^https?:$/.test(parsed.protocol)) return false;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be' || host === 'fb.watch') return parsed.pathname.length > 1;
    // Vimeo : l'identifiant de la vidéo EST le chemin.
    if ((host === 'vimeo.com' || host.endsWith('.vimeo.com')) && /^\/\d+\/?$/.test(parsed.pathname)) return true;
    return VIDEO_LINK.test(`${parsed.pathname}${parsed.search}`);
  } catch {
    return false;
  }
}

// Même site, approximé par les deux derniers éléments de l'hôte
// (« m.facebook.com » et « www.facebook.com » vont ensemble). Une page ne doit
// pas pouvoir, par un lien posé autour de sa vidéo, faire télécharger une
// vidéo d'un AUTRE site avec les cookies de l'utilisateur pour ce site-là.
const siteOf = (host) => host.toLowerCase().split('.').slice(-2).join('.');
const SHORT_HOSTS = { 'youtu.be': 'youtube.com', 'fb.watch': 'facebook.com' };
export function sameMediaSite(pageUrl, linkUrl) {
  try {
    const a = siteOf(new URL(pageUrl).hostname);
    const host = new URL(linkUrl).hostname.toLowerCase().replace(/^www\./, '');
    return siteOf(SHORT_HOSTS[host] || host) === a;
  } catch {
    return false;
  }
}

export function mediaTargetUrl({ pageUrl = '', links = [], src = '' } = {}) {
  const absolute = (value) => {
    try {
      return new URL(value, pageUrl).href;
    } catch {
      return '';
    }
  };
  for (const link of Array.isArray(links) ? links : []) {
    const href = absolute(link);
    if (href && isVideoLink(href) && sameMediaSite(pageUrl, href)) return { url: href, reason: 'post-link' };
  }
  if (isKnownMediaPage(pageUrl)) return { url: pageUrl, reason: 'page' };
  const direct = absolute(src);
  if (/^https?:/i.test(direct)) return { url: direct, reason: 'video-src' };
  return { url: pageUrl, reason: 'page-fallback' };
}

// --- QUEL MOTEUR pour une demande « vidéo / audio » -------------------------
//
// Trois portes mènent à un téléchargement de vidéo : la pastille posée sur la
// vidéo, le clic droit, et la barre d'Orbit. Elles passent toutes par CETTE
// décision (electron/main.js → downloadVideoRequest), pour qu'une même vidéo
// se télécharge de la même façon quelle que soit la porte.
//
//   engine 'media'   → yt-dlp, à partir d'une PAGE (publication, page de
//                      vidéo d'un site connu) ou d'un flux découpé (.m3u8…) ;
//   engine 'file'    → moteur accéléré d'Orbit (le même que « Télécharger le
//                      lien… ») : un fichier vidéo direct, avec les cookies
//                      et le Referer de la page ;
//   engine 'browser' → téléchargement du navigateur : une vidéo fabriquée
//                      par la page (blob:) que seule la page sait lire.
//
//   mode          'video' | 'audio'
//   pageUrl       adresse de la page
//   links, src    comme pour mediaTargetUrl
//   blobReadable  la source blob: est-elle un vrai fichier (lisible), et non
//                 un flux MediaSource (que seul yt-dlp, par la page, peut tirer) ?
const STREAM_MANIFEST = /\.(m3u8|mpd)(?:$|[?#])/i;

export function mediaDownloadPlan({ mode = 'video', pageUrl = '', links = [], src = '', blobReadable = false } = {}) {
  const target = mediaTargetUrl({ pageUrl, links, src });
  if (target.reason === 'post-link' || target.reason === 'page') {
    return { engine: 'media', url: target.url, reason: target.reason };
  }
  if (target.reason === 'video-src') {
    // L'audio seul demande une extraction ; un flux découpé, un assemblage.
    if (mode === 'audio' || STREAM_MANIFEST.test(target.url)) {
      return { engine: 'media', url: target.url, reason: 'video-src' };
    }
    return { engine: 'file', url: target.url, reason: 'video-src' };
  }
  if (mode === 'video' && /^blob:/i.test(String(src)) && blobReadable) {
    return { engine: 'browser', url: String(src), reason: 'blob' };
  }
  return { engine: 'media', url: pageUrl, reason: 'page-fallback' };
}
