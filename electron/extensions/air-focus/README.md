# Air Focus (extension Orbit)

Concentration et pauses inspirées d'**Opera Air**, sans le Pomodoro (Orbit en a
déjà un). Tout se passe dans un panneau posé sur la page affichée, ouvert par un
clic sur l'icône de l'extension dans la barre d'Orbit, par **Alt + A**, ou par
le menu contextuel (« Air Focus — respirer 1 min »).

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
lecture continue quand le panneau est réduit (mini-lecteur) et reste
sélectionnée après un changement de page ; elle ne redémarre pas toute seule,
car le navigateur exige un geste de l'utilisateur.

**Favoris et récents** : l'étoile d'une carte ajoute le Boost à une liste
« ★ Favoris » filtrée, remontée en tête de la vue « Tous » ; les six derniers
Boosts lancés restent accessibles sous « Récents ». Les deux listes sont
conservées dans le stockage et synchronisées entre les sessions d'Orbit.

**Touches média** : l'extension s'annonce auprès du système (`Media Session`),
donc les boutons lecture/pause d'un casque ou du clavier multimédia pilotent
Air Focus. Les touches précédent/suivant parcourent les favoris (ou tout le
catalogue s'il est vide).

### Joué par Orbit

Dans Orbit, le son n'est pas joué par la page mais par **Orbit lui-même**,
avec le même moteur (`engine.js`). Le Boost survit donc à la mise en veille
de l'app, à son rechargement, à sa fermeture ; une page rouverte retrouve le
Boost en cours (mini-lecteur, minuteur, bouton d'arrêt). Section **Orbit** des
réglages du panneau :

- **Lecture par Orbit** (activée) — sinon la page joue elle-même, comme hors
  d'Orbit ;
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
propose une minute de respiration guidée. Un Boost lancé ainsi depuis Orbit
compte dans les statistiques dès qu'une page avec Air Focus est ouverte.

Le pont page ↔ Orbit (`electron/air-focus-bridge-preload.cjs`) ne fonctionne
que si l'extension est active ; lancer un Boost ou choisir des fichiers exige
un geste de l'utilisateur dans la page. Hors d'Orbit, ou si le pont ne répond
pas en 2,5 s, la page joue elle-même.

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

- `storage` uniquement, `host_permissions: []`.
- Aucun service worker, `chrome.tabs`, `declarativeNetRequest` ni
  `nativeMessaging` : la logique vit dans le script de contenu, conformément
  aux recommandations Orbit.
- La page d'options n'est qu'une autre vue des mêmes réglages.
- `orbit.sharedSettings` recopie les réglages dans toutes les sessions d'Orbit.

## Fichiers

| Fichier | Rôle |
| :--- | :--- |
| `manifest.json` | Manifeste MV3, `orbit.launcher: "airFocus"`. |
| `lib.js` | Logique pure : presets, composition musicale, phases de respiration, jauge, statistiques. Testée par `test/air-focus.test.js`. |
| `engine.js` | Moteur audio (ambiances, musique générative, battements), partagé avec Orbit (`src/lib/airFocusHost.js`). |
| `content.js` | Panneau Shadow DOM, pont vers Orbit, pauses guidées, sync entre sessions. |
| `options.html` / `options.js` | Réglages, statistiques, export et remise à zéro. |
| `icons/` | Icônes 16 / 32 / 48 / 128. |

## Développement

```bash
# Tests de la logique (sans node_modules)
node --test test/air-focus.test.js

# Itérer sans repackager : Réglages → Extensions → « Depuis un dossier… »
# en pointant sur electron/extensions/air-focus

# Publier l'archive (manifeste à la racine du ZIP)
npm run export:extensions -- air-focus
```

Les battements binauraux et les recommandations de pause ne remplacent pas un
avis médical.
