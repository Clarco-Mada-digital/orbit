# Créer un thème pour Orbit

Un thème Orbit est **un seul fichier JSON**. Pas de CSS à écrire, pas de classe
à connaître, rien à compiler : des couleurs, et une dizaine de réglages de
forme. Si vous savez choisir dix couleurs, vous savez faire un thème.

Ce document décrit le format, chaque réglage, et les pièges — notamment celui de
la lisibilité, qui est le seul vrai piège du métier.

---

## 1. Le plus court chemin

N'écrivez pas un thème depuis la page blanche. **Exportez-en un, modifiez-le,
réimportez-le.**

1. Réglages → Apparence → **Exporter le thème courant**
2. Ouvrez le fichier dans un éditeur de texte
3. Changez les couleurs qui vous intéressent
4. Réglages → Apparence → **Importer un thème**

L'identifiant du fichier exporté est déjà suffixé (`tech-copie`), vous pouvez
donc le réimporter sans conflit avec le thème d'origine. Réimporter un thème
qui porte le même identifiant le **remplace** : corrigez, réimportez, regardez,
autant de fois que nécessaire.

---

## 2. Les deux axes : thème et ambiance

Orbit sépare deux choses que la plupart des applications confondent.

| Axe | Ce qu'il porte | Valeurs |
| --- | --- | --- |
| **Thème** (`skin`) | L'identité : couleurs et formes | `orbit`, `tech`, `paper`, `amber`, `noel`, `aurore`, ou le vôtre |
| **Ambiance** (`mode`) | Clair ou sombre | `dark`, `light`, `auto` |

Les thèmes livrés, pour situer les caractères : **Orbit** (l'apparence
d'origine), **Tech** (angles vifs, halo, police à chasse fixe, et derrière
l'interface un réseau de points reliés qui dérive et se resserre autour du
curseur), **Papier**
(plat et reposant), **Nuit chaude** (ambre et brun), **Noël** (vert sapin,
or et neige, avec un accent rouge baie de houx en clair ; la neige tombe sur
toute la fenêtre et deux guirlandes courent en haut et en bas, coupées avec
les animations de l'application) et **Aurore** (ciel d'espace : nuit polaire,
étoiles qui scintillent et tournent avec la voûte céleste, étoiles filantes,
planètes qui flottent et voiles vert menthe et violet ; accent vert d'aurore
en sombre et violet profond en clair).

Conséquence pour vous : **un thème décrit normalement DEUX palettes**, une par
ambiance. La silhouette (les angles, le halo, la police) ne change pas entre
les deux — c'est l'identité du thème. Seules les couleurs bougent.

Vous pouvez n'en décrire qu'une seule. Orbit l'utilisera alors pour les deux,
et vous préviendra à l'import : le mode « auto » n'aura aucun effet sur votre
thème.

---

## 3. Fichier minimal qui fonctionne

```json
{
  "orbitTheme": 1,
  "id": "nord",
  "name": "Nord",
  "dark": {
    "bgPrimary": "46 52 64",
    "bgSecondary": "59 66 82",
    "bgElevated": "67 76 94",
    "bgHover": "76 86 106",
    "textPrimary": "236 239 244",
    "textSecondary": "216 222 233",
    "textMuted": "180 190 208",
    "border": "67 76 94",
    "borderLight": "76 86 106",
    "accent": "136 192 208"
  }
}
```

C'est tout. Les formes sont héritées du thème Orbit, et le thème apparaît
aussitôt dans le sélecteur.

### Les champs d'en-tête

| Champ | Obligatoire | Règle |
| --- | --- | --- |
| `orbitTheme` | oui | La version du format. Vaut **1** aujourd'hui. |
| `id` | oui | 2 à 32 caractères : minuscules, chiffres, tirets. Sert de clé interne — ne reprenez pas l'identifiant d'un thème livré (`orbit`, `tech`, `paper`, `amber`, `noel`, `aurore`). |
| `name` | oui | Le nom affiché dans les réglages. 48 caractères au maximum. |
| `author` | non (oui pour le catalogue) | Votre nom ou pseudo, affiché sous le thème. 48 caractères au maximum. |
| `description` | non | Une phrase qui donne envie : l'ambiance, l'usage. 160 caractères au maximum. |

