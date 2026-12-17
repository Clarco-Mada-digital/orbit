# Air Focus (extension Orbit)

Concentration et pauses inspirées d'**Opera Air**, sans le Pomodoro (Orbit en a
déjà un).

**Depuis la version 2.0.0, c'est un panneau d'Orbit, le même partout** :
accueil, apps natives, n'importe quelle page. Il s'ouvre par un clic sur
l'icône de l'extension, par **Alt + A** (même quand le focus est dans une app)
ou par la palette (« Air Focus : ouvrir le panneau », « respirer 1 min »).
L'extension n'injecte plus rien dans les pages : elle déclare
`orbit.panel: "orbit"` et Orbit charge `lib.js`, `engine.js` et `content.js`
**une seule fois**, dans sa propre fenêtre (`src/lib/airFocusPanel.js`). En
version 1, chaque page avait son panneau, sa jauge, et rien ne s'ouvrait hors
d'une page.

Aucune requête réseau, aucun fichier audio, aucune donnée envoyée : les sons
sont **synthétisés et composés sur l'appareil** avec la Web Audio API, les réglages et les
statistiques restent dans `chrome.storage.local`.

## Ce que fait l'extension

### Boosts — 21 presets

Les neuf Boosts connus d'Opera Air (noms et fréquences d'origine) et des
variantes pour couvrir les quatre familles d'ondes :

| Famille | Fréquences | Presets (extrait) |
| :--- | :--- | :--- |
| Thêta — Imagination | 4–7 Hz | Rappel des rêves 4 Hz, Détente profonde 5 Hz, Créativité 6 Hz, Nuit d'hiver 6 Hz, Navigation émotionnelle 7 Hz |
| Alpha — Équilibre | 8–13 Hz | Calme concentré 8 Hz, Esprit clair 9 Hz, Flow tranquille 11 Hz, Concentration énergisée 12 Hz |
| Bêta — Productivité | 14–20 Hz | Pensée active 14 Hz, Focus soutenu 15 Hz, Travail profond 16 Hz, Résolution de problèmes 18 Hz, Productivité intense 20 Hz |
| Gamma — Conscience | 21–40 Hz | Mémoire vive 30 Hz, Intuition 35 Hz, Performance cognitive 38 Hz, Cerveau optimal 40 Hz |

Chaque Boost combine trois couches réglables indépendamment :

- **battements** — au casque, deux sons légèrement différents, un par oreille
  (binaural) ; sur enceintes, une pulsation douce du même son (isochrone), à
  choisir dans les réglages. La porteuse est **accordée sur la tonalité de la
  musique** (130–220 Hz) et enrichie d'une harmonique : elle se fond dans
  l'harmonie au lieu de bourdonner à côté ;
- **ambiance** — pluie, forêt (oiseaux), océan, feu de camp, nuit d'été, café,
  bruit brun, ou aucune ;
- **musique** — lo-fi feutré, piano nocturne, nappes ambiantes, ou aucune.

**Rien ne tourne en boucle.** Ambiance et musique sont des flux de segments
calculés hors ligne pendant que le précédent joue :

- les ambiances sont faites de sons physiquement plausibles — gouttes (bruit
  résonant et petites bulles), vagues qui montent, se brisent et traversent
  l'espace stéréo, vent qui erre, oiseaux en modulation de fréquence, grillons,
  crépitements en grappes, brouhaha de café sur formants — chaque segment est
  tiré au hasard et fondu dans le suivant (≈ 24 s, fondu de 4 s) ;
