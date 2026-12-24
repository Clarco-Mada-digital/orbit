# Créer une extension pour Orbit

Orbit charge de vraies extensions de navigateur. Si vous savez écrire une
extension Chrome, vous savez écrire une extension Orbit — à quelques
différences près, qui tiennent au moteur (Electron) et au fait qu'Orbit affiche
des **webviews** et non des onglets. Ce document dit ce qui marche, ce qui ne
marche pas, et comment publier.

---

## 1. Ce qu'est une extension Orbit

Une archive ZIP contenant un `manifest.json` **à la racine**, plus ses fichiers.

```
mon-extension.zip
├── manifest.json        ← à la racine, pas dans un sous-dossier
├── content.js
├── options.html         (facultatif)
├── options.js           (facultatif)
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

Le piège le plus fréquent : zipper **le dossier** au lieu de son contenu.
Orbit refuse alors l'archive avec « Le ZIP ne contient pas de manifest.json ».

Rien n'est chargé avant installation : une extension présente au catalogue est
un fichier inerte jusqu'à ce que l'utilisateur clique sur « Installer ».

---

## 2. Manifeste

### Exemple minimal qui fonctionne

```json
{
  "manifest_version": 3,
  "name": "Mon Extension",
  "version": "1.0.0",
  "description": "Ce qu'elle fait, en une phrase qui tient dans une carte.",
  "icons": {
    "16": "icons/icon16.png",
    "48": "icons/icon48.png",
    "128": "icons/icon128.png"
  },
  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["content.js"],
      "run_at": "document_idle",
      "all_frames": true
    }
  ],
  "options_ui": { "page": "options.html", "open_in_tab": true },
  "permissions": ["storage"],
  "host_permissions": []
}
```

### Champs lus par Orbit

| Champ | Usage dans Orbit |
| :--- | :--- |
| `name`, `version` | **Obligatoires.** Le nom identifie l'extension pour la mise à jour (le suivi se fait par nom, pas par identifiant : Electron dérive l'identifiant du dossier d'extraction, il change à chaque réinstallation). `version` décide si le magasin propose « Mettre à jour ». |
| `description` | Affichée dans le magasin et sur la page des extensions. |
| `icons` | La vraie icône de l'extension est affichée dans la liste et dans la barre. Sans elle, un pictogramme générique. |
| `options_ui.page` / `options_page` | Fait apparaître le bouton de réglages de l'extension dans Orbit. |
| `permissions`, `optional_permissions` | Servent aussi à produire les avertissements ci-dessous. |
| `orbit.app`, `orbit.permissions`, `orbit.contributes` | **Propre à Orbit** : une app complète dans le ZIP. Voir §5. |
| `orbit.nativeApp` | **Ancien**, propre à Orbit. Voir §5. |
| `orbit.minOrbitVersion` | Version minimale d'Orbit. Le magasin la respecte : sur une version plus ancienne, l'extension est affichée avec « Nécessite Orbit X.Y.Z » et ne s'installe pas. |
| `orbit.launcher` | **Propre à Orbit.** Identifiant d'action (lettres, chiffres, `-`, `_`, 64 caractères max). Pour une extension SANS panneau (`default_popup`) : un clic sur son icône dans la barre d'Orbit envoie cette action à la page affichée (voir §3, « Parler avec Orbit »). C'est ce qui remplace un bouton flottant posé sur chaque site. |
| `orbit.sharedSettings` | **Propre à Orbit.** `true` : les réglages enregistrés par la page d'options (`chrome.storage.local`) sont recopiés dans **toutes** les sessions (chaque app a la sienne). Sans ça, un réglage fait depuis une app ne vaudrait que pour elle. |

### Versionner correctement

La version compte : le magasin compare celle du catalogue à celle installée.
Publier un correctif **sans incrémenter la version** laisse tout le monde sur
l'ancienne — le magasin considère la version installée comme à jour. La
publication vérifie que les archives suivent les sources
(`npm run export:extensions -- --check`), mais personne ne peut deviner à votre
place qu'il fallait passer en `1.0.1`.

---

## 3. Ce qui marche, ce qui ne marche pas

Orbit s'appuie sur le support natif d'Electron (`session.loadExtension`), qui
ne couvre pas tout Chrome.

### Fiable

- **Scripts de contenu** (`content_scripts`) — le cœur de ce qui est utile ici :
  agir sur les pages affichées dans Orbit.
- **`chrome.storage.local`** — pour les réglages de l'extension. Deux points à
  connaître : ce stockage est **par profil** (partition), et il est rangé sous
  l'ID de l'extension — pour une extension non packagée, cet ID dérive du
  **chemin** du dossier. C'est pourquoi Orbit installe chaque archive dans un
  dossier stable (`userData/extensions/zip-<nom>`) : une mise à jour garde le
  même chemin, donc le même ID, donc les réglages déjà saisis. Si vous
  distribuez vous-même votre extension, ne comptez pas sur un dossier
  horodaté pour la réinstaller.
- **Page d'options** (`options_ui`), ouverte par Orbit.
- **Manifest V2 comme V3** pour tout ce qui est script de contenu.
- CSS injecté, raccourcis clavier gérés par votre propre code dans le script
  de contenu.

### À éviter

| Fonctionnalité | Pourquoi |
| :--- | :--- |
| `background.service_worker` (MV3) | La tâche de fond peut ne pas tourner. Orbit affiche un avertissement sur la carte de l'extension. Si votre logique en dépend, mettez-la dans le script de contenu. |
| `declarativeNetRequest` | Non pris en charge par Electron. Pour du blocage, Orbit a ses propres boucliers intégrés. |
| `nativeMessaging` | Aucune connexion à une application locale. Orbit l'avertit explicitement. |
| API d'onglets (`chrome.tabs`) | Orbit n'a pas d'onglets de navigateur mais des webviews : ne construisez rien dessus. |
| Chrome Web Store | Les extensions installées depuis le Web Store fonctionnent mal dans Orbit (sandboxing, API limitées). Publiez une archive. |

Ces avertissements ne sont pas décoratifs : ils apparaissent dans
**Réglages → Extensions**, sous le nom de l'extension, pour que l'utilisateur
sache pourquoi « elle ne fait rien ».

### Parler avec Orbit : menu contextuel et barre

Les scripts de contenu tournent dans un monde isolé, invisible pour Orbit. Le
**DOM**, lui, est partagé : c'est par lui que passe le dialogue.

- **Ajouter des entrées au clic droit d'Orbit.** Quand l'utilisateur ouvre le
  menu, Orbit envoie `orbit:ctx-refresh` sur `<html>`. Votre script y répond
  en écrivant ses entrées dans l'attribut `data-orbit-ctx` (un tableau JSON
  de `{ "id", "label" }`), en **ajoutant** aux entrées déjà présentes.
- **Exécuter l'action choisie.** Orbit envoie `orbit:ctx-action` sur `<html>`,
  avec `detail.id`. C'est aussi ce que reçoit votre script quand on clique
  sur l'extension dans la barre, si le manifeste déclare `orbit.launcher`.

```js
const root = document.documentElement;
if (window.self === window.top) {
  root.addEventListener('orbit:ctx-refresh', () => {
    const items = JSON.parse(root.getAttribute('data-orbit-ctx') || '[]');
    items.push({ id: 'monAction', label: 'Faire quelque chose' });
    root.setAttribute('data-orbit-ctx', JSON.stringify(items));
  });
  root.addEventListener('orbit:ctx-action', (e) => {
    if (e.detail?.id === 'monAction') faireQuelqueChose();
  });
}
```

Choisissez des identifiants qui vous sont propres : toutes les extensions
partagent ces deux événements.

---

## 4. Écrire la logique pour qu'elle soit testable

Convention du projet, utile au-delà : la logique délicate ne vit pas dans le
script de contenu mais dans un `lib.js` chargé avant lui, qui s'expose sur
`globalThis`.

```json
"content_scripts": [
  { "matches": ["<all_urls>"], "js": ["lib.js", "content.js"] }
]
```

```js
// lib.js — aucune dépendance au DOM : testable par `node --test`
(function (root) {
  function expandSnippet(text, dictionary) { /* … */ }
  root.MonExtension = { expandSnippet };
})(typeof globalThis !== 'undefined' ? globalThis : self);
```

`content.js` ne garde alors que le branchement aux évènements. Les tests du
dépôt tournent **sans `node_modules`** : n'introduisez pas de dépendance dans
ce qui est testé.

---

## 5. Apps d’extension : une app complète dans le ZIP

> **Règle d’Orbit.** Une extension s’attache à Orbit **sans modifier Orbit**.
> Tout son code — interface, logique, données — est dans son ZIP. Orbit ne
> contient jamais de code propre à une extension : seulement des **outils
> génériques**, que n’importe quelle extension (la vôtre aussi) peut demander
> dans son manifeste. Ainsi :
>
> - n’importe qui peut créer une extension sans attendre une version d’Orbit ;
> - Orbit reste léger, même avec des milliers d’extensions au catalogue ;
> - qui n’utilise que les fonctions de base n’embarque rien d’autre ;
> - une extension se met à jour d’un simple push de son ZIP.
>
> Une nouvelle version d’Orbit n’est due que pour un **nouvel outil
> générique**, utile à toutes les extensions.


Une extension peut porter une **app entière** — interface, logique, lecteur —
qu’Orbit affiche dans sa zone de contenu. Tout le code voyage dans le ZIP :
corriger ou enrichir l’app ne demande qu’une nouvelle version de l’extension,
qui arrive d’elle-même chez les utilisateurs (mise à jour automatique depuis
le catalogue). Sans l’extension, rien n’en reste dans Orbit. Exemple complet :
`electron/extensions/onda/`.

```json
{
  "manifest_version": 3,
  "name": "Onda",
  "version": "2.0.0",
  "icons": { "128": "icon128.png" },
  "orbit": {
    "minOrbitVersion": "1.25.0",
    "app": { "id": "onda", "page": "app.html", "title": "Onda", "background": true, "color": "#0ea5e9" },
    "permissions": ["net", "media", "files", "folders", "dialog", "notify", "tts", "focus"],
    "contributes": {
      "commands": [
        { "id": "later", "title": "Onda — écouter plus tard", "palette": "page", "context": ["link", "page"] },
        { "id": "matinale", "title": "Onda — Ma matinale", "palette": true, "automation": true }
      ],
      "tools": [{ "name": "onda", "description": "…", "parameters": { "type": "object", "properties": {} } }]
    }
  }
}
```

- **`app.page`** : la page affichée (un `<webview>` sur la session par défaut).
  `background: true` la garde en vie quand elle est cachée — horloge, lecture.
- **`window.orbit`** dans la page : `orbit.call(cap, action, payload)` et
  `orbit.on(listener)`. Orbit vérifie l’origine de chaque appel (le cadre
  principal de *votre* page) et n’accorde un outil que s’il est listé dans
  `permissions`. `app` et `data` sont toujours accordés. À l’installation,
  Orbit montre ces accès à l’utilisateur ; une mise à jour qui en ajoute lui
  redemande son accord (Orbit ≥ 1.30.1) : ne demandez que le nécessaire.

| Outil (permission) | Actions |
|---|---|
| `app` *(toujours)* | `hello`, `open`, `close`, `setStatus` (mini-lecteur), `prompt` / `clearPrompt` (carte avec boutons), `setBadge` (pastille), `setFeed` (notifications dans la cloche), `overlayHits` (zones cliquables de la surface), `idleSeconds`, `toggleFullscreen`, `legacyStorage`, `reply` |
| `data` *(toujours)* | `read`, `write` — un JSON (8 Mo) dans `<userData>/extension-data/<id>/`, inclus dans la sauvegarde d’Orbit pour API et Base de données |
| `ipc` *(toujours, mais filtré)* | `invoke` d’un canal d’Orbit — **seulement** ceux qu’ouvre une permission (`notes`, `documents`, `database`, `api`, `phone` : liste nominative, `IPC_PERMISSIONS`) |
| `net` | `fetch` (texte, 5 Mo, sans CORS), `probe` (type de contenu) |
| `media` | `list` (entrées d’une chaîne/playlist via yt-dlp ; `start` = rang du premier élément, pour lire une liste par pages de 50 — Orbit ≥ 1.30.0, ignoré avant), `title`, `tools` |
| `files` | `download` (direct ou yt-dlp, audio ou vidéo — image et son assemblés par ffmpeg si besoin), `record` (direct), `analyse` (ffmpeg), `write` (fichier audio fabriqué par l’app, en base64, 60 Mo au plus — Orbit ≥ 1.25.5), `url` (adresse à jeton), `list`, `remove`, `cancel`, `location` (dossier de l’app, s’il a été déplacé, sa taille — Orbit ≥ 1.25.9), `reveal` (ouvre ce dossier dans le gestionnaire de fichiers — Orbit ≥ 1.25.9) |
| `folders` | `pick` (choix de l’utilisateur), `list`, `url`, `grants`, `forget` — lecture seule, liens symboliques sortants refusés |
| `dialog` | `openText`, `saveText` |
| `notify` | `show` — un clic ouvre l’app et lui renvoie `{ type: 'notification', tag }` |
| `tts` | `speak` (voix d’Orbit, attend la fin), `render` (texte → fichier WAV avec la voix choisie dans Orbit, sans couper la lecture en cours — Orbit ≥ 1.25.5), `stop`, `voices` (voix installées et voix par défaut d’Orbit — Orbit ≥ 1.27.0). `speak` et `render` acceptent `lang` et `voice` (voir plus bas) |
| `focus` | `state`, `stop`, `publish` (une app fournit l’état de concentration — Air Focus) ; événement `{ type: 'focus' }` |
| `apps` | `list` (les autres apps installées et leurs commandes `external`), `run` `{ app, command, args }` — Orbit ≥ 1.30.0. Seules les commandes que l’app cible a déclarées `"external": true` sont appelables. **Cible absente = `{ ok: false, error: 'app-not-installed' }`** : l’appelante doit continuer sans elle (aucune dépendance dure entre extensions) |
| `dnd` | `get` / `set` (« Ne pas déranger » d’Orbit), `dim` (mode concentration : la barre latérale s’estompe) |
| `overlay` | autorise la **surface flottante** (`orbit.app.overlay`) : une page transparente sur toute la fenêtre, qui ne prend la souris que sur ses zones déclarées (60 % de la fenêtre au plus) |

**Choisir la voix (Orbit ≥ 1.27.0).** Sans rien préciser, `tts.speak` et `tts.render` parlent avec la voix choisie dans Réglages → Lecture vocale — qui peut être dans une autre langue que vos textes. Une app peut donc demander :

- `lang` (`"fr"`, `"en-US"`…) : une voix installée dans cette langue si l’utilisateur en a une (sinon la voix des réglages ; avec la voix du système, la langue lui est transmise) ;
- `lang: "auto"` (Orbit ≥ 1.28.0) : Orbit reconnaît la langue du texte (français, anglais, malgache, espagnol, allemand, italien, portugais) — pour un texte écrit par l’utilisateur (note, article…). Langue incertaine : la voix des réglages ;
- `voice` : une voix précise, par l’`id` renvoyé par `tts.voices` (`"modèle#n"` pour le locuteur n d’une voix à plusieurs, numéroté à partir de 0). Absente ou désinstallée, Orbit retombe sur `lang`, puis sur la voix des réglages : jamais d’échec pour une voix manquante.

`tts.voices` → `{ ok, voices: [{ id, name, lang, langName, country, quality, engine, speakers, speakerNames }], default: { engine, voice, name, lang } }`. `speakerNames` (Orbit ≥ 1.28.0) : les noms des locuteurs, dans l’ordre de leur numéro ; vide si la voix ne les donne pas. Les versions plus anciennes d’Orbit ignorent `lang` et `voice` (voix des réglages) et répondent `unknown-action` à `voices` : proposez alors seulement « Voix d’Orbit ».

```js
const { voices = [] } = await orbit.call('tts', 'voices');
await orbit.call('tts', 'speak', { text: 'Bonjour !', lang: 'fr', voice: settings.voice });
```

Pour `files.download`, `mode: 'video'` demande un fichier vidéo quand `via: 'media'` ; le mode audio reste la valeur par défaut. `files.url` accepte `kind: 'video'` pour servir le fichier avec son type vidéo. Les appels `media` et les téléchargements yt-dlp peuvent utiliser la session Orbit si « Utiliser ma session » est actif ; Orbit ne transmet que les cookies du domaine demandé.

Contributions (`orbit.contributes`), toutes rendues par Orbit sans code propre à l’app :

- `commands` : `{ id, title, subtitle, keywords, palette (true | "page"), automation, context (["link","page"] — clic droit), open, key ("a" → Alt+A), provides ("break" → pause proposée par le coach d’usage) }` ;
- `tools` : outils de l’assistant `{ name, description, parameters }` (schéma JSON validé par Orbit) ;
- `search: true` : résultats dans la palette (commandes `search` puis `openItem`) ;
- `files` : `[{ extensions, kind, text }]` — Orbit ouvre ces fichiers dans l’app (commande `openFile`).

Événements reçus par `orbit.on` : `command` (répondre par `app.reply`), `theme`, `visibility`, `layout` (barres d’Orbit, pour une surface), `notification`, `job`, `focus`, `resume`, `ipc` (événements d’un canal autorisé), `restored` (sauvegarde restaurée).

`orbit.app` : `{ id, page?, overlay?, title, color, background (page gardée en vie), launch ("command" : un clic sur l’icône envoie `launch` au lieu d’afficher la page) }`.

### Apps écrites en React

Les sources vont dans `extension-apps/<dossier>/` (`index.html`, et
`overlay.html` pour une surface flottante) ; elles peuvent importer les
composants et le thème d’Orbit (`src/`) et le pont commun
(`extension-apps/shared/` : `bridge.js`, `hostStorage.js` pour
`zustand/persist`, `app.css`). Puis :

```bash
node scripts/build-extension-apps.mjs <dossier>   # → electron/extensions/<dossier>/app/
node scripts/export-extensions.cjs <dossier>      # ZIP + catalogue
```

Rien de ce code n’entre dans Orbit : seul le ZIP le porte.

### Ancien mécanisme : `orbit.nativeApp`

Avant la version 1.25, Téléphone, Base de données, API, Notes et Onda étaient
des extensions « interrupteurs » dont le code vivait dans Orbit. Toutes portent
désormais leur code ; une ancienne version installée propose sa mise à jour.
N’utilisez plus `nativeApp`.

---

## 6. Créer et essayer son extension

**Partir d'un modèle** (Orbit ≥ 1.30.1) : Réglages → Extensions → *Créer une
extension…*. Donnez un nom, choisissez un type — un script qui agit sur les
pages, ou une app affichée dans Orbit — puis le dossier où la créer. Elle est
installée aussitôt et prête à modifier. Le même modèle existe en ligne de
commande, depuis le dépôt d'Orbit :

```bash
npm run extension -- create "Mon extension"        # agit sur les pages
npm run extension -- create "Mon app" --app        # une app dans Orbit
npm run extension -- check <dossier>               # vérifier
```

**Modifier et voir le résultat.** Une extension installée avec *Depuis un
dossier…* a une ligne d'outils dans la liste :

- *Recharger à chaque modification* : Orbit suit les fichiers du dossier,
  recharge l'extension dès que vous enregistrez, puis la page affichée. Les
  autres apps ouvertes gardent l'ancienne version jusqu'à leur prochain
  chargement. Si une erreur est trouvée, l'ancienne version reste en place et
  l'erreur s'affiche ;
- *Vérifier* : manifeste, fichiers manquants, erreurs de syntaxe des scripts de
  page, scripts que Chromium bloquerait sans rien dire, permissions inconnues.

**Avant de publier**, essayez l'archive elle-même : *Installer depuis ZIP*.
Réinstaller remplace la version précédente, repérée par son nom.

---

## 7. Publier

Les archives **ne sont pas embarquées dans Orbit** : elles sont publiées à côté
et téléchargées à l'installation. Pour une extension destinée au catalogue
officiel :

```bash
# 1. Sources dans electron/extensions/<nom>/ (le nom du dossier devient
#    le nom de l'archive — il ne doit plus changer ensuite : c'est l'URL
#    de téléchargement).
npm run export:extensions -- <nom>