--- | --- | --- |
| `orbitTheme` | oui | La version du format. Vaut **1** aujourd'hui. |
| `id` | oui | 2 à 32 caractères : minuscules, chiffres, tirets. Sert de clé interne — ne reprenez pas l'identifiant d'un thème livré (`orbit`, `tech`, `paper`, `amber`). |
| `name` | oui | Le nom affiché dans les réglages. 48 caractères au maximum. |

---

## 4. Les couleurs

Dix couleurs par ambiance, **toutes obligatoires**. Deux écritures acceptées :

- un triplet RGB : `"46 52 64"` (chaque composante de 0 à 255) ;
- de l'hexadécimal : `"#2e3440"`.

Les deux sont équivalentes. L'hexadécimal est plus pratique quand vous copiez
depuis un outil de design ; le triplet est ce qu'Orbit utilise en interne.

| Clé | Où ça se voit |
| --- | --- |
| `bgPrimary` | Le fond général de la fenêtre |
| `bgSecondary` | Les panneaux : barre latérale, champs de saisie |
| `bgElevated` | Les surfaces posées par-dessus : cartes, menus, boîtes de dialogue |
| `bgHover` | Le fond d'un élément survolé ou actif |
| `textPrimary` | Le texte courant |
| `textSecondary` | Le texte secondaire : sous-titres, libellés |
| `textMuted` | Les mentions discrètes : légendes, aides, compteurs |
| `border` | Les liserés et séparateurs |
| `borderLight` | Les liserés un peu plus marqués |
| `accent` | **La couleur signature du thème** : boutons, sélection, icônes actives |

### L'accent n'est qu'une proposition

Si l'utilisateur a choisi une couleur d'accent dans les réglages, **son choix
gagne** sur la vôtre. C'est volontaire : la couleur d'accent est un réglage
d'accessibilité et de goût autant qu'un choix de design. Votre `accent` est la
valeur par défaut de votre thème, pas une contrainte.

---

## 5. Les formes : `traits`

C'est ici que votre thème cesse d'être « le thème sombre avec une autre
teinte ». Tout est **facultatif, clé par clé** : ce que vous n'écrivez pas est
hérité du thème Orbit.

```json
"traits": {
  "radiusCard": "2px",
  "radiusControl": "1px",
  "radiusPill": "2px",
  "borderWidth": "1px",
  "shadowCard": "none",
  "glow": 1,
  "font": "JetBrains Mono",
  "tracking": "0.04em",
  "uppercase": true,
  "texture": "grid"
}
```

| Clé | Type attendu | Effet |
| --- | --- | --- |
| `radiusCard` | longueur CSS | Arrondi des cartes et panneaux. `"0"` donne des angles vifs. |
| `radiusControl` | longueur CSS | Arrondi des boutons et des champs. |
| `radiusPill` | longueur CSS | Arrondi des pastilles et compteurs. `"9999px"` = complètement rond. |
| `borderWidth` | longueur CSS | Épaisseur des liserés. |
| `shadowCard` | ombre CSS, ou `"none"` | Ombre portée des surfaces. `"none"` donne une interface parfaitement plate. |
| `glow` | nombre de 0 à 1 | Halo d'accent autour des boutons. `0` = aucun, `1` = franc. |
| `font` | nom de police | Police de l'interface. Un nom simple, sans guillemets. |
| `tracking` | valeur en `em` | Interlettrage. `"0.04em"` aère un rendu technique. |
| `uppercase` | `true` / `false` | Met les titres de section en capitales. |
| `texture` | `none`, `grid` ou `glow` | Fond de l'application : rien, une grille technique, ou une lueur d'ambiance. |

Les longueurs acceptées sont `0`, ou un nombre suivi de `px`, `rem`, `em`
ou `%`. `"12"` tout seul est refusé — l'unité est obligatoire, sinon la valeur
ne veut rien dire en CSS.

### Trois recettes de silhouette

**Instrument technique** — angles vifs, halo, police à chasse fixe :
```json
"traits": { "radiusCard": "2px", "radiusControl": "1px", "shadowCard": "none",
            "glow": 1, "font": "JetBrains Mono", "tracking": "0.04em",
            "uppercase": true, "texture": "grid" }
```

