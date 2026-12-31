# Onda — tes émissions, à l’heure

App d’extension d’Orbit (≥ 1.25.2). **L’interface et la logique d’Onda sont
livrées dans cette extension** : les nouveautés qui utilisent les outils déjà
fournis par Orbit se publient sans nouvelle version d’Orbit. Une nouvelle
capacité native (comme choisir audio ou vidéo lors d’un téléchargement) demande
une mise à niveau du pont d’Orbit ; les évolutions suivantes restent ensuite
indépendantes.

## Format selon le passage

Dans la source **Liens** d’une émission, choisis le format par défaut puis
**Ajouter une règle**. Pour regarder seulement le samedi, laisse la vidéo
par défaut décochée, choisis **Vidéo**, active **Sam** et laisse les heures
vides. Pour regarder chaque soir, laisse les jours vides et règle le début
à 18 h. La fin est exclue. Une plage du samedi de 22 h à 2 h couvre aussi
le dimanche avant 2 h. La première règle applicable à l’heure locale du
passage prévu gagne. Sans passage prévu, Onda utilise l’heure de récupération.
Les épisodes déjà préparés restent dans leur format actuel.

Chaque règle peut en plus rechercher du texte dans le titre, la description
ou les deux. Par exemple, pour regarder les débats du samedi, choisis **Sam**
et saisis **débat, table ronde**. Une seule expression suffit, sans distinction
de casse ou d’accents. Si la description manque, Onda essaie de lire les
métadonnées publiques de la page de l’épisode sélectionné. En l’absence
de correspondance, Onda passe à la règle suivante puis au format par défaut.
Cette condition ne retire aucun épisode de la programmation.

## Surveillance

Onda retient ce que la liste contenait déjà : seul un épisode **apparu depuis**
est une nouveauté. Sans nouveauté, rien n’est récupéré. Avec **Une seule
publication par jour**, dès que l’épisode du jour est là — trouvé par la
surveillance ou préparé pour un passage — la recherche reprend le lendemain,
et un second passage le même jour rediffuse cet épisode. Un épisode daté de la
veille ne compte pas : celui du jour reste attendu.

## Écouter un lien une seule fois

Dans **Aujourd’hui** ou **À écouter**, colle un lien et choisis **Maintenant** :
il joue tout de suite, sans créer d’émission. Vidéo ou direct YouTube et
Facebook, radio, podcast… Un site qui ne se lit pas sur place est d’abord
récupéré, puis joué dès qu’il est prêt. Même commande au clic droit sur un lien
et dans la palette : « Onda — écouter maintenant ».

## Direct YouTube ou Facebook

Une émission de type **Direct** accepte l’adresse d’une vidéo, d’une chaîne
YouTube ou d’une page Facebook. Avec une chaîne ou une page, Onda trouve le
direct du moment ; s’il n’a pas commencé, elle réessaie toutes les 30 secondes
jusqu’à la fin du créneau. L’image s’affiche comme les autres vidéos. Le lecteur
est celui du site : pubs comprises, et certaines vidéos y sont interdites hors
de YouTube. Les directs réservés (privés, membres, groupes fermés) ne se lisent
pas, et un direct YouTube ou Facebook ne s’enregistre pas.

## Radio en direct

**Écouter maintenant** joue le direct jusqu’à ce que tu l’arrêtes. Un passage
prévu s’arrête à la fin de son créneau. Si le flux se coupe ou se fige, Onda
s’y reconnecte toute seule. Après une pause, l’écoute reprend en direct.

## Renouveler la réserve de musique

Une source « Musique » (ou jingles) qui pioche dans des liens finit par
rejouer les mêmes morceaux : Onda lit toujours le début de la liste.
Dans l'éditeur, l'étape **Renouvellement** règle la durée de conservation
(heures, jours ou semaines). Passé ce délai, Onda supprime la sélection
(sauf ce qui joue) et refait une requête sur tes liens, en piochant dans un
tiers différent de la liste : **début, milieu, fin à tour de rôle**, toujours
le même tiers, ou au hasard. Onda examine alors 50 éléments par lien.

