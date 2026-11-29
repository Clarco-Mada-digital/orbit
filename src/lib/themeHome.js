// ---------------------------------------------------------------------------
// Présentation de la page d'accueil DÉCRITE PAR LE THÈME (champ `home`).
//
// Un thème peut changer plus que ses couleurs et son décor : la façon dont
// l'accueil présente les apps, et le fond de l'accueil. Comme pour `decor`
// (voir ambient.js), il le DÉCRIT dans une liste fermée — jamais en code :
//
//   "home": {
//     "apps": "tiles",                       // row | orbit | tiles | dock
//     "background": {
//       "colors": ["#0b1524", "#1c3a5c"],     // 2 à 4 couleurs, dégradé linéaire
//       "angle": 160,                         // comme en CSS (180 = haut → bas)
//       "spots": [{ "color": "#8fd3ff55", "x": 0.2, "y": 0.1, "size": 0.7 }]
//     }
//   }
//
// Le texte de l'accueil est TOUJOURS blanc (il se pose aussi sur des photos) :
// un fond de thème doit donc rester assez sombre pour lui. On le mesure ici,
// et un fond trop clair est refusé avec le rapport obtenu.
//
// `home` est au premier niveau du fichier, pour la même raison que `decor` :
// les versions antérieures l'ignorent au lieu de refuser le thème.
//
// Module SANS DÉPENDANCE, testé par test/themeHome.test.js.
// ---------------------------------------------------------------------------
import { contrastRatio } from './themes.js';
import { wantsOrbit } from './orbitLayout.js';

export const HOME_APPS = ['row', 'orbit', 'tiles', 'dock'];

const HEX = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i;
const WHITE = '255 255 255';
// Même seuil que le texte courant d'un thème (WCAG AA).
export const HOME_MIN_CONTRAST = 4.5;

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const alphaOf = (hex) => (hex.length === 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1);

// Une tache posée sur le fond : on mesure la couleur RÉELLEMENT vue, c'est-à-dire
// la tache mélangée au fond sous elle (sa couleur pure, à 30 % d'opacité, peut
// être vive sans gêner la lecture).
function blend(top, bottom) {
  const a = alphaOf(top);
  const t = channels(top);
  const b = channels(bottom);
  return t.map((c, i) => Math.round(c * a + b[i] * (1 - a))).join(' ');
}

function inRange(value, min, max) {
  const n = Number(value);
  return typeof value !== 'boolean' && Number.isFinite(n) && n >= min && n <= max ? n : null;
}

function parseBackground(raw, errors) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push('home.background : objet { "colors": [...], "angle": 160 }');
    return null;
  }
  const colors = Array.isArray(raw.colors) ? raw.colors.map((c) => (typeof c === 'string' ? c.trim() : c)) : [];
  if (colors.length < 2 || colors.length > 4 || colors.some((c) => !HEX.test(c))) {
    errors.push('home.background.colors : 2 à 4 couleurs #RRGGBB (ou #RRGGBBAA)');
    return null;
  }
  const angle = raw.angle === undefined ? 160 : inRange(raw.angle, -360, 360);
  if (angle === null) errors.push('home.background.angle : nombre de -360 à 360');

  const bg = { colors: colors.map((c) => c.toLowerCase()), angle: angle ?? 160 };
  // Fond lisible : chaque couleur du dégradé, sans tenir compte de son
  // opacité (sous un dégradé, il n'y a que le noir de la fenêtre).
  for (const c of bg.colors) {
    const ratio = contrastRatio(WHITE, channels(c).join(' '));
    if (ratio < HOME_MIN_CONTRAST) {
      errors.push(
        `home.background.colors : « ${c} » est trop clair pour le texte blanc de l’accueil ` +
          `(${ratio.toFixed(1)}:1, il faut ${HOME_MIN_CONTRAST}:1)`
      );
    }
  }

  if (raw.spots !== undefined) {
    if (!Array.isArray(raw.spots) || raw.spots.length > 3) {
      errors.push('home.background.spots : liste de 3 taches au plus');
    } else {
      bg.spots = [];
      raw.spots.forEach((s, i) => {
        const where = `home.background.spots[${i}]`;
        const color = typeof s?.color === 'string' ? s.color.trim().toLowerCase() : '';
        const x = s?.x === undefined ? 0.5 : inRange(s.x, -0.5, 1.5);
        const y = s?.y === undefined ? 0.5 : inRange(s.y, -0.5, 1.5);
        const size = s?.size === undefined ? 0.6 : inRange(s.size, 0.05, 2);
        if (!HEX.test(color)) return errors.push(`${where}.color : #RRGGBB ou #RRGGBBAA`);
        if (x === null || y === null) return errors.push(`${where} : x et y de -0.5 à 1.5 (fraction de l’écran)`);
        if (size === null) return errors.push(`${where}.size : de 0.05 à 2 (fraction de l’écran)`);
        // Pire cas : la tache sur la couleur la plus claire du dégradé.
        for (const base of bg.colors) {
          const ratio = contrastRatio(WHITE, blend(color, base));
          if (ratio < HOME_MIN_CONTRAST) {
            errors.push(
              `${where}.color : trop lumineuse pour le texte blanc (${ratio.toFixed(1)}:1 sur ${base}) — ` +
                'baissez son opacité (#RRGGBBAA) ou assombrissez-la'
            );
            return undefined;
          }
        }
        bg.spots.push({ color, x, y, size });
        return undefined;
      });
    }
  }
  return bg;
}