**Papier calme** — tout plat, arrondi généreux, aucun effet :
```json
"traits": { "radiusCard": "1rem", "radiusControl": "0.625rem",
            "shadowCard": "none", "glow": 0, "texture": "none" }
```

**Relief doux** — ombres franches, lueur discrète :
```json
"traits": { "radiusCard": "0.875rem", "glow": 0.35,
            "shadowCard": "0 8px 20px -6px rgb(0 0 0 / 0.45)", "texture": "glow" }
```

---

## 6. La lisibilité : le seul vrai piège

Un thème se dessine à l'œil, et l'œil se trompe. Un cyan néon sur noir profond
paraît éclatant pendant qu'on le règle ; le gris des légendes, lui, est devenu
illisible sans qu'on le remarque. On s'en aperçoit après deux heures de
travail, sous forme de fatigue.

Orbit **mesure** donc le contraste de votre thème à l'import, et vous signale
chaque paire problématique avec son rapport :

```
Lisibilité (dark) : textMuted sur bgPrimary donne 2.4:1,
en dessous du minimum conseillé de 3:1
```

**Ce n'est qu'un avertissement.** Votre thème est importé quand même : c'est
votre interface, et vous avez peut-être une bonne raison. Les thèmes livrés
avec Orbit, eux, n'ont pas ce droit — un test refuse la livraison d'une palette
en dessous des seuils.

### Les seuils

| Paire | Minimum | Pourquoi |
| --- | --- | --- |
| `textPrimary` sur les trois fonds | 4,5:1 | Le seuil WCAG AA pour du texte courant. |
| `textSecondary` sur `bgPrimary` et `bgElevated` | 4,5:1 | C'est du texte qu'on lit vraiment, pas de la décoration. |
| `textMuted` sur `bgPrimary` et `bgElevated` | 3:1 | Mentions discrètes. Exiger 4,5 obligerait à un gris si sombre qu'il ne se distinguerait plus du texte normal — on perdrait la hiérarchie qu'il sert à créer. |
| `accent` sur `bgPrimary` et `bgElevated` | 3:1 | L'accent porte des icônes et des bordures, pas des paragraphes. |

### Deux conseils qui évitent l'essentiel des problèmes

1. **Écartez vos fonds les uns des autres.** `bgPrimary`, `bgSecondary` et
   `bgElevated` doivent se distinguer, sinon les cartes et menus se fondent
   dans la page. Deux ou trois pas de luminosité suffisent.
2. **Ne dérivez pas `textMuted` de `textSecondary` en baissant l'opacité.**
   Choisissez-le explicitement, contre votre fond, et vérifiez le rapport.

---

## 7. Partager son thème

Rien n'est exécuté à l'import : un thème ne contient que des valeurs, jamais de
code. Orbit refuse d'ailleurs toute valeur qui pourrait s'échapper vers du CSS
arbitraire — un `font` ou un `shadowCard` contenant `;` ou `{}` est rejeté.
Partager un thème est donc sans risque, dans les deux sens.

### Entre proches : le fichier

Un thème est un fichier : envoyez-le, joignez-le à un message, déposez-le dans
un dossier partagé. Celui qui le reçoit fait Réglages → Apparence → **Importer
un thème**.

### Installer un thème de la communauté

Réglages → Apparence → **Thèmes de la communauté → Parcourir**. Chaque thème
s'affiche avec un aperçu de ses couleurs dans votre ambiance (claire ou
sombre), son auteur et sa description. **Installer** l'ajoute à vos thèmes et
l'active ; il se retire ensuite comme n'importe quel thème importé.

Rien n'est demandé au réseau avant le clic sur « Parcourir ». Le fichier
téléchargé doit avoir exactement la taille et l'empreinte SHA-256 annoncées
par le catalogue, puis passer le même contrôle qu'un import manuel.

### Publier le vôtre dans le catalogue

Le catalogue vit dans le dépôt d'Orbit, dossier `themes-dist/`. Pour y
ajouter votre thème :

1. Partez d'un thème exporté (voir § 1) et donnez-lui un `id` qui vous est
   propre, un `name`, un **`author`** et, idéalement, une `description`.
2. Décrivez **les deux ambiances** (`dark` et `light`) : quelqu'un qui
   travaille en clair doit pouvoir l'utiliser aussi.