- la musique est **composée à la volée** (`composeSegment` dans `lib.js`) :
  une tonalité par séance, des grilles d'accords par style avec conduite des
  voix, un piano additif à cordes inharmoniques, un piano électrique FM, des
  nappes de scies désaccordées, une basse, des cloches, une batterie lo-fi
  feutrée avec swing (plus ou moins présente selon l'onde : aucune en thêta) ;
- chaque segment passe par une réverbération générée (pièce, forêt, café…),
  est mesuré puis ramené à une même sonie (±2 dB d'un segment à l'autre), et
  un limiteur en sortie évite toute saturation.

Le segment suivant est programmé par l'horloge audio, pas par un minuteur :
le son ne s'interrompt pas quand on passe à une autre app d'Orbit.

Minuteur 15 / 30 / 45 / 60 / 90 min ou illimité, avec fondu de sortie. La
lecture continue quand le panneau est réduit (mini-lecteur), d'une app à
l'autre.

**Favoris et récents** : l'étoile d'une carte ajoute le Boost à une liste
« ★ Favoris » filtrée, remontée en tête de la vue « Tous » ; les six derniers
Boosts lancés restent accessibles sous « Récents ». Les deux listes sont
conservées dans le stockage et synchronisées entre les sessions d'Orbit.

**Touches média** : l'extension s'annonce auprès du système (`Media Session`),
donc les boutons lecture/pause d'un casque ou du clavier multimédia pilotent
Air Focus. Les touches précédent/suivant parcourent les favoris (ou tout le
catalogue s'il est vide).

### Joué par Orbit

Dans Orbit, le son est joué par **Orbit lui-même**, avec le même moteur
(`engine.js`) : il continue d'une app à l'autre, quand une app est mise en
veille ou rechargée. Section **Orbit** des réglages du panneau :

- **Ne pas déranger pendant un Boost** (activé) — les notifications des apps
  se taisent, puis « Ne pas déranger » est rétabli à la fin (et au lancement
  suivant si Orbit a été fermé en plein Boost) ;
- **Mode concentration** — les autres apps de la barre latérale s'estompent
  (le survol les rend lisibles) ;
- **Ma musique** — des fichiers audio de l'ordinateur (MP3, OGG, Opus, WAV,
  FLAC, M4A…, 50 au plus) à la place de la musique générée : ils s'enchaînent
  en fondu, dans un ordre différent à chaque Boost, au niveau du curseur
  Musique. Les fichiers restent où ils sont ; Orbit ne garde que leur chemin.

On peut aussi lancer ou arrêter un Boost depuis la **palette** (`Alt+K`,
« Air Focus ») et en le demandant à l'**assistant** (« mets-moi un Boost
travail profond pour 45 minutes »). Les touches média du système pilotent la
lecture d'Orbit. Et après 1 h 30 de travail sans vraie pause, le coach d'Orbit
propose une minute de respiration guidée. Un Boost lancé ainsi compte dans
les statistiques du panneau.

Dans Orbit, `content.js` reçoit `globalThis.AirFocusOrbit` : stockage
(localStorage d'Orbit, une seule copie), activité du système (la jauge
compte aussi le travail fait dans les apps), voix d'Orbit pour les consignes — en français par défaut, ou la voix choisie dans les réglages d'Air Focus (Orbit ≥ 1.27.0).
Au premier lancement, les réglages et statistiques laissés par la version 1
dans chaque app (un `chrome.storage` par partition) sont repris : la copie qui
a le plus servi (`legacy.html`, page vide, sert à les relire).

Hors d'Orbit (navigateur ordinaire, ou anciennes versions d'Orbit via
`air-focus-bridge-preload.cjs`), `content.js` garde son comportement de page.

### Pause — Take a Break

- **Respiration guidée** animée, 1 / 3 / 5 / 10 min : cohérence cardiaque
  (5-5), carrée 4-4-4-4, relaxation 4-7-8, souffle lent 4-6.
- **Étirements du cou** — 6 étapes guidées, assis, sans matériel.
- **Méditations** de 3 et 5 min.
- **Scans corporels** de 5 et 10 min.
- Consignes lues à voix haute (voix du système, désactivable) et barre de
  progression.

### Jauge d'énergie et statistiques

Trois barres se vident au fil de l'utilisation continue (45 / 60 / 90 / 120 /
180 min, réglable) et un rappel discret propose une pause, avec report de
10 minutes. Les pauses terminées rechargent la jauge. Les statistiques locales
suivent le focus du jour, la semaine, la série de jours, les Boosts lancés et
les pauses terminées, avec un graphique sur 7 jours.

## Vie privée et permissions

- `storage` (lecture des données de la version 1), `host_permissions: []`.
- Aucun content script, aucun service worker, ni `chrome.tabs`,
  `declarativeNetRequest` ou `nativeMessaging`.

## Fichiers

| Fichier | Rôle |
| :--- | :--- |
| `manifest.json` | Manifeste MV3, `orbit.launcher: "airFocus"`, `orbit.panel: "orbit"`. |
| `lib.js` | Logique pure : presets, composition musicale, phases de respiration, jauge, statistiques. Testée par `test/air-focus.test.js`. |
| `engine.js` | Moteur audio (ambiances, musique générative, battements), partagé avec Orbit (`src/lib/airFocusHost.js`). |
| `content.js` | Panneau Shadow DOM, chargé par Orbit (`src/lib/airFocusPanel.js`). |
| `legacy.html` | Page vide : relecture des données de la version 1. |
| `icons/` | Icônes 16 / 32 / 48 / 128. |

## Développement

```bash
# Tests de la logique (sans node_modules)
node --test test/air-focus.test.js test/airFocusHost.test.js

# Itérer sans repackager : Réglages → Extensions → « Depuis un dossier… »
# en pointant sur electron/extensions/air-focus

# Publier l'archive (manifeste à la racine du ZIP)
npm run export:extensions -- air-focus
```

Les battements binauraux et les recommandations de pause ne remplacent pas un
avis médical.