Le renouvellement vaut aussi pour une émission normale (liens ou flux) : seule
une tranche de la liste est examinée, et elle change avec le temps. Chaque
carte indique la tranche en cours et le prochain changement, avec un bouton
**Renouveler maintenant**. Dans le lecteur de l'antenne, **⊘** écarte un
morceau pour toujours (« Tout réautoriser » dans l'éditeur de la source). Sur
une source de musique, **Part de cette source** règle son poids face aux
autres (7 contre 3 ≈ 70 % / 30 %).

Avec Orbit 1.30 ou plus, « Éléments examinés par lien » peut monter à 300
(lecture par pages de 50) ; avant, Onda reste à 50. Air Focus peut mettre
Onda en pause pendant un Boost (commandes `pauseIfPlaying` et
`resumeIfPaused`, appelables seulement par une extension autorisée).

Onda ne dépend d'aucune autre extension : l'attente d'un Boost Air Focus passe
par un outil générique d'Orbit et, sans Air Focus, elle est simplement ignorée.

## Ce que fait Onda

On choisit ce qu’on veut écouter et quand ; Onda le récupère à l’avance et le
joue à l’heure. Les fichiers ne sont gardés que le temps choisi. Pour écouter
en continu, comme une radio, on allume l’**antenne** (facultative).

- **Menu latéral** — le bouton près du logo bascule entre les icônes seules
  et les libellés. Survole une icône pour lire son nom. Onda garde ton choix.
- **Sources** : plusieurs liens par émission (YouTube, Facebook, SoundCloud,
  Mixcloud, Vimeo… via yt-dlp, fichiers audio, flux RSS), podcast, dossier de
  l’ordinateur (lu sur place), direct (radio, YouTube, Facebook).
- **Vidéo** : option par émission pour récupérer l’image avec le son lorsque la
  source propose une vidéo compatible (Orbit ≥ 1.25.5 assemble image et son
  YouTube ; avant, Onda se replie sur le son seul). Les fichiers vidéo prennent plus de
  place que l’audio. À l’écoute, trois affichages : **Cinéma** (la zone de
  contenu, plein écran possible), **Vignette** (petite fenêtre déplaçable,
  place gardée) ou **image masquée** (son seul). Onda fermée, le mini-lecteur
  garde l’image (muette, calée sur le son). Un bouton la masque.
  Dans les deux lecteurs, tire la poignée en haut à gauche pour ajuster la
  taille ou utilise les flèches du clavier quand la poignée a le focus.
  Double-clique sur la poignée pour rétablir la taille par défaut. Onda garde
  séparément la taille de la vignette et celle du mini-lecteur.
- **Choix de l’épisode** (repris d’Ondaria) : le nouveau, le plus récent, par
  date (dans le titre, avec décalage pour les rediffusions), dans l’ordre (n°
  d’épisode), au hasard sans répétition, le plus ancien, alphabétique, toujours
  le même ; plusieurs à la suite ; le même toute la journée ou N passages ;
  repli si rien ne correspond (le plus récent, au hasard, un lien de secours,
  ou **une autre émission à la place** — prise selon sa propre règle ; si elle
  n’a rien non plus, rien ne passe) ; filtres (mots, exclusions, âge, durée).
- **Surveillance** des liens : fréquence, jours, plage horaire, une
  publication par jour.
- **Horaire** : jours + heures, heures selon le jour, dates précises, période
  de validité.
- **Départ** : demander, lancer tout seul, après ce qui joue, dans la file.
- **Semaine** : un **calendrier** heure par heure sur 7 jours (ou la liste
  d’avant), avec les plages de l’antenne en fond. On y **glisse** un passage
  vers une autre heure ou un autre jour (ce passage seulement, chaque même
  jour de la semaine, ou tous les jours à cette heure), on **tire** son bord
  bas pour la durée, on **clique** pour le détail (écouter, préparer, déplacer
  au clavier, retirer ce passage) et dans une case vide pour **créer** une
  émission à ce moment. Chaque changement s’annule d’un clic ; les passages
  déplacés ou retirés restent visibles (et effaçables) dans l’éditeur de
  l’émission. Ce qui passera et ce qui manque ; vérification automatique du
  lendemain chaque soir.
- **Antenne** : de la musique en continu selon des **rotations** (suite
  d’étapes rejouée en boucle : musique ×3, jingle, l’heure, la météo, autre…),
  chacune avec sa plage (jours, heures, y compris après minuit) ; la plus
  précise pour l’heure l’emporte. Repliée, une rotation tient sur une ligne
  (plage et étapes en pastilles) ; les sections de la page se replient aussi. Les morceaux viennent des sources
  « Musique », « Jingle » et « Autre » sans horaire (réserve renouvelée d’elle-
  même ; sans source, Onda compose). **Annonce de l’heure** à l’heure pile, à
  la demi-heure ou au quart, entre deux morceaux ou par-dessus la musique, avec
  un jingle avant si on veut et un texte libre (`{heure}`, `{nom}`, `{jour}`).
  **Studio voix** (idée du Studio d’Ondaria) : une source « Voix (TTS) »
  (catégorie Jingle, ou Autre pour un message) — un texte (`{station}`,
  `{nom}`, `{jour}`, `{date}`, `{demain}`, `{heure}`) dit par la voix d’Onda,
  posé sur un fond musical et des effets (souffle, signature, carillon, ding)
  composés par Onda, volumes et temps réglables, sept modèles. Onda en
  fabrique un **vrai fichier** (Orbit ≥ 1.25.5 : `tts.render` puis mixage
  hors ligne et `files.write`), refait quand le texte, le mixage ou le jour
  (variables du jour) changent ; il passe comme tout jingle. Orbit plus ancien
  ou aucune voix capable d’écrire un fichier : dit en direct.
  Les émissions passent à leur heure, puis l’antenne reprend. Allumage
  automatique au début des plages (éteinte à la main, elle attend la plage
  suivante) ; commandes « allumer / éteindre l’antenne » pour la palette et les
  automatisations d’Orbit.
- **Voix d’Onda** (Réglages → Voix, Orbit ≥ 1.27.0) : Ma matinale, l’heure et
  les jingles sont lus par une voix **française** par défaut, même si la voix
  choisie dans Orbit parle une autre langue. Au choix : la voix d’Orbit, une
  langue (la voix installée dans cette langue) ou une voix précise, et son
  locuteur ; une voix différente possible pour Ma matinale, les annonces et
  les jingles, et pour chaque jingle du Studio. Changer de voix refait les
  jingles fabriqués. Orbit plus ancien : voix d’Orbit.
- **Enchaînements** au choix (musique composée, dossier, webradio), **Ma
  matinale**, **magnétoscope**, **écouter plus tard**, minuterie de sommeil,
  reprise, vitesse, saut des silences, volume égalisé, conservation réglable.

## Fichiers

| Fichier | Rôle |
|---|---|
| `manifest.json` | App, permissions, commandes (palette, clic droit, automatisations) et outil de l’assistant |
| `app.html`, `styles.css`, `app.js`, `ui.js` | Interface |
| `calendar.js` | La Semaine en calendrier (glisser, étirer, créer, annuler) |
| `lib.js` | Logique pure (horaires, choix, filtres, flux…) — testée par `test/onda-extension.test.js` |
| `engine.js` | Horloge, récupération, surveillance, semaine, conservation |
| `player.js`, `music.js`, `voice.js`, `studio.js` | Lecteur (antenne comprise), musique composée (en direct ou hors ligne), effets et voix en direct, fabrication des jingles voix |
| `direct.js` | Lecteur des directs YouTube et Facebook (cadre sur `docs/onda/direct.html`, publiée avec les extensions) |
| `store.js`, `host.js` | Mémoire (`data.json` de l’app) et pont vers Orbit |

## Publier

```bash
node scripts/export-extensions.cjs onda   # ZIP + catalogue
git push                                   # GitHub Pages → mise à jour automatique
```

Augmenter `version` dans `manifest.json` à chaque publication : Orbit ne met à
jour que vers une version plus récente.