3. Enregistrez-le sous `themes-dist/<id>.json` (le nom du fichier est
   l'identifiant).
4. Lancez `npm run export:themes`. Le script valide votre thème avec le même
   code qu'Orbit et met à jour `themes-dist/catalog.json`.
5. Ouvrez une *pull request* avec ces deux fichiers.

Le catalogue est **plus exigeant qu'un import personnel** : aucun
avertissement de lisibilité n'est accepté (§ 6), comme pour les thèmes livrés
avec Orbit. Un thème que vous gardez pour vous peut tout se permettre ; un
thème partagé doit rester lisible par tout le monde. Une fois la *pull request*
acceptée, le site se reconstruit et votre thème apparaît dans Orbit chez tous
les utilisateurs — sans nouvelle version de l'application.

Pour corriger un thème déjà publié : modifiez le fichier, relancez
`npm run export:themes`, proposez la modification. L'empreinte change, et Orbit
installe la nouvelle version au prochain clic.

---

## 8. Animer son thème : `decor`

Un thème peut apporter son animation : neige, feuilles qui tombent, pluie sur
une vitre, ciel qui suit la météo… ou une idée que personne n'a encore eue.
Il ne l'apporte **pas sous forme de code** : un thème téléchargé n'exécute
jamais rien. Il la **décrit**, en couches empilées, dans un champ `decor`
placé à la racine du fichier (à côté de `traits`, pas dedans).

```json
"decor": {
  "layers": [
    { "type": "glow", "x": 0.9, "y": 0, "radius": 0.5, "color": "#ffd27a", "rays": 12, "opacity": 0.3 },
    { "type": "particles", "shape": "leaf", "colors": ["#6fbf5a", "#9ccf62"],
      "density": 1.3, "size": [13, 24], "speed": [30, 55], "angle": 70,
      "sway": 40, "spin": [20, 70], "tumble": true, "depth": true }
  ]
}
```

La première couche est au fond, la dernière devant. Orbit dessine le décor
par-dessus l'accueil, et le réduit aux bandes du haut et du bas quand une app
est ouverte (il s'y fige pour ne pas ralentir la page). Il se fige aussi quand
l'utilisateur coupe les animations ou que son système demande moins de
mouvement.

Les thèmes livrés dans `themes-dist/` (`hiver`, `ete`, `automne`,
`printemps`, `pluie`, `pare-brise`, `meteo`) sont les meilleurs exemples :
partez de l'un d'eux.

> **Compatibilité.** Une version d'Orbit antérieure au moteur de décors
> installe quand même votre thème : elle ignore `decor` et garde les couleurs.

### Les couches

Chaque couche a un `type` et, en option, `opacity` (0 à 1) et `modes`
(`["dark"]` ou `["light"]`) pour ne la montrer que dans une ambiance — de la
neige blanche ne se voit pas sur fond clair, donnez-lui une variante grise.

Les couleurs s'écrivent `#RRGGBB`, `#RRGGBBAA` (avec opacité) ou avec le nom
d'une couleur du thème : `accent`, `bgPrimary`, `bgSecondary`, `bgElevated`,
`textPrimary`, `textSecondary`, `textMuted`, `border`. Une couleur nommée
suit l'ambiance et l'accent choisi par l'utilisateur.

Une valeur notée « intervalle » s'écrit `[min, max]` (chaque particule tire
la sienne au hasard) ou un nombre seul.

| `type` | Ce que c'est | Réglages |
| --- | --- | --- |
| `particles` | Des choses qui tombent, montent ou flottent | voir ci-dessous |
| `glow` | Un halo (soleil, lampe, lueur) | `x`, `y` (position, 0 à 1 de la fenêtre, débordement permis), `radius` (fraction de la fenêtre), `color`, `pulse` (période en s), `rays` (nombre de rayons), `raySpin` (degrés/s) |
| `disc` | Un astre plein : lune, soleil | `x`, `y`, `radius` (px), `color`, `halo` (taille du halo, en rayons), `crescent` (0 = plein, 1 = croissant fin), `bob` (flottement en px) |
| `gradient` | Un voile de couleur | `colors` (au moins deux), `angle` (comme en CSS : 180 = de haut en bas) |
| `clouds` | Des nuages qui dérivent | `count`, `color`, `y` (intervalle de hauteur, 0 à 1), `size` (largeur en px), `speed` (px/s, négatif = vers la gauche), `alpha` (intervalle) |
| `fog` | Des bancs de brume | `bands`, `color`, `y` (intervalle), `speed` |
| `stars` | Un ciel étoilé | `density`, `color`, `size`, `y`, `twinkle` (scintillement), `shooting` (étoiles filantes par minute) |
| `droplets` | Des gouttes sur une vitre, qui fusionnent et coulent | `density`, `size` (diamètre), `color`, `slide` (part des grosses gouttes qui coulent, 0 à 1), `wiper` (un essuie-glace toutes les N s, 0 = aucun), `wiperColor` |
| `lightning` | Des éclairs | `every` (intervalle en s, **7 au minimum**), `color`, `flash` (illumination de la fenêtre, **0,35 au plus**), `bolt` (dessiner le trait) |

### Les particules

La forme vient de **l'une** de ces quatre sources :

- `shape` — une forme intégrée : `circle` (point doux), `snowflake`, `leaf`,
  `maple`, `petal`, `drop`, `streak` (trait de pluie), `spark`, `star`,
  `heart` ;
- `path` — **votre propre forme**, en tracé SVG (l'attribut `d` d'un
  `<path>`), dessinée dans un carré de `pathSize` unités (24 par défaut,
  comme les icônes) ;
- `glyph` — un caractère ou un emoji : `"🍂"`, `"✦"`, `"🫧"` ;
- `image` — une petite image fournie dans `decor.images` (voir plus bas).

| Réglage | Effet | Par défaut |
| --- | --- | --- |
| `colors` | Liste de 1 à 8 couleurs, une par particule au hasard (sans effet sur `image`) | `["#ffffff"]` |
| `density` | Particules pour 100 000 px² — une fenêtre de 1366×768 en contient ~10 fois plus | 2 |
| `size` | Taille en px (longueur du trait pour `streak`) | `[3, 6]` |
| `speed` | Vitesse en px/s ; `0` = elles flottent sur place | `[30, 60]` |
| `angle` | Direction en degrés : 90 = vers le bas, -90 = vers le haut, 0 = vers la droite | 90 |
| `spread` | Écart de direction autour de `angle` | 10 |
| `sway` | Balancement latéral, en px | 0 |
| `swayPeriod` | Durée d'un balancement, en s | `[3, 6]` |
| `spin` | Rotation en degrés/s | 0 |
| `tumble` | Retournement en 3D, comme une feuille qui tombe | `false` |
| `depth` | Profondeur : les lointaines sont plus petites, lentes et pâles | `false` |
| `twinkle` | Scintillement | `false` |
| `fade` | Apparaissent et s'effacent doucement (lucioles, pollen, lumières floues) | `false` |
| `alpha` | Opacité de chaque particule | 1 |

### Vos propres images

```json
"decor": {
  "images": { "bulle": "data:image/png;base64,iVBORw0KGgo…" },
  "layers": [ { "type": "particles", "image": "bulle", "angle": -90, "speed": [20, 40] } ]
}
```

PNG, WebP ou JPEG, encodés dans le fichier (8 images, 96 Ko chacune au plus,
et le fichier entier sous 256 Ko). Pas d'adresse web : un thème ne fait
jamais de requête. Pas de SVG non plus : servez-vous de `path`.

### Un décor qui suit la météo

Au lieu de `layers`, décrivez `weather` : une liste de couches par temps.

```json
"decor": {
  "weather": {
    "clear":       [ …soleil… ],
    "clear-night": [ …étoiles et lune… ],
    "rain":        [ …nuages, pluie, gouttes… ],
    "storm":       [ …et des éclairs… ],
    "default":     [ …pour tout le reste… ]
  }
}
```

Les temps reconnus : `clear`, `partly` (éclaircies), `cloudy`, `fog`,
`drizzle` (bruine), `rain`, `storm`, `snow`. Chacun peut avoir sa variante de
nuit en ajoutant `-night`. Vous n'avez pas à tout décrire : Orbit cherche la
variante de nuit, puis le temps, puis `default`, puis `clear`.

La météo est celle de la ville réglée dans Orbit (Réglages → Apparence →
Météo) ; le sélecteur la demande dès qu'on choisit un tel thème. Orbit prend
le temps de **l'heure en cours** dans la prévision, relevée deux fois par jour.
Sans ville ni relevé, il montre `clear` (de jour ou de nuit selon l'heure).

### Les garde-fous

Ils s'appliquent quoi que dise le fichier, pour qu'un décor reste un décor :
12 couches au plus, 320 particules par couche et 700 en tout, 30 images par
seconde au plus. Les éclairs sont espacés d'au moins 7 secondes et leur flash
est atténué, par égard pour les personnes sensibles aux lumières clignotantes.
Une valeur hors bornes est refusée à l'import, avec la clé fautive et la
plage attendue :

```
decor.layers[1].density : nombre de 0.05 à 30
```

---

## 9. Présenter l'accueil : `home`

Un thème peut aussi changer la **page d'accueil** : la façon d'y présenter les
apps, et son fond. Comme `decor`, le champ `home` se place à la racine du
fichier.

```json
"home": {
  "apps": "dock",
  "background": {
    "colors": ["#0b2a33", "#0e4450", "#6e3a12"],
    "angle": 170,
    "spots": [ { "color": "#ffb34755", "x": 0.88, "y": 0.02, "size": 0.6 } ]
  }
}
```

| Réglage | Effet |
| --- | --- |
| `apps` | `row` (la rangée d'icônes d'origine), `orbit` (les apps en cercle, comme Tech), `tiles` (grandes tuiles avec le nom de l'app) ou `dock` (une barre au bas de la page, les icônes grossissent sous le curseur) |
| `background.colors` | 2 à 4 couleurs `#RRGGBB`, en dégradé |
| `background.angle` | Direction du dégradé, comme en CSS (180 = de haut en bas) |
| `background.spots` | Jusqu'à 3 taches de lumière : `color` (`#RRGGBBAA` pour l'opacité), `x`, `y` (position, fraction de l'écran) et `size` |

**Le texte de l'accueil est toujours blanc**, car il se pose aussi sur des
photos. Orbit mesure donc chaque couleur du fond, taches comprises, et refuse
celles qui ne laissent pas au texte blanc un contraste de 4,5:1 :

```
home.background.colors : « #f5f5f5 » est trop clair pour le texte blanc de l'accueil (1.1:1, il faut 4.5:1)
```

**Le choix de l'utilisateur l'emporte.** Le fond du thème remplace le fond
par défaut (« couleur d'accent »). Il disparaît dès que l'utilisateur choisit
un autre fond ou une image dans Réglages → Apparence → Page d'accueil. La
pastille du fond par défaut y montre alors le fond du thème.

Sans `apps`, un thème garde la rangée d'origine, sauf s'il reprend la texture
`grid` : il reçoit alors l'orbite, comme Tech.

---

## 10. Mémo du format

```json
{
  "orbitTheme": 1,
  "id": "mon-theme",
  "name": "Mon thème",
  "author": "Votre nom",
  "description": "Une phrase sur l'ambiance du thème.",
  "traits": {
    "radiusCard": "0.75rem", "radiusControl": "0.5rem", "radiusPill": "9999px",
    "borderWidth": "1px", "shadowCard": "none", "glow": 0,
    "font": "Inter", "tracking": "0em", "uppercase": false, "texture": "none"
  },
  "dark":  { "bgPrimary": "…", "bgSecondary": "…", "bgElevated": "…", "bgHover": "…",
             "textPrimary": "…", "textSecondary": "…", "textMuted": "…",
             "border": "…", "borderLight": "…", "accent": "…" },
  "light": { "bgPrimary": "…", "bgSecondary": "…", "bgElevated": "…", "bgHover": "…",
             "textPrimary": "…", "textSecondary": "…", "textMuted": "…",
             "border": "…", "borderLight": "…", "accent": "…" }
}
```

Facultatif : `"decor": { "layers": [ … ] }` ou `"decor": { "weather": { … } }`
pour animer le thème (§ 8), et `"home": { "apps": …, "background": … }` pour
présenter l'accueil (§ 9).

Obligatoire : `orbitTheme`, `id`, `name`, et au moins une des deux ambiances
avec ses dix couleurs. Tout le reste est facultatif — sauf pour le catalogue
de la communauté, qui demande aussi `author`, les deux ambiances et une
lisibilité sans avertissement.