# 2. Vérifier que les archives publiées suivent bien les sources
npm run export:extensions -- --check

# 3. Pousser sur master : le workflow Pages reconstruit le catalogue
#    (taille + empreinte SHA-256) et publie extensions-dist/ sous /extensions/.
```

Orbit lit alors `catalog.json` en HTTPS et télécharge l'archive à
l'installation, après avoir vérifié **sa taille et son empreinte SHA-256**.
Une archive dont l'empreinte ne correspond pas est refusée, pas installée.

Pour une extension distribuée hors catalogue, il n'y a rien à faire de
particulier : donnez le ZIP, l'utilisateur passe par *Installer depuis ZIP*.

### Proposer votre extension au catalogue

Le catalogue est ouvert à tous. Pour y proposer la vôtre :

1. *Forkez* le dépôt d'Orbit et placez vos sources dans
   `electron/extensions/<nom>/` (avec un `README.md` qui explique ce qu'elle
   fait et quelles données elle touche).
2. Lancez `npm run export:extensions -- <nom>` : l'archive est créée dans
   `extensions-dist/` et le catalogue mis à jour.
3. Vérifiez la checklist du §8, puis ouvrez une *pull request* avec les
   sources, l'archive et le catalogue.

Chaque extension est relue avant publication : permissions, données envoyées
ailleurs, comportement dans les pages. Une fois acceptée, elle apparaît dans
le magasin d'Orbit chez tout le monde, sans nouvelle version de
l'application.

### Entrée du catalogue

Chaque entrée est générée, jamais écrite à la main :

```json
{
  "file": "mon-extension.zip",
  "name": "Mon Extension",
  "version": "1.0.0",
  "description": "…",
  "nativeApp": null,
  "minOrbitVersion": "1.21.5",
  "size": 14715,
  "sha256": "3b1c…"
}
```

Une entrée sans `sha256` valide, dont la taille dépasse 32 Mo, dont le nom de
fichier contient un séparateur de chemin, ou dont la version n'est pas
numérique est **écartée** par Orbit — l'extension n'apparaîtrait simplement
pas dans le magasin. Deux archives portant le même `name` sont refusées à la
génération du catalogue.

---

## 8. Checklist avant publication

- [ ] `manifest.json` à la racine du ZIP
- [ ] `name` et `version` présents, version incrémentée depuis la précédente
- [ ] Icônes 16/48/128 fournies
- [ ] Aucune dépendance à un service worker, `declarativeNetRequest`,
      `nativeMessaging` ou `chrome.tabs`
- [ ] `host_permissions` réduit au nécessaire (`[]` si possible)
- [ ] Aucune donnée envoyée à un service distant sans que ce soit annoncé dans
      la description
- [ ] Logique testable isolée dans un `lib.js`, sans dépendance
- [ ] Testée par *Installer depuis ZIP* dans une vraie page
- [ ] `npm run export:extensions -- --check` passe
