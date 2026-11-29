# Air Focus (extension Orbit)

Concentration et pauses inspirées d'**Opera Air**, sans le Pomodoro (Orbit en a
déjà un). Tout se passe dans un panneau posé sur la page affichée, ouvert par un
clic sur l'icône de l'extension dans la barre d'Orbit, par **Alt + A**, ou par
le menu contextuel (« Air Focus — respirer 1 min »).

Aucune requête réseau, aucun fichier audio, aucune donnée envoyée : les sons
sont **synthétisés en direct** avec la Web Audio API, les réglages et les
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

- **battements binauraux** — deux sinusoïdes légèrement différentes, une par
  oreille (casque recommandé) ; la fréquence perçue va de 4 à 40 Hz ;
- **ambiance** — pluie, forêt (oiseaux), océan, feu de camp, nuit d'été, café,
  bruit brun, ou aucune ;
- **musique** — lo-fi feutré, piano nocturne, nappes ambiantes, ou aucune.

Chaque boucle est rendue hors ligne, raccordée à son début par un fondu croisé
(pas de « clac » toutes les 8 s) et **normalisée à une même sonie** : l'océan ne
domine plus la forêt. Un limiteur en sortie évite la saturation, même avec les
trois curseurs à 100 %. Le bourdon binaural reste volontairement discret : sur
des enceintes, un sinus à 200 Hz domine vite tout le reste.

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
| `lib.js` | Logique pure : presets, phases de respiration, jauge, statistiques. Testée par `test/air-focus.test.js`. |
| `content.js` | Panneau Shadow DOM, moteur audio, pauses guidées, sync entre sessions. |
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