// Rend { home, errors }. `home` vaut null si le thème n'en décrit pas.
export function parseHome(raw) {
  const errors = [];
  if (raw === undefined || raw === null) return { home: null, errors };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { home: null, errors: ['home : objet { "apps": "tiles", "background": {…} }'] };
  }
  const home = {};
  if (raw.apps !== undefined) {
    if (!HOME_APPS.includes(raw.apps)) errors.push(`home.apps : au choix ${HOME_APPS.join(', ')}`);
    else home.apps = raw.apps;
  }
  if (raw.background !== undefined) {
    const bg = parseBackground(raw.background, errors);
    if (bg) home.background = bg;
  }
  for (const key of Object.keys(raw)) {
    if (key !== 'apps' && key !== 'background') errors.push(`home.${key} : réglage inconnu (connus : apps, background)`);
  }
  if (errors.length) return { home: null, errors };
  return { home: Object.keys(home).length ? home : null, errors };
}

// Le fond du thème en CSS, prêt pour `background-image`.
export function homeBackgroundCss(bg) {
  if (!bg || !Array.isArray(bg.colors) || bg.colors.length < 2) return null;
  const linear = `linear-gradient(${bg.angle ?? 160}deg, ${bg.colors
    .map((c, i) => `${c} ${Math.round((i / (bg.colors.length - 1)) * 100)}%`)
    .join(', ')})`;
  const spots = (bg.spots || []).map(
    (s) =>
      `radial-gradient(${Math.round(s.size * 100)}vmax ${Math.round(s.size * 70)}vmax at ` +
      `${Math.round(s.x * 100)}% ${Math.round(s.y * 100)}%, ${s.color}, transparent 65%)`
  );
  return [...spots, linear].join(', ');
}

// Disposition des apps sur l'accueil pour ce thème. Tech garde son orbite ; un
// thème importé qui ne dit rien mais reprend la texture « grid » la reçoit
// aussi (règle historique, voir orbitLayout.js).
export function homeAppsLayout(theme) {
  const declared = theme?.home?.apps;
  if (HOME_APPS.includes(declared)) return declared;
  return wantsOrbit(theme) ? 'orbit' : 'row';
}

// Le fond qui s'applique vraiment : celui du thème, tant que l'utilisateur a
// gardé le fond PAR DÉFAUT (« accent ») et n'a pas mis d'image. Même arbitrage
// que pour la police et l'accent : la valeur d'origine laisse parler le thème,
// tout autre choix l'emporte.
export function themeBackgroundApplies(homeSettings, theme) {
  if (!theme?.home?.background) return false;
  const h = homeSettings || {};
  if (typeof h.imageUrl === 'string' && h.imageUrl) return false;
  return h.background === undefined || h.background === 'accent';
}
