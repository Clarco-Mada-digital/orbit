// ---------------------------------------------------------------------------
// Pop-ups qui ont besoin de leur `window.opener` — MODULE PUR.
//
// « Se connecter avec Google / Facebook / Apple… » ouvre une fenêtre, l'usager
// s'y connecte, puis cette fenêtre RENVOIE le résultat à la page qui l'a
// ouverte (`window.opener.postMessage`, ou la page surveille la pop-up). Si
// Orbit refuse la fenêtre d'Electron pour la reconstruire à sa façon (habillage
// Orbit, aperçu de lien, navigateur externe), le lien entre les deux pages est
// perdu : la connexion réussit dans la pop-up mais la page d'origine n'apprend
// jamais rien. Ces fenêtres-là doivent rester de vraies fenêtres Electron.
// ---------------------------------------------------------------------------

// Fournisseurs d'identité courants (l'hôte ou un de ses sous-domaines).
const AUTH_HOSTS = [
  'accounts.google.com',
  'accounts.youtube.com',
  'facebook.com',
  'appleid.apple.com',
  'login.microsoftonline.com',
  'login.live.com',
  'github.com/login',
  'api.twitter.com/oauth',
  'twitter.com/i/oauth2',
  'x.com/i/oauth2',
  'discord.com/oauth2',
  'discord.com/api/oauth2',
  'auth0.com',
  'okta.com',
  'linkedin.com/oauth',
  'id.atlassian.com',
  'slack.com/oauth',
  'oauth.vk.com',
  'line.me/oauth2',
  'clerk.accounts.dev',
];

const AUTH_PATH = /(^|\/)(oauth2?|o\/oauth2|signin|sign-in|sign_in|login|log-in|sso|saml2?|authorize|auth)(\/|$|\?|\.)/i;
const AUTH_QUERY = /[?&](client_id|redirect_uri|response_type|openid\.)/i;

function hostMatches(host, entry) {
  return host === entry || host.endsWith(`.${entry}`);
}

// Vrai si l'URL ressemble à une étape de connexion (fournisseur connu, ou
// paramètres/chemin OAuth caractéristiques).
export function isAuthPopupUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const host = u.hostname.toLowerCase();
  for (const entry of AUTH_HOSTS) {
    if (entry.includes('/')) {
      const [h, ...rest] = entry.split('/');
      const p = `/${rest.join('/')}`;
      if (hostMatches(host, h) && u.pathname.toLowerCase().startsWith(p)) return true;
    } else if (hostMatches(host, entry)) {
      // facebook.com : seulement ses pages de connexion / dialogues OAuth,
      // pas un simple lien vers une page Facebook.
      if (entry === 'facebook.com') {
        if (/^\/(v[\d.]+\/)?dialog\/|^\/login/.test(u.pathname)) return true;
        continue;
      }
      return true;
    }
  }
  return AUTH_QUERY.test(u.search) || AUTH_PATH.test(u.pathname);
}

// La page a demandé une VRAIE fenêtre (window.open avec des dimensions →
// disposition « new-window »), ou l'URL est une étape de connexion : il faut
// garder `window.opener`, donc laisser Electron ouvrir la fenêtre lui-même.
export function popupNeedsOpener(url, disposition) {
  return disposition === 'new-window' || isAuthPopupUrl(url);
}
