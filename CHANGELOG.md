# Notes de version

Ce fichier est la source unique des notes de version : il alimente l'onglet
« À propos » dans l'application **et** le texte de la release GitHub. Une
version sans section ici ne peut pas être publiée (`npm run release` refuse).

Format : une section `## [X.Y.Z] — AAAA-MM-JJ` par version, puis des
sous-sections `### Ajouté` / `### Modifié` / `### Corrigé` / `### Sécurité`.
La plus récente en premier.

## [1.30.1] — 2026-12-24

### Ajouté

- **Centre de santé** (Réglages → Santé) : mémoire et données utilisées par chaque app ouverte, mise en veille des apps inactives en un clic, état des moteurs (yt-dlp, ffmpeg, Piper, LanguageTool) et mise à jour de yt-dlp.
- **Économie de données** (Réglages → Santé) : n’affiche pas les images de plus de 400 Ko et bloque la lecture automatique des vidéos. Réglable app par app.
- **Créer une extension** (Réglages → Extensions) : Orbit écrit un modèle prêt à modifier, l’installe, le vérifie et le recharge à chaque enregistrement. Aussi en ligne de commande : `npm run extension`.
- Avant d’installer une extension, Orbit affiche les accès qu’elle demande (téléphone, bases de données, notes, dossiers…). Une mise à jour automatique qui en réclame de nouveaux attend votre accord.

### Modifié

- L’application est nettement plus légère à télécharger et à installer : les composants en double et les pilotes de carte graphique inutilisés n’y sont plus.
- Les polices de l’interface sont incluses dans Orbit : plus aucune requête à Google au lancement, et le même affichage hors ligne.
- Installer une extension ne fige plus la fenêtre, et ne dépend plus d’un outil du système.

### Sécurité

- Electron 45.8.2, et mise à jour de `mysql2`, `parse5` et `dompurify` (vulnérabilités publiées).
- L’interface n’exécute plus que le code livré avec Orbit (Content-Security-Policy).
- Après cinq codes de verrouillage erronés, Orbit impose une attente croissante, conservée après un redémarrage. Remplacer un code exige d’être déverrouillé.
- Les moteurs Piper et LanguageTool sont vérifiés par empreinte SHA-256 avant installation.
- Text Snippets 1.5.1 : libellé manquant pour les lecteurs d’écran.

## [1.30.0] — 2026-12-22

### Ajouté

- Une extension peut en commander une autre (outil `apps`, permission `apps`) : seules les commandes que l’extension cible a déclarées `external` sont appelables, et une cible absente n’empêche jamais l’appelante de fonctionner.
- `media.list` accepte `start` : une liste se lit par pages de 50, au-delà du plafond d’une page.
- Onda 2.16.0 renouvelle sa sélection de musique et ses émissions (durée de conservation, début, milieu ou fin de liste, jusqu’à 300 éléments par lien), écarte un morceau pour toujours et règle le poids de chaque source de musique.
- Air Focus 3.3.0 peut mettre Onda en pause pendant un Boost.
- Text Snippets 1.5.0 : variables (`{date}`, `{heure}`…), import et export. Web Clipper 1.2.0 : étiquettes et export filtré. Page to Markdown 1.2.0 : sélection seule. QR Code 1.2.0 : Wi-Fi, carte de visite, SVG. Pipette 1.3.0 : historique et palette CSS ou Tailwind. Notes 2.2.0 : recherche dans toutes les notes de site et rappel daté.

## [1.29.1] — 2026-12-19

### Ajouté

- Démarrage automatique à l’ouverture de session dans Paramètres → Général.
- Ctrl + Maj + clic ouvre un lien dans un onglet libre. Maj + clic ouvre une fenêtre détachée.
- Onda 2.12.0 permet de choisir le format audio ou vidéo d’une même émission selon le jour et l’heure du passage.

### Corrigé

- Orbit tient compte du démarrage minimisé et reste accessible lorsqu’une application lui transmet un lien.
- Les fenêtres de connexion conservent leur session et les contrôles des fenêtres secondaires.
- Téléphone Orbit 2.2.1 affiche l’accès rapide même sans application épinglée. Orbit vérifie la disponibilité du téléphone après connexion Wi-Fi.

### Sécurité

- Orbit demande confirmation avant de transmettre un lien de retour à une application externe et filtre les protocoles sensibles.

## [1.29.0] — 2026-12-18

### Ajouté
- Avec **Orbit Phone 2.2.0**, le nom du réseau Wi-Fi et celui des appareils
  Bluetooth connectés apparaissent sur l’accueil, dans les réglages et dans
  le panneau flottant quand Android les fournit. Un clic sur le nom ouvre
  les réglages correspondants dans le miroir. L’extension se met à jour
  depuis le magasin d’Orbit.

### Modifié
- **Orbit Phone** propose des réglages plus lisibles répartis en sept
  rubriques. Le panneau flottant regroupe les connexions sous le nom du
  téléphone et réserve les explications à la page principale.
- **Barre latérale** — un trait coloré et un fond teinté signalent
  l’application active. Seules les applications en veille sont grisées.
  En mode concentration, Air Focus réduit légèrement les autres icônes
  tout en conservant leurs couleurs.

## [1.28.1] — 2026-12-18

### Corrigé
- Clic droit : le menu contextuel d'une app d'extension (Orbit Phone…) et
  celui des pages s'ouvrent à la bonne position et ne ratent plus leurs
  clics ; les zones cliquables d'une extension flottante au-dessus d'une
  page sont mieux détectées.

## [1.28.0] — 2026-12-17

### Ajouté
- Extensions : `lang: "auto"` pour la lecture vocale — Orbit reconnaît la
  langue du texte (français, anglais, malgache, espagnol, allemand, italien,
  portugais) et prend la voix installée dans cette langue ; langue
  incertaine : la voix des réglages. `tts.voices` donne aussi le nom des
  locuteurs d'une voix à plusieurs (« Jessica », « Pierre »…).
- Notes 2.1.0 : bouton « Écouter la note », lue dans sa langue (une note en
  malgache par la voix malgache, même si la voix d'Orbit est française).
  Le Markdown, le code et les adresses ne sont pas lus ; une note longue est
  lue en entier.
- Onda 2.10.0 : une voix par usage (Ma matinale, annonces de l'antenne,
  jingles), une voix propre à chaque jingle du Studio, et le choix du
  locuteur ; un bouton pour écouter chaque voix.
- Air Focus 3.2.0 : choix du locuteur pour les pauses guidées.

### Corrigé
- Extensions : un locuteur qui n'existe pas dans une voix est remplacé par
  le premier au lieu de faire échouer la synthèse.

## [1.27.0] — 2026-12-17

### Ajouté
- Extensions : une extension peut choisir sa voix, sans toucher aux réglages
  d'Orbit. L'outil `tts` accepte `lang` (une voix installée dans cette
  langue) et `voice` (une voix précise), et `tts.voices` donne les voix
  installées et la voix par défaut. Une voix absente ne fait jamais échouer
  la lecture : Orbit retombe sur la langue, puis sur sa propre voix. Ouvert à
  toutes les extensions (voir le guide des extensions).
- Onda 2.9.0 : Réglages → Voix. Ma matinale, l'heure et les jingles sont lus
  en français par défaut, même quand la voix d'Orbit parle une autre langue.
  Au choix : la voix d'Orbit, une langue ou une voix précise ; changer de voix
  refait les jingles fabriqués.
- Air Focus 3.1.0 : choix de la voix des pauses guidées (français par
  défaut), avec un bouton pour l'écouter.

### Corrigé
- Extensions : la langue demandée pour un fichier voix (`tts.render`) se
  perdait en route ; elle est maintenant appliquée.

## [1.26.1] — 2026-12-17

### Corrigé
- Lecture vocale : la voix choisie lit toujours. Orbit la remplaçait par une
  autre voix installée « dans la langue de la page », d'après la langue que
  la page déclare — souvent fausse (site malgache déclaré en français, site
  français déclaré en anglais) : une voix malgache cédait la place à une voix
  française. Seule une page traduite par Orbit, ou un site qui précise la
  langue de sa phrase, change encore de voix. Les sons des extensions (Onda)
  gardent aussi la voix choisie.

## [1.26.0] — 2026-12-16

### Ajouté
- Lecture vocale : catalogue de voix découvert sur Hugging Face, sans
  liste figée dans Orbit — une nouvelle voix publiée apparaît sans mise à
  jour. Relu au plus une fois par jour à l’ouverture de Réglages → Lecture
  vocale (ou sur « Actualiser ») et gardé en cache hors ligne. Recherche par
  langue, pays ou nom, filtres par moteur et par licence, extrait à écouter
  avant de télécharger, dépôt Hugging Face ajoutable à la main.
- Trois moteurs locaux : **Piper** (toutes les voix officielles, plus les
  voix communautaires ; choix du locuteur pour les voix à plusieurs
  locuteurs), **MMS** (plus de 1 100 langues, usage non commercial) et
  **MG-Voca** (malgache, voix de femme et d’homme, nombres et dates dits en
  malgache).
- Téléchargement vérifié (taille et empreinte SHA-256) ; le moteur Piper
  s’installe avec la première voix Piper. Nouvel emplacement « Voix
  téléchargées » dans Réglages → Stockage.
- Changer de voix en un geste : **Alt+⇧+L** (⌘⇧L sur macOS) ou « voix »
  dans la recherche Alt+K — les voix installées, la voix actuelle cochée ;
  la voix choisie dit bonjour aussitôt.

### Modifié
- Le catalogue des voix n’est plus chargé au démarrage : ni par l’interface
  (module à part, chargé à l’ouverture de la palette des voix ou des
  réglages), ni par le processus principal (le nom d’une voix vient de ses
  propres fichiers).
- Code mort retiré : ancienne liste figée de voix Piper, ancien moteur MMS,
  ancien choix de voix par langue, fonctions plus appelées.

### Sécurité
- `semver` 7 forcé en 7.8.6 (ReDoS dans l’analyse des plages de versions,
  GHSA-rfgr-cjwv-66j6) : `npm audit` ne signale plus rien.

### Corrigé
- Voix MMS inintelligible : il manquait le jeton « blanc » entre les
  caractères, et l’espace était perdu à la lecture de la liste des jetons.

## [1.25.12] — 2026-12-15

### Ajouté
- Les fonds d’écran tirés d’un dossier peuvent changer à chaque ouverture de
  l’accueil, selon le réglage du profil.

### Corrigé
- Le fond d’écran d’un dossier reste affiché pendant l’intervalle choisi,
  même après avoir quitté l’accueil ou redémarré Orbit.
- Les liens des extensions et les informations de l’application pointent vers
  le site officiel d’Orbit.

### Modifié
- La palette de commandes, le mode lecture et l’assistant se chargent à la
  demande. La barre latérale regroupe les relevés de mémoire des apps.

### Sécurité
- Orbit applique les mêmes restrictions aux commandes internes des sites
  intégrés et des fenêtres détachées. La navigation des pages d’extension
  reste dans leur extension.

## [1.25.11] — 2026-12-15

### Ajouté
- Page d’accueil : choix d’un fond propre à chaque profil — photos d’un dossier
  local avec rotation réglable, fond du bureau synchronisé automatiquement,
  ou image du jour Bing mise en cache sur l’ordinateur. Les dossiers restent
  configurés localement et ne sont pas envoyés avec la synchronisation des
  profils.

## [1.25.10] — 2026-12-15

### Corrigé
- Les voix Piper rééditées au format 1.5 (téléchargées par un autre
  programme dans un dossier de voix partagé) arrêtaient net la lecture :
  Orbit en adapte les réglages pour son moteur, la voix est identique.
- Réglages → Stockage : un dossier qui n'est qu'un lien vers le dossier
  actuel est refusé. « Déplacer » y aurait pris chaque fichier pour son
  propre doublon et l'aurait supprimé.

## [1.25.9] — 2026-12-15

### Ajouté
- Réglages → Stockage : où Orbit range ses fichiers (voix, modèles d'IA,
  données des extensions, sessions, cache), combien ils pèsent, et un bouton
  pour ouvrir chaque dossier. Les voix Piper, le moteur Piper, le modèle
  malgache, les modèles de l'assistant et les données des extensions peuvent
  vivre dans un autre dossier : soit en y déplaçant les fichiers (un fichier
  déjà présent n'est pas recopié, le doublon est supprimé), soit en utilisant
  tel quel le dossier d'un autre programme — par exemple ses voix Piper, pour
  ne plus les télécharger une fois par projet.
- Lecture vocale : ElevenLabs (voix du nuage, clé d'API personnelle chiffrée
  par le trousseau du système). Choix de la voix et du modèle, caractères
  consommés affichés ; sans réseau ou quota épuisé, Orbit lit avec la voix du
  système. Les voix Piper trouvées dans le dossier des voix apparaissent même
  si elles ne sont pas au catalogue d'Orbit.
- Réglages → Navigation : zoom par défaut (de 50 % à 200 %). Il s'applique à
  l'ouverture des apps, pages volantes, fenêtres et pop-ups ; une app zoomée
  à la main garde son zoom, et Ctrl 0 la ramène au zoom par défaut.
- Extensions : outils `files.location` et `files.reveal` (dossier de l'app,
  sa taille, l'ouvrir dans le gestionnaire de fichiers).

### Corrigé
- Le bouton de téléchargement posé sur les vidéos échouait à chaque clic
  (« Error: forbidden »). Il fonctionne, et la pastille, le clic droit et la
  barre passent désormais par la même décision : yt-dlp pour une page de
  vidéo, moteur accéléré pour un fichier vidéo direct (comme « Télécharger le
  lien… »), navigateur pour une vidéo fabriquée par la page.
- Des sites affichaient « caméra / micro bloqué » sans qu'Orbit pose la
  question : l'état « pas encore demandé » ne leur parvenait pas.
- « Désinstaller Piper » effaçait aussi toutes les voix ; il ne retire plus
  que le moteur, et ne touche jamais un dossier choisi par l'utilisateur.

## [1.25.8] — 2026-12-14

### Corrigé
- Orbit comme navigateur par défaut sous Linux (AppImage) : le choix se
  perdait à chaque mise à jour. Le raccourci d'une AppImage change de nom avec
  la version, et le système retombait alors sur un autre navigateur sans rien
  dire. Au démarrage, Orbit reporte désormais ce choix sur son nouveau
  raccourci, sans jamais toucher à un autre navigateur que vous auriez choisi.
- Réglages → « Ouvrir avec » : une AppImage choisie comme navigateur par
  défaut est maintenant reconnue comme telle.
- Quand Orbit est le navigateur par défaut, « Ouvrir dans le navigateur » (et
  les liens réglés pour partir vers le navigateur) ouvrent le lien
  directement dans Orbit, en page volante, au lieu de faire un détour par le
  système.

## [1.25.7] — 2026-12-11

### Corrigé
- Vidéos Messenger / Facebook qui s'arrêtaient sur « Vidéo illisible » sous
  Linux. Certains pilotes graphiques annoncent un décodage AV1 matériel qui
  plante (mesuré sur Intel Tiger Lake, pilote VA-API iHD 24.1). Sous Linux,
  Orbit indique maintenant aux sites qu'il ne lit pas l'AV1 : ils envoient du
  VP9 ou du H.264, toujours décodés par la carte graphique.
- Bandeau « Vidéo illisible » et autres pannes de lecture : il ne s'affiche
  plus pour une vidéo cachée que le site précharge, ni pour une panne dont le
  site se remet seul en moins de 2 secondes, et il disparaît quand la vidéo
  repart. Le journal Diagnostics note le message exact du lecteur, pour
  savoir quel décodeur a lâché.

## [1.25.6] — 2026-12-11

### Corrigé
- Enregistrement d'écran sous Linux : « Micro + son du système » ne gardait
  que le micro. Chromium ne propose pas les entrées « Monitor of … » de
  PulseAudio / PipeWire ; le studio crée maintenant, le temps de la prise, une
  entrée qui recopie la sortie son par défaut (retirée à la fermeture). Le son
  système est capté sans traitement de voix (ni annulation d'écho, ni
  débruitage), et un message prévient s'il reste introuvable au lieu de livrer
  une vidéo sans lui.
- Téléchargement par clic droit (« Télécharger le lien… », « Enregistrer
  l'image… ») : il passe désormais par le même moteur que la section
  Téléchargements (connexions multiples, reprise, plafonds de débit, classement
  par type), avec les cookies de l'app et le Referer de la page. Si un serveur
  refuse ce moteur, le navigateur prend le relais, sans doublon dans la liste.
  Les téléchargements lancés par la page elle-même suivent aussi le classement
  par type.
- Bouton de téléchargement posé sur les vidéos : sur un fil (Facebook, X,
  Instagram, Reddit, accueil YouTube), il envoyait l'adresse du fil au lieu de
  celle de la vidéo, et le téléchargement échouait. Il prend maintenant le lien
  de la publication qui contient la vidéo, se pose sur la vidéo visible (celle
  qui joue d'abord) au lieu de la première du document, s'efface quand aucune
  vidéo n'est à l'écran, et reste visible en plein écran.

### Sécurité
- Bouton vidéo : seul un lien du même site que la page peut décider de ce qui
  est téléchargé ; une page ne peut plus faire télécharger, au clic, la vidéo
  d'un autre site avec les cookies de l'utilisateur pour ce site.
- Referer des téléchargements par clic droit selon la règle des navigateurs :
  l'origine seule vers un autre site, rien d'une page https vers un lien http.

## [1.25.5] — 2026-12-09

### Ajouté
- Deux outils génériques pour les extensions : `tts.render` (un texte → un
  fichier WAV, avec la voix choisie dans Réglages → Lecture vocale — Piper,
  MMS, ou espeak-ng / la voix de macOS ou de Windows — sans couper la lecture
  en cours) et `files.write` (un fichier audio fabriqué par l'app, 60 Mo au
  plus). Onda s'en sert pour fabriquer de vrais jingles voix.

### Corrigé
- Téléchargement vidéo des extensions (Onda « Récupérer la vidéo ») :
  « Requested format is not available » sur YouTube, qui ne propose presque
  plus de fichier image et son déjà assemblés. Avec ffmpeg, Orbit prend
  l'image (720p au plus, H.264 d'abord) et le son séparément et les assemble
  en MP4 lisible ; sans ffmpeg, il garde les fichiers déjà assemblés.

## [1.25.4] — 2026-12-09

### Corrigé
- Surfaces flottantes de plusieurs extensions (mini-lecteur d'Onda, dock du
  Téléphone, carte d'Air Focus) : toutes couvraient la fenêtre au même
  niveau, et la dernière pouvait intercepter les clics des autres — le
  mini-lecteur d'Onda restait inerte. Celle qui prend la souris passe
  devant ; deux zones se chevauchent : la plus petite l'emporte.

## [1.25.3] — 2026-12-09

### Corrigé
- Surfaces flottantes des extensions (`overlay`) : la couche transparente
  reprend bien `pointer-events: none` dès que le curseur quitte la zone
  déclarée ou qu'une modale se ferme, évitant de bloquer les clics sur Orbit.
- Suivi du curseur au-dessus des pages web (`extapps:trackCursor`) accéléré
  à 60 Hz (`16 ms`) pour que les mini-lecteurs et widgets flottants captent
  immédiatement le clic sans traverser vers la page dessous.

## [1.25.2] — 2026-12-09

### Ajouté
- Onda peut récupérer et lire les vidéos des émissions en plus de l’audio,
  avec un réglage par émission. Les téléchargements yt-dlp d’Onda suivent le
  réglage « Utiliser ma session » et n’emploient que les cookies du domaine
  demandé.
- Les icônes d’extensions épinglées dans la barre du haut sont plus grandes.

### Corrigé
- La lecture Markdown et les aperçus de l’éditeur utilisent davantage la
  largeur disponible ; la colonne d’édition centrée est élargie.
- Onda ne redemande plus une émission déjà réservée après la musique
  d’enchaînement et ne l’ajoute plus une deuxième fois à la file.

## [1.25.1] — 2026-12-07

### Corrigé
- Extension renommée (« Sticky Notes » devenue « Notes ») : elle est
  reconnue sous son ancien nom, mise à jour au lieu d'être installée une
  seconde fois. Une extension déclare ses anciens noms (`orbit.formerNames`).
- Apps d'extension à la même échelle qu'Orbit : la taille de base (Police,
  Échelle de l'interface) et les réglages d'apparence leur sont transmis.
- Surface flottante : le panneau qui s'ouvre depuis une pastille (dock du
  Téléphone) reçoit bien la souris.
- Surfaces flottantes au-dessus d'une page web (dock du Téléphone, carte
  d'Air Focus…) : le clic tombait sur la page derrière, Orbit ne voyant pas
  la souris au-dessus d'un site. La position du curseur est désormais suivie
  tant qu'une surface a des zones cliquables, et une carte apparue sous un
  curseur immobile est cliquable tout de suite.

### Sécurité
- Fichiers servis aux apps d'extension : CORS limité à l'origine de l'app
  propriétaire.

## [1.25.0] — 2026-12-04

### Ajouté
- **Apps d'extension** : une extension peut maintenant porter une app
  complète (interface, logique, lecteur) dans son ZIP. Orbit l'affiche et lui
  prête des outils génériques selon son manifeste (réseau, yt-dlp, fichiers,
  dossiers choisis, notifications, voix, Air Focus), plus palette, clic droit,
  automatisations, assistant, mini-lecteur et cartes. Corriger une app ne
  demande plus de nouvelle version d'Orbit, et sans l'extension rien n'en
  reste.
- **Mise à jour automatique des extensions** : une version publiée au
  catalogue s'installe d'elle-même (au démarrage puis toutes les six heures),
  après les mêmes contrôles de taille et d'empreinte. Désactivable dans
  Réglages → Extensions.
- **Onda 2** (extension) : plusieurs liens par émission, choix de l'épisode
  comme Ondaria (par date avec décalage, dans l'ordre, au hasard sans
  répétition, plus ancien, alphabétique, toujours le même, nouveau), rythme,
  repli si rien ne correspond, filtres, surveillance des liens, dossiers de
  l'ordinateur, plusieurs heures et heures selon le jour, dates précises,
  période de validité, départ (demander, automatique, après ce qui joue, en
  file), vérification de la semaine et du lendemain, nouvelle présentation.
  **Catégories** comme dans Ondaria (Émission, Musique, Jingle, Autre) : une
  source Musique (dossier, liens, playlists…) n'a pas besoin d'horaire et sert
  entre deux émissions, une source Jingle peut passer avant chaque émission.
  Nouvelle présentation : pochettes (podcast, miniature YouTube, ou pochette
  aux couleurs de l'émission), accueil à ton prénom selon le moment de la
  journée, menu actif bien marqué, « En écoute » dans la barre latérale.
- La barre d'Orbit affiche le nom et l'icône de l'app d'extension ouverte.
- **Zoom des apps d'extension** : Ctrl +/−/0, Ctrl + molette et les boutons de
  zoom de la barre règlent l'app affichée (retenu par app).

- **Toutes les apps sortent d'Orbit** : Notes, Base de données, API,
  Téléphone et Air Focus portent maintenant tout leur code dans leur
  extension (Notes, Base de données, API et Téléphone gardent leur interface
  React, construite dans le ZIP). Sans ces extensions, Orbit n'en contient
  plus une ligne ; installées, elles se mettent à jour d'un push.
- Outils génériques pour toutes les extensions : surface flottante (dock du
  Téléphone, panneau d'Air Focus), pastille et notifications dans la cloche,
  recherche dans la palette, ouverture des fichiers (.http, .sql, .sqlite…),
  raccourci Alt+lettre, « Ne pas déranger » et mode concentration, canaux
  d'Orbit ouverts nommément par permission.

### Modifié
- Onda n'est plus intégrée à Orbit : tout son code est dans son extension.
  Les données d'Onda 1 sont reprises au premier lancement.
- Les données d'API (collections, environnements, historique), de Base de
  données (favoris, historique, diagrammes) et d'Air Focus (réglages,
  statistiques) passent dans le dossier de leur app ; reprises
  automatiquement, et toujours incluses dans la sauvegarde.
- Air Focus : « Ma musique » devient un dossier choisi (au lieu de fichiers).
- Sélectionner une app de la barre latérale referme l'app d'extension
  affichée.
- Automatisations : l'action « Commande d'une app d'extension » remplace les
  actions propres à Onda (les anciennes restent exécutées).
- Assistant : outils `list_extension_apps` et `extension_app` à la place de
  l'outil `onda`.

### Sécurité
- Une surface flottante exige la permission `overlay` et ne peut réclamer plus
  de 60 % de la fenêtre ; les dossiers choisis refusent les liens symboliques
  qui en sortent ; une app n'atteint que les canaux d'Orbit que sa permission
  nomme.
- Le pont des apps d'extension n'est servi qu'au cadre principal de leur page
  (origine vérifiée à chaque appel), outil par outil selon le manifeste ; les
  dossiers de l'utilisateur ne sont lisibles qu'après son choix, en lecture
  seule, et les fichiers sont servis par des adresses à jeton.

## [1.24.0] — 2026-12-04

### Ajouté
- **Onda, vos émissions à l'heure** (nouvelle extension) : podcasts, chaînes
  YouTube & co, radios en direct, fichiers audio. L'épisode est récupéré à
  l'avance, une notification « C'est l'heure » le lance d'un clic. Deux
  émissions proches s'enchaînent avec de la musique (générée, dossier perso ou
  webradio) après une question — Oui, Non, Toujours, Jamais. **Ma matinale**
  (météo Open-Meteo + émissions, lue par la voix d'Orbit), **mode réveil**
  (lecture automatique, volume progressif), **magnétoscope** pour les directs,
  **écouter plus tard** au clic droit, reprise à la seconde, vitesse, saut des
  silences, volume égalisé, minuterie de sommeil, import / export OPML des
  podcasts, émissions manquées, attente de la fin d'un Boost Air Focus. Conservation au choix (après écoute, 1 à 30 jours, plafond de
  place). Outil `onda` pour l'assistant, entrées de palette, actions
  d'automatisation.

### Sécurité
- Onda : réponses lues par morceaux avec plafond (un direct pris pour un flux
  ne remplit plus la mémoire), enregistrements plafonnés, ffmpeg limité aux
  protocoles réseau, et l'assistant ne peut pas viser le réseau local.

### Corrigé
- Lint : deux clés de traduction en double dans l'assistant, un import inutilisé.

## [1.23.0] — 2026-12-03

### Ajouté
- **Agent « Général » dans l'assistant** : une discussion libre, sans domaine
  ni personnage — le bon choix pour une question ordinaire, la page jointe ou
  les actions dans Orbit. Il est en tête de liste (onglet Agents) et c'est
  le choix par défaut d'une nouvelle installation ; les agents spécialisés
  (Rédacteur, Développeur, Traducteur…) restent là pour profiter de leur
  compétence.
- **Copier les réponses de la fenêtre de correction** (`Alt+Maj+I`, onglet
  Discuter) : chaque réponse a désormais « Copier » et, quand la fenêtre a été
  ouverte depuis un champ, « Insérer dans le champ ».
- **Clic droit dans l'interface d'Orbit** : Copier, Couper, Coller et Tout
  sélectionner sur un texte sélectionné ou dans un champ (assistant, fenêtres
  de relecture…). Auparavant, le clic droit n'y faisait rien.

### Modifié
- **Sélecteur d'apps et de profils (`Alt+Page↓/↑`, avec ⇧ pour les
  profils)** : plus de délai. Tant qu'Alt est tenu, la pastille reste ouverte
  et on choisit tranquillement ; l'app ou le profil s'ouvre au relâchement
  d'Alt (ou sur Entrée), comme Alt+Tab. Cela marche aussi quand le focus est
  dans une page, où le relâchement d'Alt n'était jusqu'ici jamais vu — seul
  le minuteur validait. Échap annule et rend le focus à la page.
- **Air Focus devient un panneau d'Orbit, le même partout** : il s'ouvre sur
  l'accueil, dans les apps natives et sur n'importe quelle page, par l'icône
  de l'extension, `Alt+A` (même quand le focus est dans une app) ou la palette
  (« Air Focus : ouvrir le panneau », « respirer 1 min »). Avant, chaque page
  avait son propre panneau et rien ne s'ouvrait hors d'une page. Une seule
  jauge d'énergie, qui suit l'activité réelle de l'ordinateur — y compris le
  travail fait dans les apps. Les réglages et statistiques de l'ancienne
  version sont repris au premier lancement. Extension Air Focus 2.0.0
  (nécessite cette version d'Orbit) : elle n'injecte plus rien dans les pages.

### Maintenance
- Code mort retiré (dix fonctions exportées jamais appelées) ; dépendances de
  production sans vulnérabilité connue (`npm audit`).

## [1.22.3] — 2026-12-03

### Ajouté
- **L'assistant agit dans Orbit** : avec un fournisseur qui gère les outils
  (OpenAI, Anthropic, Groq, OpenRouter, Mistral, Ollama…), il peut lire la
  page affichée, ouvrir une app, ouvrir une adresse **à côté**, mettre des
  apps côte à côte ou en veille, créer une app, une note, une automatisation,
  garder une page pour plus tard, et même cliquer ou remplir un champ dans une
  page. Chaque action qui change quelque chose s'affiche en carte
  **Faire / Annuler** ; agir dans une page est toujours confirmé, les mots de
  passe ne sont jamais remplis.
- **Joindre la page** à une question, en un clic dans la discussion. Les pages
  privées et celles qui passent par Tor ne sont jamais lues.
- **« ? question » dans Alt+K** : pose une question sur la page affichée sans
  ouvrir la discussion d'abord.
- **Serveur MCP local** (Réglages → Assistant IA) : Claude Desktop, Claude
  Code, Cursor… pilotent Orbit avec les mêmes outils. Désactivé par défaut,
  n'écoute que sur 127.0.0.1, un **jeton révocable par client** avec ses
  niveaux d'accès, confirmation dans Orbit avant chaque action, journal
  d'activité. Coffre, bases de données et téléphone restent hors de portée.
- **Conseils d'utilisation**, calculés localement et sans IA : raccourci
  quand on change d'app à la souris, écran partagé quand on fait l'aller-retour
  entre deux apps, veille d'une app oubliée, site visité souvent à transformer
  en app, app ouverte chaque jour à la même heure à automatiser. Un conseil au
  plus toutes les 20 minutes, chacun désactivable.
- **Lire plus tard** : Alt+K → « Lire plus tard » garde la page affichée ;
  `rl` dans la palette liste les pages à lire.
- **Historique du presse-papiers** (facultatif) : `cb` dans la palette. En
  mémoire seulement, jamais les secrets du coffre ni ce qui ressemble à un mot
  de passe ou à une clé d'API.

### Amélioré
- **Air Focus 1.2.0 — un son enfin à la hauteur** : plus aucune boucle de
  8 ou 16 s. Ambiances et musique sont des flux de segments toujours
  différents, fondus l'un dans l'autre. Les ambiances sont refaites
  (vraies gouttes, vagues qui se brisent, oiseaux, grillons, crépitements,
  brouhaha de café, avec stéréo et réverbération). La musique est composée en
  direct : piano, piano électrique, nappes, basse, cloches, batterie lo-fi
  feutrée selon l'onde. Les battements sont accordés sur la musique, et un
  mode **Enceintes** (pulsation douce) remplace le binaural sans casque.
- **Air Focus 1.3.0 — joué par Orbit, comme dans Opera Air** : le son n'est
  plus lié à la page. Le Boost survit à la veille, au rechargement ou à la
  fermeture de l'app, et une page rouverte le retrouve.
  - **Ne pas déranger** automatique pendant un Boost, rétabli à la fin ;
  - **Mode concentration** : les autres apps de la barre s'estompent ;
  - **Ma musique** : vos fichiers audio à la place de la musique générée ;
  - Boost lancé ou arrêté depuis la **palette** ou par l'**assistant**
    (nouvel outil `focus_boost`), touches média du système ;
  - le **coach** propose une minute de respiration après 1 h 30 sans pause.
  - un Boost lancé depuis l'assistant ou la palette compte aussi dans les
    statistiques d'Air Focus.

### Corrigé
- Air Focus manquait au guide utilisateur ; le lint repasse sous son seuil.

## [1.22.2] — 2026-11-29

### Ajouté
- **Modifier les documents** : un bouton **Modifier** dans la visionneuse
  pour les fichiers Markdown, texte et code. Éditeur complet : aperçu côte à
  côte qui suit le défilement, barre d'outils et raccourcis, menu « / » pour
  insérer un bloc, listes qui se continuent, rechercher/remplacer, plan du
  document, mode zen, statistiques. `Ctrl+S` enregistre le fichier.
- **Nouveau document depuis Alt+K** : « Nouveau document Markdown », « Nouveau
  texte » et « Ouvrir un fichier… ». On écrit tout de suite, on enregistre où
  l'on veut.
- **Export** en Markdown, texte, page web ou **PDF**, et **impression**, dans
  une mise en page claire faite pour le papier.
- **Jamais de texte perdu** : un brouillon est gardé tant que rien n'est
  enregistré ; Alt+K propose de le reprendre après une fermeture ou un
  plantage.
- **Extension Notes** (anciennement Sticky Notes) : en plus des notes par
  site, une **bibliothèque de notes** avec dossiers, épinglées, recherche
  plein texte, corbeille et enregistrement automatique. Les notes sont de
  vrais fichiers Markdown, et se retrouvent aussi depuis Alt+K.

### Corrigé
- Le décor animé d'un thème ne passe plus par-dessus Notes, Téléphone, Base
  de données ou API quand ils sont ouverts depuis l'accueil.

## [1.22.1] — 2026-11-29

### Ajouté
- **Un thème peut présenter l'accueil à sa façon** : apps en rangée, en
  orbite, en **tuiles** avec leur nom, ou dans un **dock** au bas de la page
  dont les icônes grossissent sous le curseur. Le thème peut aussi apporter
  son **fond d'accueil**, qui remplace le fond par défaut tant que vous n'en
  avez pas choisi un autre. Tout se décrit dans le fichier du thème (guide
  des thèmes, § 9), sans code.
- Les sept thèmes animés en profitent : tuiles pour Hiver et Automne, dock
  pour Été, Printemps et Pare-brise, orbite pour Météo vivante, chacun avec
  son fond assorti.

### Modifié
- Noël, Aurore et Tech portent eux aussi la pastille « animé » dans le
  sélecteur de thème.

## [1.22.0] — 2026-11-28

### Ajouté
- **Thèmes animés** : un thème peut maintenant décrire sa propre animation
  (neige, feuilles, pétales, pluie sur une vitre, soleil, nuages, brume,
  étoiles, éclairs…), avec ses propres formes s'il le veut. Une nouvelle
  animation se publie dans le catalogue de la communauté **sans mise à jour
  d'Orbit**. Le thème ne contient jamais de code, seulement des valeurs.
  Format décrit dans le guide des thèmes (§ 8).
- **Sept nouveaux thèmes** dans Réglages → Apparence → Thèmes de la
  communauté : Hiver, Été, Automne, Printemps, Pluie sur la vitre,
  Pare-brise (avec essuie-glace) et **Météo vivante**, dont le décor suit le
  temps de votre ville heure par heure, de jour comme de nuit.
- Les thèmes animés sont signalés dans le sélecteur et dans le catalogue ;
  choisir un thème météo sans ville réglée propose de la saisir sur place.

## [1.21.11] — 2026-11-27

### Corrigé
- **Capture et enregistrement depuis une pop-up de lien** : Alt+Maj+S ne
  répondait pas dans la page d'une pop-up, et le sélecteur s'ouvrait caché
  sous elle. La pop-up s'écarte pendant le choix et l'aperçu, sa page est
  proposée et pré-sélectionnée, puis elle revient à sa place.
- **Enregistrer une fenêtre détachée** : le studio s'ouvrait sur « Tout
  l'écran » ; la fenêtre d'où vient la demande est maintenant
  pré-sélectionnée comme source à filmer.
- **Aperçu de lien (Ctrl + clic)** : il apparaît comme cible à part,
  « Aperçu du lien », choisie automatiquement quand il est ouvert (la liste
  affichait « Page de l'app active », trompeur).

## [1.21.10] — 2026-11-26

### Ajouté
- **Inspecteur intégré** : clic droit → Inspecter, F12 ou Ctrl+Maj+I. Les
  outils de développement (éléments, console, réseau, sources, stockage…)
  s'ouvrent sous la page ou à côté, redimensionnables ; « Inspecter »
  sélectionne directement l'élément cliqué.
- **Lighthouse** depuis l'inspecteur : la page s'ouvre dans une fenêtre
  d'audit, sur la même session (on reste connecté).
- **Vue responsive** dans l'inspecteur : téléphones, tablettes et écrans
  courants ou taille libre, rotation, points de rupture en un clic, poignées
  pour étirer l'appareil, tactile et agent mobile, **réseau simulé** (4G,
  3G, 3G lente, hors ligne), **capture de l'appareil** à sa taille réelle
  avec ou sans cadre, et vue **Multi** (téléphone, tablette, portable côte
  à côte, défilement et navigation synchronisés). Zoom de la présentation
  par boutons ou Ctrl + molette, sans toucher à la largeur de la page.
- **Effacer les données du site** et **vider le cache** depuis l'inspecteur.
- **Conteneurs jetables** : « Nouveau conteneur » ouvre la même adresse dans
  une session vierge et séparée, pour tester un site avec plusieurs comptes
  à la fois ; tout est effacé à la fermeture d'Orbit.
- **Zoom dans l'aperçu de capture** : boutons −, +, 100 %, « largeur », et
  Ctrl + molette autour du curseur. Une page longue s'ouvre à la largeur de
  la fenêtre, lisible.

### Corrigé
- **Capture « page entière » coupée** : les applis dont le contenu défile
  dans un bloc (messageries, tableaux de bord…) ne donnaient que l'écran
  visible, et les pages très longues s'arrêtaient à 16 384 px. La page est
  maintenant déroulée et assemblée.
- **Alt+Maj+S → Page entière** capturait l'interface d'Orbit au lieu de la
  page quand le focus était dans la barre latérale ; les touches 1 à 4 du
  sélecteur ne répondaient pas sur un clavier AZERTY.
- **Vidéos floues** : débit adapté à la définition (au lieu de 6 Mbit/s
  fixes), écran capturé à sa taille réelle puis redimensionné une seule fois
  en haute qualité.
- **Captures nettes** des fenêtres détachées et pop-ups (rendu en 2×), et
  capture « page entière » juste avec une page zoomée.
- **Vue JSON → Tableau** : le défilement horizontal manquait quand les
  colonnes dépassaient l'écran ; la valeur complète d'une cellule s'affiche
  au survol.

### Sécurité
- « Inspecter » ne s'ouvre que sur des pages web, jamais sur l'interface
  d'Orbit hors développement.
- Vue Multi : seules des positions numériques et des adresses http(s) lues
  dans une page sont transmises aux autres appareils.
- Capture « page entière » : surface de l'image plafonnée, même si la page
  annonce une hauteur démesurée.

## [1.21.9] — 2026-11-26

### Ajouté
- **Traduire une page** (clic droit, Alt+Maj+R, palette, ou bouton à ajouter
  à une barre) : le texte visible d'abord, le reste ensuite ; le même geste
  revient à l'original, et la traduction suit l'onglet. Réglages →
  Navigation → Traduction : proposition discrète (désactivée par défaut),
  « toujours traduire » une langue, « jamais » un site. Jamais envoyée en
  ligne depuis une page privée ou via Tor/VPN.
- **Rouvrir un onglet fermé** : bulle « Onglet fermé · Rouvrir » et
  Ctrl+Maj+T. Les pages privées n'y sont jamais gardées.
- **Thèmes de la communauté** : Réglages → Apparence → Parcourir, aperçu en
  clair et en sombre, installation en un clic (fichier vérifié : taille,
  empreinte, couleurs seulement). Chacun peut proposer le sien — voir le
  guide des thèmes — et une page publique « Thèmes » rejoint le site.
- **Souris** : défilement automatique au clic molette, comme dans Chrome, et
  boutons précédent / suivant, dans les pages comme dans Orbit.
- **Nouvel accueil** en trois étapes : présentation, langue / ambiance /
  côté de la barre appliqués en direct, et choix des premières apps.

### Modifié
- **Réglages réorganisés** par sujet : un onglet **Navigation** (pages,
  souris, audio et vidéo, traduction) ; la disposition des barres rejoint
  **Apparence** ; **Profils** se gère directement dans l'onglet, sans
  fenêtre en plus ; **KeePassXC** rejoint **Mots de passe**.
- **Ctrl+W** ferme l'onglet libre (avec confirmation s'il est occupé), plus
  jamais Orbit entier ; une application installée n'est jamais fermée au
  clavier.
- Lecture vocale : la voix suit la langue du texte (page traduite, langue
  demandée par le site) quand une voix adaptée est installée.

### Corrigé
- **Performances des pages** : le module d'identifiants rescannait toute la
  page à chaque focus et chaque clic. Speedometer passe de 14 à 23 — le
  niveau du moteur sans Orbit.
- Sites qui lisent à voix haute (ex. applications Meta AI) : la voix d'Orbit
  était refusée pour toutes les pages, et absente des cadres (iframes).
- Lecture vocale : le dernier mot de chaque phrase était coupé ; « Arrêter »
  laissait finir la phrase en cours et faisait disparaître son bouton.
- Documentation des extensions remise à jour (libellés, catalogue, protocole
  de menu contextuel, `orbit.launcher`, `orbit.sharedSettings`, proposer une
  extension au catalogue).

## [1.21.8] — 2026-11-26

### Ajouté
- **Adresse des liens au survol** : une petite bulle discrète en bas de la
  page montre où mène un lien, comme dans un navigateur. Elle se place du
  côté libre, à l'opposé du pointeur. Désactivable (Réglages → Interface).
- **Module « Adresse de la page »** à ajouter à l'en-tête ou à la barre du
  bas : le lien de la page affichée ; un clic pour le modifier (comme Alt+L).
- **Barre latérale à droite** : Réglages → Interface → Côté de la barre
  latérale. Le repli, le masquage automatique et les menus suivent.
- **Réinitialiser les réglages** (À propos) : toutes les préférences
  reviennent à leur valeur d'origine, avec l'option de revoir l'écran
  d'accueil. Les apps, profils, mots de passe et connexions sont conservés.

### Modifié
- **Barres de défilement des pages** : fines, arrondies et aux couleurs du
  thème, sur Windows, Linux et macOS, à la place des larges barres du
  système. Un site qui a déjà les siennes les garde. Désactivable.

### Corrigé
- Le logo de l'onglet « À propos » est maintenant le vrai logo d'Orbit.

## [1.21.7] — 2026-11-25

Même contenu que la 1.21.6, dont la construction avait échoué (fichier de
dépendances incompatible avec la chaîne de publication) : la 1.21.6 n'a
jamais été publiée. Toutes les nouveautés ci-dessous arrivent avec cette
version.

## [1.21.6] — 2026-11-25

### Ajouté
- **Mode lecture** (F9, clic droit « Mode lecture », palette, ou bouton à
  ajouter à la barre) : l'article de la page sans menus, publicités ni barres
  latérales. Taille du texte, police, largeur et thème (auto, clair, sépia,
  sombre) au choix et mémorisés ; durée de lecture estimée ; bouton
  **Écouter** pour l'entendre avec la voix d'Orbit. Le contenu du site est
  nettoyé et affiché sans qu'aucun de ses scripts ne puisse s'exécuter.
- **Vitesse de lecture** de la voix (Réglages → Lecture vocale), appliquée à
  toutes les lectures, sites compris.
- **« Lecture en cours · Arrêter »** : une pastille visible seulement pendant
  qu'Orbit parle, pour couper une lecture d'un clic.
- **Choisir avant d'ouvrir** (Alt+Page↓ / Alt+Page↑, avec ⇧ pour les
  profils) : une petite barre discrète apparaît en haut et chaque appui
  avance la sélection SANS ouvrir les apps au passage. Seule la cible s'ouvre,
  en relâchant Alt, avec Entrée ou après une courte pause ; Échap annule.
  Moins de pages chargées pour rien. Désactivable (Réglages → Raccourcis).
- **Coffre au mot de passe oublié** : on peut maintenant le supprimer pour
  libérer la place. Il faut retaper son nom, plus le code d'Orbit s'il y en a
  un. Son contenu, lui, reste irrécupérable.

### Corrigé
- **Export de la sauvegarde complète : Orbit se fermait d'un coup** (1.21.5)
  sur un gros profil. Toute la sauvegarde était assemblée en mémoire, et le
  processus manquait de mémoire. Elle est maintenant écrite au fil de l'eau
  (voir ci-dessous) : environ 200 Mo de mémoire au plus, quelle que soit la
  taille.

### Sécurité
- **Bases de données** : le certificat TLS du serveur est vérifié par défaut,
  avec une case pour les serveurs auto-signés. Le panneau des extensions
  tourne dans un bac à sable.

### Modifié
- **Sauvegarde complète sans limite de taille** : elle est écrite au fil de
  l'eau (nouveau format chiffré) au lieu d'être assemblée en mémoire. Rien
  n'est plus laissé de côté : mesuré à 693 Mo en 15 s, Messenger compris.
  Pendant l'import, l'archive est entièrement vérifiée avant que quoi que ce
  soit ne soit appliqué. Les anciennes sauvegardes restent lisibles.

## [1.21.5] — 2026-11-25

### Ajouté
- **VPN Orbit** : un VPN gratuit, sans compte ni fichier, activable en un clic
  pour tout Orbit (ou par app : Modifier l'app → Réseau). Choix du **pays de
  sortie** parmi 14 (Allemagne, France, Pays-Bas, États-Unis, Suisse…) ou
  **Auto** (sorties les plus rapides) ; le pays change **à chaud**, sans
  reconnexion. Durée au choix (15 min, 30 min, 1 h ou jusqu'à l'arrêt) : à
  l'expiration, Orbit retrouve sa connexion d'avant. « Vérifier » affiche
  l'adresse et le pays vus par les sites. Repose sur une instance Tor dédiée
  (le réglage Tor des apps n'est pas touché) ; Orbit rappelle qu'un vrai
  fournisseur VPN reste préférable pour un usage régulier. Module **VPN
  Orbit** disponible au choix pour la barre (Personnaliser → En-tête).
- **Téléphone → ordinateur, suite** : glisser un fichier (ou la sélection) de
  l'onglet Fichiers vers le bureau ou un dossier ; **double-clic pour ouvrir**
  un fichier du téléphone avec l'application de l'ordinateur — et ses
  modifications enregistrées repartent sur le téléphone.
- **Voix d'Orbit pour les sites** : les sites qui lisent du texte à voix
  haute (synthèse vocale du navigateur) utilisent désormais le moteur et la
  voix choisis dans Réglages → Lecture vocale (système, Piper ou malgache).
  Avant, ils restaient muets dans Orbit. Comme dans Chrome, un site ne parle
  qu'après une action de l'utilisateur sur la page. Désactivable.
- **Restaurer une sauvegarde de coffre** depuis la section Sauvegarde du
  coffre, là où on la cherche (elle n'était accessible que par le menu
  Importer / Exporter).

### Modifié
- **Réglages d'extensions partagés** : Text Snippets (1.4.0), Sticky Notes,
  QR Code et Souris & Défilement gardent les mêmes réglages dans toutes les
  apps, les liens libres et les fenêtres détachées (avant : un jeu de réglages
  par app).
- **Plus de boutons flottants empilés en bas à droite** : Web Clipper, Sticky
  Notes, Color Picker et QR Code s'ouvrent d'un clic gauche sur l'extension
  dans la barre (le bouton flottant de QR Code reste en option). Chaque
  fenêtre se ferme sur place : bouton ✕ et touche Échap pour Sticky Notes et
  Web Clipper, bandeau « Quitter » pendant la pipette de Color Picker. Ces
  versions demandent Orbit 1.21.5.
- Cache web de chaque app plafonné à 256 Mo (jusqu'à ~1,2 Go auparavant).

### Corrigé
- Jusqu'à 14 Go de copies inutiles des modèles de l'assistant (laissées par
  les versions d'avant le 3 novembre) sont supprimées au démarrage.
- **Export de la configuration (sauvegarde complète)** : l'erreur « Invalid
  string length » ne bloque plus l'export. Les caches et les bases
  publicitaires de Chromium ne sont plus emportés. Les grosses données locales
  des sites sont incluses tant que le fichier le permet, des plus petites aux
  plus grosses ; celles qui ne tiennent pas sont nommées après l'export.

### Sécurité
- **Mode panique renforcé** : il laissait passer plusieurs choses à l'écran.
  - Les profils protégés par un code sont refermés, et leurs pages fermées.
  - Les vidéos sont mises en pause et leurs incrustations (picture-in-picture)
    fermées : avant, seul le son était coupé.
  - Le micro, la caméra et le partage d'écran sont coupés (la page concernée
    est rechargée, l'appel est quitté).
  - Aucune notification ne s'affiche pendant la panique, y compris celles du
    téléphone.
  - Les fenêtres d'apps du téléphone sont fermées.
  - Une app détachée ne réapparaît qu'une fois Orbit, ou son profil,
    déverrouillé.
  - Nouvelles options : fermer la navigation privée (activée par défaut) et
    vider le presse-papiers.
  - Un avertissement s'affiche quand aucun code n'est défini.

## [1.21.4] — 2026-11-24

### Ajouté
- **Téléphone → ordinateur** : nouvel onglet **Fichiers** du Téléphone pour
  parcourir le stockage du mobile (raccourcis Téléchargements, Photos,
  Documents, WhatsApp…, fichiers cachés à la demande) et **récupérer** fichiers
  ou dossiers sur l'ordinateur, en USB comme sans fil. Chemins limités au
  stockage partagé et protégés contre toute injection de commande. Extension
  Téléphone 1.5.0.
- **Glisser-déposer ordinateur → téléphone** : fichiers et dossiers lâchés sur
  l'onglet Fichiers arrivent dans le dossier affiché.

### Modifié
- Le bouton Téléphone n'est plus ajouté d'office à la barre du haut : le
  Téléphone s'ouvre depuis le menu des extensions, et son bouton s'ajoute au
  choix (Personnaliser → En-tête). Les barres déjà personnalisées ne changent pas.
- Fiche « Orbit Base de données » du catalogue : Oracle mentionné.

## [1.21.3] — 2026-11-24

### Ajouté
- **Réseau privé : Tor et VPN intégrés**, activables pour tout Orbit, un profil
  ou une seule app (choix « Normale / Tor / VPN / Proxy… »). Tor : paquet
  officiel du Tor Project téléchargé à la demande et vérifié par empreinte
  (signature des empreintes contrôlée à la publication), ponts Snowflake /
  obfs4 / meek / personnalisés, nouvelle identité, vérification de
  l'adresse de sortie. VPN : configuration WireGuard de votre fournisseur
  (Proton VPN Free recommandé), chiffrée par le trousseau du système, portée
  par wireproxy — sans droits administrateur. Fermé par défaut : moteur
  arrêté = aucune requête en direct. `.onion` bloqué hors de Tor.
- **Annuaire de 14 sites .onion officiels** (DuckDuckGo, Ahmia, BBC, Proton
  Mail, SecureDrop…) : chaque adresse publiée par l'organisation elle-même
  (en-tête Onion-Location ou page officielle) et ouverte par Tor ; « Ajouter »
  crée l'app déjà réglée sur Tor.
- **Repère visuel du tunnel** : liseré violet (Tor) ou turquoise (VPN) autour
  des apps en tunnel, pastille d'état (protégé / connexion / coupé).
- **Assistant de sortie de tunnel** : un lien, une recherche ou « ouvrir dans le
  navigateur » qui ferait sortir une app de Tor/VPN déclenche un avertissement
  local — rester protégé, continuer ou annuler. Les fenêtres ouvertes par une
  app en tunnel y restent. Repère et avertissements désactivables.
- **Mode panique** : un raccourci global (Ctrl+Alt+H) cache toutes les fenêtres,
  coupe le son, ferme les coffres et verrouille Orbit ; en option, arrête
  Tor/VPN et efface les données des apps Tor. Aussi dans la palette.
- Page bloquée par protection (`.onion` hors de Tor, tunnel non connecté) :
  écran explicatif avec le bon geste (« Ouvrir cette app avec Tor », « Se
  connecter »), rechargement automatique dès que le tunnel est prêt.
- **Icônes de la boutique embarquées** : les 166 apps ont leur vraie icône,
  affichée instantanément et hors ligne, sans requête à un service tiers.
  Icônes monochromes posées sur une tuile contrastée, lisibles dans les deux
  thèmes.
- Boutique : recherche sans accents ni majuscules, aussi par catégorie
  (« vpn », « musique », « ia »…).
- Téléphone : un téléphone qui affiche « Associer avec un code » est détecté
  sur le réseau — seul le code à 6 chiffres reste à taper ; badge Wi-Fi / USB.
- **Téléphone sans câble.** Association par **QR code** (Android 11+, format
  d’Android Studio), bouton **Passer en sans fil** pour un téléphone branché
  (tout Android), liste des téléphones **à proximité** sur le réseau, et
  **reconnexion automatique** des téléphones mémorisés — retrouvés par leur nom
  même quand le port du débogage sans fil change. Testé sur un Samsung A71
  (Android 13) : passage en Wi-Fi en 2 s, reconnexion en 0,3 s.

### Corrigé
- Boutique : des icônes manquaient ou étaient fausses — icon.horse refusait près
  de la moitié des demandes (429), Google renvoyait un globe générique pour
  WhatsApp, Proton, AWS…, et toutes les apps Google montraient le même « G ».

### Sécurité
- Apps passées par Tor : ni historique, ni favicon chargé hors du tunnel (il
  révélait la vraie adresse IP au site), ni service d'icônes tiers ; jamais
  d'adresse `.onion` envoyée à un service d'icônes. « Ouvrir dans le
  navigateur » masqué pour ces pages (il sortait du tunnel).
- Le bouclier HTTPS ne « met plus à niveau » les adresses `.onion` (déjà
  chiffrées par Tor ; cela cassait Ahmia, le Tor Project…).
- **Fuite WebRTC derrière un proxy** : la protection qui confine le WebRTC au
  proxy ne s'appliquait jamais (méthode appelée sur la session au lieu de la
  page) — une page pouvait révéler la vraie adresse IP. Corrigé pour toutes
  les pages, existantes et futures.

## [1.21.2] — 2026-11-24

### Ajouté
- **Oracle** dans l'extension Base de données : tables, données, édition,
  requêtes, analyse et diagramme des relations, **sans Oracle Instant Client**
  (pilote officiel en mode « Thin », téléchargé et vérifié à la première
  connexion). Testé, comme SQL Server, sur un vrai serveur.
- **Assistant local : modèles non chinois.** Gemma 3 270M et Gemma 3 1B
  (Google), LFM2 700M (Liquid AI), recommandés avant Qwen sur une machine qui
  le permet. Les modèles dont les poids tiennent en deux fichiers sont désormais
  pris en charge, chacun vérifié par empreinte.
- **Boutique : 166 applications** (55 de plus), adresses vérifiées une à une :
  Lumo (Proton), Duck.ai, Google AI Studio, Kagi, Midjourney, Suno, ElevenLabs,
  Runway, v0, Bolt, Lovable, Proton Mail / Drive / Calendar, Element, Bluesky,
  Threads, Microsoft 365, Word, Excel, Excalidraw, AWS, Azure, Google Cloud,
  Cloudflare, Supabase, Firebase, Docker Hub, Postman, DeepL, Penpot, Duolingo,
  Coursera, ARTE, france.tv… Nouvelle catégorie Éducation.
- **Changement de profil visible** : une carte 3D aux couleurs du profil
  pivote comme la face d'un cube, puis une pastille rappelle le profil actif —
  et signale quand l'app affichée est partagée entre profils. Nouveaux styles
  d'animation : retournement 3D, iris, rideau, lueur.
- **Export personnalisable** : on coche ce que contient la sauvegarde (espace de
  travail, automatisations, réglages, extensions, conversations de
  l'assistant, historique, API, Base de données, autorisations et boucliers),
  et ce qu'on restaure. Les connexions de base de données et les autorisations
  s'ajoutent à celles de l'ordinateur.
- Orbit se propose pour ouvrir `.md`, `.json`, `.csv`, `.http`, `.sql` et
  `.sqlite` sous **Windows** aussi. Fichiers `.jsonl` / `.ndjson` reconnus.

### Modifié
- Assistants IA de la boutique : versions **internationales** des services
  chinois (Kimi, Qwen, Z.ai à la place de ChatGLM, Dola à la place de Doubao),
  regroupées après les autres ; Yiyan et Yuanbao (réservés à la Chine
  continentale) retirés. Adresses à jour (ChatGPT → chatgpt.com…).
- Extension Téléphone 1.4.1 (Manifest V3).

### Corrigé
- **Synchronisation** : les automatisations « Quand / Si / Alors » arrivaient
  sur l'autre ordinateur sans leurs conditions ni leurs actions.
- Boutique : CLOVA X (service arrêté par Naver en avril 2026) retiré ; lien du
  compte PIA réparé.

### Sécurité
- Chiffrement par le trousseau du système migré vers l'API asynchrone
  d'Electron (l'ancienne est supprimée dans Electron 46) : coffre-fort,
  verrouillage, KeePassXC, clés d'IA, connexions SQL, phrase de
  synchronisation. Les secrets existants restent lisibles ; Orbit attend la
  lecture du verrouillage avant d'ouvrir sa fenêtre.

## [1.21.1] — 2026-11-24

### Ajouté
- **Visionneuse markdown refaite, fidèle à GitHub.** Le HTML des README est
  enfin pris en charge — blocs centrés, `<details>` dépliables, `<kbd>`,
  tableaux de captures, images — après un nettoyage strict (schéma GitHub :
  scripts, styles et liens `javascript:` retirés). Code coloré avec bouton
  Copier, diagrammes **Mermaid**, formules, alertes, notes, en-tête YAML,
  **sommaire** qui suit la lecture, liens entre fichiers `.md` ouverts dans
  Orbit. Les images locales s'affichent ; les images distantes attendent votre
  accord (« Afficher » / « Toujours afficher »).
- **Explorateur JSON.** Arbre virtualisé, recherche, inspecteur avec chemins
  JSONPath / JavaScript, **requêtes JSONPath** avec filtres, vue **tableau**
  (tri, filtre, export CSV), **analyse** des champs, **graphiques**, **schéma**
  déduit, **édition** (valeurs, clés, ajout, suppression, annuler / rétablir) et
  **enregistrement**. Prise en charge du JSON Lines ; une erreur de syntaxe est
  située à la ligne et à la colonne.
- **Ouverture intelligente.** Un `.http` s'ouvre directement dans l'app API, un
  `.sql` dans Base de données (choix de la connexion), une base `.sqlite` dans
  Base de données sur son diagramme — si l'extension est installée ; sinon la
  visionneuse indique laquelle installer. Orbit se propose aussi pour ces
  formats dans « Ouvrir avec » (Linux, macOS).

## [1.21.0] — 2026-11-23

### Ajouté
- **Extension « Orbit Base de données ».** Un client SQL intégré pour
  **SQLite, MySQL / MariaDB, PostgreSQL et SQL Server** : connexions
  **épinglées** (mot de passe chiffré par le trousseau du système) ou
  **jetables** (rien n'est écrit, tout est oublié à la fermeture), mode
  **lecture seule**, éditeur SQL qui exécute un fichier `.sql` requête par
  requête (un ▶ dans la marge, `Ctrl+Entrée` pour celle sous le curseur),
  données paginées avec filtre et tri, **modification au double-clic**, ajout
  et suppression de lignes, **analyse** des colonnes, export CSV / JSON /
  `INSERT`, historique et favoris.
- **Diagramme des relations.** Les tables en cartes (8 colonnes, puis « +N »),
  les clés étrangères en liens animés au survol, les relations **déduites** des
  noms de colonnes (`client_id` → `clients`) en pointillés. On glisse le fond
  pour se déplacer, `Ctrl` + molette pour zoomer, on déplace les cartes (la
  disposition est mémorisée), un clic ouvre le détail de la table et ses
  relations dans les deux sens ; mini-carte, recherche et réorganisation
  automatique.
- **Extension « Orbit API ».** Client API façon Postman et REST Client :
  requêtes en formulaire ou **fichiers `.http`** exécutables d'un clic,
  réponses nommées réutilisables (`{{login.response.body.$.token}}`),
  collections, environnements, variables système, import **cURL / OpenAPI /
  Postman**, historique. Les requêtes partent d'Orbit : pas de blocage CORS.
- **Bouton « Autorisations ».** Caméra, micro, notifications, position… :
  le bouton n'apparaît dans la barre que lorsqu'un site demande un accès, en
  rouge si un accès a été bloqué, et permet de débloquer sur place.
- **Zoom des outils** Base de données et API : `Ctrl` + molette ou `Alt`
  `+` / `−` / `0`, mémorisé par outil.
- **À propos → Moteur web** : versions de Chromium, Electron, V8 et Node, et
  ce qu'elles changent pour les sites.

### Modifié
- **Electron 45 (Chromium 156).** Les sites disposent des fonctions CSS et
  JavaScript les plus récentes.
- Le pilote **SQL Server** n'alourdit plus Orbit : il est téléchargé (≈ 1,6 Mo)
  et vérifié par empreinte à la première connexion SQL Server.
- Une extension qui demande une version d'Orbit plus récente est signalée
  dans le magasin au lieu d'être installée pour rien.

### Corrigé
- Les sites se croyaient **bloqués** (« notifications refusées par votre
  navigateur ») avant même qu'Orbit leur pose la question : ils voient
  désormais « pas encore demandé », comme dans Chrome. Une autorisation
  accordée sans « Retenir » vaut jusqu'à la fermeture d'Orbit.
- **Fenêtres détachées** : quand un site ne gère pas HTTPS (ou présente un
  certificat refusé), la fenêtre propose « Continuer en HTTP » / « Continuer
  quand même » au lieu de rester sur une page d'erreur. Une fenêtre détachée
  ouverte sur une app pas encore chargée a aussi ses boucliers, son bloqueur
  et ses autorisations.
- **Aperçu de lien** (Ctrl+clic, `target=_blank`) : une page qui ne charge pas
  — certificat auto-signé (Traefik, Dokploy, `*.traefik.me`…), site sans
  HTTPS, serveur injoignable — n'affiche plus un cadre noir sans fin, mais le
  même écran que les apps, avec « Continuer quand même ». Sur un certificat
  refusé, ce choix passe désormais avant « Continuer en HTTP », qui ne ferait
  que reproduire l'erreur sur un serveur qui force HTTPS.
- **Fake Data Filler 1.8.0** : l'extension reprend la détection des champs du
  remplissage intégré d'Orbit. Un champ dont le seul indice est son libellé
  (« Nom », « Prénom », « Société »…) reçoit enfin la bonne donnée au lieu de
  Lorem Ipsum, et les deux remplissages devinent désormais la même chose.
- Copier une capture d'écran dans le presse-papiers refonctionne sous
  Electron 45, et l'enregistrement d'écran du studio est accordé.

### Sécurité
- Le coffre-fort **vide de nouveau le presse-papiers** 30 s après la copie
  d'un mot de passe (la lecture du presse-papiers est devenue asynchrone avec
  Electron 44 et la comparaison échouait sans bruit).
- Les outils développeur ne lisent et n'écrivent que des fichiers choisis dans
  une boîte de dialogue pendant la session.

## [1.20.0] — 2026-11-20

### Ajouté
- **Automatisations « Quand… / Si… / Alors… ».** Les règles ne savaient que
  rediriger un lien ou changer de profil à heure fixe. Une automatisation
  combine désormais **un déclencheur** — à une heure précise, toutes les
  N minutes, au démarrage, à l'ouverture d'une app, au changement de profil, à
  l'arrivée d'un message, à la perte ou au retour de la connexion —, des
  **conditions** facultatives (jours, plage horaire même à cheval sur minuit,
  profil actif) et **une suite d'actions** exécutées dans l'ordre : changer de
  profil, ouvrir une app ou une adresse (privée au besoin), recharger, mettre
  en veille ou réveiller une app, endormir toutes les apps inactives (jamais
  celle qu'on regarde, ni l'écran partagé, ni la musique), couper les
  notifications d'une app, régler son zoom, écran partagé, espace de travail,
  tout marquer comme lu, ambiance claire/sombre, ne pas déranger, notification,
  attente. **Douze recettes** prêtes à l'emploi (début et fin de journée,
  concentration, mode sombre le soir, économiseur de mémoire, connexion
  retrouvée…), un bouton **Tester**, la modification et la duplication des
  règles, un **journal** des dernières exécutions et l'**import / export** en
  JSON. Une automatisation lancée par un événement ne peut pas en déclencher
  d'autres en cascade, et les anciennes règles horaires restent valides.
- **Aperçu de lien.** Un lien ouvert « à côté » depuis une app (Ctrl+clic, clic
  molette, `target=_blank`) ne crée plus directement une fenêtre détachée : la
  page s'affiche d'abord **par-dessus l'app**, connectée avec la même session,
  et une barre d'actions propose de l'**ouvrir dans Orbit**, **à côté** (écran
  partagé), dans une **fenêtre détachée** ou dans le **navigateur**. Les
  fenêtres de connexion (Google, paiement…) gardent leur comportement, et un
  lien venu d'une page privée reste privé. Désactivable dans Réglages →
  Apparence → Fenêtres secondaires.
- **Écran partagé par glisser-déposer.** On attrape une app ou un lien libre
  dans la barre latérale et on le lâche près d'un bord de la page : un aperçu
  montre la moitié qu'il occupera, et il se range à gauche, à droite, en haut
  ou en bas. Au centre, il remplace l'app affichée. Un lien glissé depuis un
  autre navigateur fonctionne aussi.
- **Plus de 10 000 raccourcis de recherche.** En plus des moteurs d'Orbit
  (`@g`, `@w`, `@yt`…), la palette et le champ d'adresse connaissent le
  catalogue Helium/Kagi : `@amz casque`, `@mdn grid`, `@imdb dune`… Vos moteurs
  et ceux d'Orbit passent toujours en premier. Réglages → Recherche permet de
  couper le catalogue, d'y chercher un site et de **personnaliser** n'importe
  quelle entrée (copiée dans vos moteurs, où l'on change nom, raccourci et
  URL) ; les moteurs personnalisés se **modifient** désormais. Le catalogue
  n'est chargé qu'à la première saisie de `@` ou `!`.
- **Nouveaux raccourcis clavier** (`Alt`, ou `⌘` sur macOS) : `Alt+T` nouvelle
  page, `Alt+W` fermer l'aperçu ou la page volante, `Alt+Maj+X` partager
  l'écran avec l'app précédente / quitter, `Alt+Maj+C` côte à côte ↔ haut/bas,
  `Alt+Maj+G` panneau suivant, `Alt+Maj+N` détacher l'app, `Alt+Maj+T`
  téléchargements, `Alt+Maj+V` coffre-fort, `F1` liste des raccourcis. Sur un
  clavier AZERTY, `Alt+1…9` vise la touche physique. Aucun ne prend ⌘X/⌘Z sur
  macOS ni les combinaisons des extensions livrées.
- **Réglages → Raccourcis : recherche et groupes.** La liste est rangée par
  thème (Général, Apps et profils, Pages, Écran partagé, Affichage, Outils) et
  se filtre à la frappe, par description, groupe ou touches (« partagé »,
  « zoom », « maj x »), sans tenir compte des accents.
- **Thèmes « Tech » et « Aurore ».** *Tech* : angles vifs, police à chasse
  fixe, et un réseau de points reliés qui dérive derrière l'interface et se
  resserre autour du curseur. *Aurore* : ciel d'espace avec étoiles qui
  scintillent et tournent, étoiles filantes, planètes et voiles d'aurore.
- **Taux de change hors ligne.** La conversion de devises de la palette
  fonctionne dès la première ouverture, sans réseau : Orbit embarque un relevé
  récent des taux, dont la date est affichée.
- **Fake data : les images de test.** Un champ d’avatar ou d’URL de photo reçoit
  l’adresse d’un portrait de stock (Random User Generator) ou d’une photo
  aléatoire (Lorem Picsum). Un champ de fichier qui attend une image reçoit un
  vrai fichier PNG **dessiné localement** dans un `<canvas>` et injecté via
  `DataTransfer` : aperçus et contrôles de type le voient comme un fichier
  choisi à la main, sans aucune requête réseau. Les champs de fichier qui
  n’acceptent pas d’image (`.pdf`, documents) sont ignorés.
- **Fake data : identité et paiement de test.** Le détecteur reconnaît en plus le
  sexe, la date de naissance, l’âge, l’IBAN français (clé modulo 97 valide), le
  numéro de carte (valide au sens de Luhn, préfixe de test 4242), la date
  d’expiration future et le cryptogramme. Les listes déroulantes, cases à cocher,
  boutons radio, plages, couleurs, dates et heures sont remplies comme avant,
  désormais aussi depuis l’extension ZIP.
- **Réglages → Extensions : nouveaux champs personnalisés** (photo de profil,
  pays, région, fonction) et option **« Photos et images de test »** pour couper
  les adresses d’images externes et n’utiliser que le dessin local.
- **Extension Fake Data Filler 1.7.0** (ZIP) alignée sur le chemin natif :
  remplissage du formulaire actif (`Alt+Maj+F`), listes déroulantes, images et
  nouveaux types.
- **Bloqueur : trois étages au lieu d'un.** Le blocage réseau existait, mais
  rien ne masquait les emplacements fabriqués après le chargement et rien
  n'arrêtait les **fenêtres publicitaires** — `window.open` ne passe jamais par
  les requêtes. Un preload de frame (fourni par le moteur) demande désormais les
  filtres du site **avant** l'exécution de ses scripts : masquage dynamique,
  scriptlets, suivi des mutations du DOM. Une fenêtre dont l'adresse figure
  dans les listes est refusée, et le panneau **Boucliers** la compte séparément.
- **Bloqueur : deux jeux de listes, au choix.** *Standard* (publicités et
  pistage) ou *Complet* (avec les nuisances : bandeaux de cookies, widgets
  sociaux), persisté côté processus principal avec son propre cache. Le panneau
  **Boucliers** propose de recharger la page après un changement de réglage.
- **Téléchargements : moteur accéléré multi-connexions.** Un lien ajouté à la
  main est découpé en parts téléchargées en parallèle (1 à 16 connexions), la
  plus grosse part restante étant recoupée dès qu'une connexion se libère — une
  connexion lente ne plafonne plus tout le transfert. Le fichier n'apparaît sous
  son vrai nom qu'une fois complet (`.orbitpart` pendant le transfert).
- **Téléchargements : reprise exacte, même après un redémarrage.** Une table de
  segments (`.orbitdl`) retient la position de chaque part, la taille et les
  validateurs du serveur (ETag / Last-Modified). Coupure réseau, pause ou
  fermeture d'Orbit : le transfert reprend à l'octet près sans redemander ce qui
  est déjà écrit. Une coupure est réessayée automatiquement, avec attente
  croissante.
- **Extensions : les réglages survivent aux mises à jour.** Une archive est
  installée dans un dossier stable (`userData/extensions/zip-<nom>`) au lieu
  d'un dossier horodaté : l'ID d'une extension non packagée dérivant de son
  chemin, chaque mise à jour donnait un nouveau stockage et les snippets, notes
  ou préférences semblaient effacés. Premier passage : le stockage de l'ancien
  ID est recopié vers le nouveau, et l'ancienne version est remise en place si
  la nouvelle refuse de se charger. Les dossiers d'extraction laissés par les
  anciennes versions sont nettoyés.
- **Text Snippets 1.3.0 : déclenchement explicite, champs protégés.**
  L'abréviation n'est plus remplacée pendant la frappe : elle se termine par
  **Tab** (ou Entrée, espace, ponctuation), donc `;tel` ne mange plus `;telpro`.
  Les champs de mot de passe et de confirmation de mot de passe sont ignorés
  (même déguisés en champ texte), tandis que les champs email et identifiant
  restent remplis normalement.
- **Téléchargements : dialogue « Nouveau téléchargement ».** Le bouton
  **Options…** ouvre un vrai formulaire où chaque choix ne vaut que pour le
  fichier en cours d'ajout : nom, catégorie et sous-dossier, dossier de
  destination avec parcours, description (et la recherche la trouve), connexions
  par fichier, débit maximal propre au fichier, priorité haute/normale/basse, et
  **Télécharger maintenant** ou **Plus tard** (l'élément attend dans la file
  jusqu'à ce qu'on presse ▶).
- **Téléchargements : nom des vidéos.** Une vidéo enregistrée par le bouton
  **Vidéo**/**Audio** prend le titre de la vidéo, y compris quand la boîte
  d'enregistrement est affichée (le titre est demandé avant, il n'y a plus de
  « video.mp4 » par défaut). Un lien de page (`…/watch?v=…`) est refusé avec un
  message clair au lieu d'être enregistré en HTML sous un nom sans titre.
- **Téléchargements : vitesse et file d'attente réglables.** Connexions par
  fichier, transferts simultanés (les suivants attendent leur tour), plafond de
  débit global et plafond par fichier en Ko/s, réessais automatiques, classement
  par type (Images, Vidéos, Audio, Documents, Archives, Programmes, Autres).
  Les limites s'appliquent **à chaud**, y compris aux transferts en cours, et
  depuis les deux endroits où on les cherche : Réglages → Téléchargements et
  panneau Téléchargements → Préférences.
- **Fenêtres détachées : relecture et assistant sur place.** Depuis une fenêtre
  détachée, la relecture (clic droit ou `Alt/⌘ + Maj + E`) et l'assistant
  (`Alt/⌘ + Maj + I`) s'ouvrent dans une fenêtre sœur collée à la page, au lieu
  de la fenêtre principale restée derrière. La sélection est mémorisée pour le
  menu natif aussi : elle ne l'était que pour le menu HTML de l'interface.
- **Aperçu de capture : enfin à la taille de l’écran.** La fenêtre d’édition
  s’étend jusqu’à 1400 px de large (896 auparavant) et l’image jusqu’à 66 % de
  la hauteur : on travaille sur une capture lisible, pas sur une vignette.
- **Éditeur de capture : annuler et rétablir, vraiment.** L’historique ne
  connaissait que les formes et ne savait aller que vers l’arrière. Chaque pas
  garde maintenant l’état complet (formes, recadrage, luminosité/contraste/
  saturation, masques sensibles) : `Ctrl+Z` recule, `Ctrl+Maj+Z` ou `Ctrl+Y`
  avance, et un bouton **Rétablir** accompagne le bouton Annuler. « Tout
  effacer » et le masquage assisté s’annulent aussi ; un glissement de curseur
  ne fabrique qu’une seule étape.
- **Thème « Noël ».** Un cinquième thème livré : vert sapin et blanc de neige
  en sombre avec un accent or, neige et texte sapin en clair avec un accent
  rouge baie de houx, arrondis doux et lueur chaude de guirlande. La barre
  latérale reçoit **des flocons qui tombent** (vingt-quatre, tailles et vitesses
  différentes) sous **une guirlande or/rouge/vert**, et les cartes un filet d'or.
  Le décor ne capte aucun clic, reste sous l'interface, disparaît quand les
  animations sont coupées (les flocons seulement : la guirlande reste, figée) et
  change de teinte en ambiance claire — du blanc sur blanc ne se verrait pas. Il
  apparaît dans Réglages → Apparence, se décline dans les deux ambiances et
  respecte les seuils de contraste comme les quatre autres.
- **Menu contextuel des fenêtres détachées, aux couleurs d’Orbit.** Le clic
  droit dans une fenêtre détachée, une pop-up ou une capture épinglée dessine
  le menu **dans la page** — mêmes entrées que le menu natif (couper/copier/
  coller, liens, images, capture d’écran, zoom, navigation), mais en carte
  sombre arrondie, avec une **icône par entrée**, des **sous-menus volants qui
  s’ouvrent au survol** et la navigation au clavier (flèches, Entrée, Échap).
  Une **rangée d’icônes** en tête donne les gestes sans lire : précédent,
  suivant, recharger, **ouvrir dans Orbit** (le lien ou la page devient une page
  volante de la fenêtre principale), **ouvrir dans le navigateur**, copier
  l’adresse et capturer la zone visible. L’adresse du lien survolé s’affiche en
  petit au-dessus : on sait où mène le clic avant de le faire. Le focus reste
  dans la page, donc « Coller », « Relire » et le remplacement d’un mot souligné
  continuent de fonctionner ; le menu système reste le repli.
- **Fenêtres détachées : le menu répond enfin au clic.** Cliquer une entrée à
  sous-menu refermait le menu au lieu de l’ouvrir : le `mousedown` remontait au
  fond de la superposition, qui le prenait pour un clic à côté. Les gestes dans
  le menu ne ferment plus rien et ne volent plus le focus de la page.
- **Captures : choisir la fenêtre à capturer.** Le menu de capture gagne un
  champ **Fenêtre à capturer** : page de l'app active, fenêtre détachée,
  pop-up ou interface d'Orbit. Une fenêtre détachée est présélectionnée quand
  le raccourci vient d'elle, une fenêtre réduite est restaurée avant la
  capture, et toute fenêtre d'Orbit (y compris une pop-up modale, qui n'était
  reconnue nulle part) est acceptée comme cible.

### Modifié
- **Thèmes animés nettement plus légers.** Quand une app est ouverte, le décor
  plein écran (neige, ciel, réseau) n'est plus visible que dans deux bandes
  étroites ; il continuait pourtant de forcer, à chaque image, la recomposition
  d'une couche de la taille de la fenêtre par-dessus la page. Il se fige
  désormais dès qu'une app occupe la page (la barre latérale garde son décor
  vivant). Seul le décor du thème actif est créé, et le réseau de *Tech* est
  limité à 30 images/s avec des tracés regroupés (une dizaine d'appels de
  dessin par image au lieu de plusieurs milliers).
- **Moins de rendus inutiles.** L'interface principale, la barre latérale, la
  barre du haut et une vingtaine de panneaux se redessinaient à chaque
  changement du magasin d'état — une progression de téléchargement suffisait.
  Chacun ne réagit plus qu'aux données qu'il affiche.
- **`Ctrl + molette` : la page d'abord.** Les apps qui ont leur propre zoom
  (Figma, Miro, Google Maps, Excalidraw…) reçoivent à nouveau le geste — et le
  pincement du pavé tactile — pour zoomer **leur canevas**. Orbit n'agrandit la
  page que si l'app ne l'a pas réclamé. L'écoute de la molette ne retarde plus
  non plus le défilement des pages.

### Sécurité
- **Identifiants : la frame, pas l'onglet.** Le remplissage des identifiants
  tourne aussi dans les iframes, mais le site concerné était lu sur l'onglet :
  une iframe tierce (publicité, widget) posée sur `banque.fr` pouvait se voir
  proposer les identifiants de `banque.fr`. C'est maintenant l'adresse de la
  frame qui décide, et l'adresse déclarée par la page n'est plus jamais crue.
- **Pages embarquées cantonnées à leurs canaux.** Une page web affichée dans
  Orbit ne peut plus atteindre que la poignée de canaux internes dont elle a
  besoin (identifiants, zoom, boîtes de dialogue, bloqueur) au lieu des quelque
  180 de l'interface : une seconde barrière derrière l'isolation du preload.
- Catalogue de raccourcis : seules les adresses `https` sont retenues, et les
  fichiers d'automatisations importés sont vérifiés règle par règle.

### Corrigé
- **Une extension installée ne peut plus disparaître toute seule.** Le nettoyage
  des anciens dossiers d'extraction (`zip-temp-<horodatage>`) effaçait aussi
  ceux depuis lesquels une extension était encore **chargée** : installée par
  une version antérieure d'Orbit, elle vivait précisément là. Une mise à jour
  d'une autre extension suffisait donc à la faire disparaître — c'est ce qui
  est arrivé à l'app **Téléphone**, dont il ne restait plus rien sur le disque.
  Le nettoyage ne touche désormais que les dossiers que personne n'utilise, ni
  une extension active, ni une session chargée. Et lorsqu'un dossier manque
  malgré tout, l'extension n'est plus affichée « installée » avec un bouton
  d'installation désactivé (impasse) : elle est signalée et retirée de la
  liste, donc réinstallable depuis le catalogue en un clic. Ses réglages, eux,
  sont conservés.
- **Le bouton de téléchargement ne recouvre plus la page.** Sur une page à
  vidéo, deux boutons fixes occupaient le coin supérieur droit — par-dessus le
  contenu, et cliquables : les commandes de la page situées dessous devenaient
  inaccessibles. Ils sont remplacés par **une seule pastille de 30 px posée sur
  la vidéo**, à demi effacée au repos, qui déplie « Vidéo » et « Audio
  seulement » au clic. La couche qui la porte laisse passer les clics
  (`pointer-events: none`), le menu se referme au clic ailleurs ou sur Échap, et
  la pastille suit la vidéo au défilement et au redimensionnement.
- **Text Snippets 1.3.1 : les champs email s’étendent enfin.** Sur un
  `input[type=email]` (comme sur number ou date), le navigateur n'expose pas
  l'API de sélection : `selectionStart` vaut `null`. Le script renonçait donc
  silencieusement, et `;email` restait tel quel dans tous les champs d'adresse
  — y compris ceux des Réglages et des formulaires d'inscription. Quand la
  position du caret est indisponible, l'abréviation est maintenant cherchée en
  fin de valeur. L'extension est réexportée en 1.3.1.
- **Éditeur de capture : l’outil Texte écrit enfin.** Choisir « Texte » puis
  cliquer sur l’image faisait apparaître le champ de saisie… et le refermait
  aussitôt : l’action par défaut du `mousedown` retirait le focus de la zone à
  peine montée, ce qui passait pour une sortie de champ et validait un texte
  vide. Le clic ne vole plus le focus, et le champ est focalisé dès qu’il
  s’ouvre. Entrée valide, Maj+Entrée passe à la ligne, Échap abandonne.
- **Bandeau d'appel : le bon bouton, au bon moment.** Le bandeau se fiait à la
  seule catégorie `call` de la notification Android — or un appel sortant, un
  appel déjà décroché et un appel manqué la portent aussi. Il proposait donc
  « Décrocher » sur un appel déjà en cours. Orbit lit maintenant l'état dans la
  notification : **ça sonne** → *Refuser* / *Décrocher* ; **en cours ou
  sortant** → *Terminer l'appel* seul, avec la durée ; **manqué** → aucun
  bandeau. Pendant qu'un appel vit, le détail est relu à chaque tour, sinon un
  appel décroché gardait son bouton vert.
- **Réglages : un volet qui se lit dans l'ordre.** Les dix-huit entrées sont
  regroupées (Personnalisation, Fonctionnalités, Sécurité et données, Système) ;
  **Raccourcis** quitte le haut de liste et **Profils** descend en bas, à côté
  d'**À propos**. **Affichage** fusionne dans **Apparence** : même sujet, même
  icône.
- **Studio : les raccourcis répondent sans le focus.** Ils n'étaient posés
  qu'une fois la prise lancée, alors qu'on prépare le cadrage en regardant la
  fenêtre à filmer. Ils vivent maintenant tant que le studio est ouvert, sont
  ignorés pendant une saisie dans l'interface, et passent par le portail
  `GlobalShortcuts` de Wayland — sans lui, Chromium ignore `globalShortcut`
  sans le moindre message.
- **Fenêtre détachée : zoom, rechargement et clic droit.** Cette fenêtre n'avait
  ni barre d'outils ni raccourcis : une page trop petite ou bloquée n'offrait
  aucune issue. Elle reçoit maintenant le même preload que les pages
  embarquées (donc `Ctrl + molette`), `Ctrl +` / `Ctrl -` / `Ctrl 0` pour le
  zoom, `Ctrl + R` / `F5` pour recharger, `Alt + ←/→` pour l'historique, et un
  clic droit avec copier/coller, précédent/suivant, recharger et zoom. Le zoom
  est conservé : Chromium le remettait à 100 % à chaque navigation, il est
  maintenant réappliqué au chargement suivant (y compris dans les fenêtres
  ouvertes depuis la page) et un badge affiche le palier atteint (« 125 % »).
  La fenêtre s'ouvre aussi directement au zoom de l'app.
- **Pages volantes : le vrai nom et la vraie icône du site.** Un lien libre
  s'appelait jusqu'ici par son domaine et retombait sur un globe ou l'icône
  d'un service tiers. La barre latérale affiche désormais le titre de la page
  (comme un onglet de navigateur) dès que le moteur le connaît, et l'icône est
  le favicon réellement déclaré par le site. En cause : l'écouteur de favicon
  était branché sur `favicon-updated`, un événement qui n'existe pas dans
  Electron — le bon nom est `page-favicon-updated`. Une page privée en profite
  aussi ; sa pastille de lunettes la distingue toujours.

## [1.19.1] — 2026-11-08

### Ajouté
- **Les extensions ne sont plus embarquées : elles se téléchargent.** Orbit lit
  un catalogue publié en ligne et récupère l'archive au moment où vous
  installez. Une application qui portera peut-être cent extensions ne grossit
  plus de toutes celles que personne n'installe, et une extension corrigée
  n'attend plus la prochaine version d'Orbit pour arriver. Hors ligne, le
  magasin affiche la dernière liste connue, datée ; un champ de recherche
  apparaît dès que le catalogue s'allonge, et le poids de chaque archive est
  annoncé avant le téléchargement.
- **Une page pour les extensions** sur le site : la liste se construit depuis
  le même catalogue que l'application, et chaque archive s'y télécharge
  directement — pour l'installer ensuite depuis son ordinateur.
- **Un guide pour écrire son extension** (`docs/guide-extensions.md`) : format
  attendu, ce que le moteur sait faire et ce qu'il ne sait pas, essais et
  publication.
- **Téléphone : un vrai bureau, à composer soi-même.** La barre d'état sert de
  poignée à un volet qui descend avec les notifications et les contrôles, comme
  sur le téléphone. Entre les deux, des cartes que l'on ajoute, déplace,
  redimensionne et retire ; en bas, un dock. Le bureau est **sobre par défaut**
  — l'heure et les favoris — et « tout afficher » le remplit d'un clic.
- **Téléphone : cinq cartes qui montrent le téléphone lui-même.** L'écran
  vivant (un aperçu rafraîchi, qui ouvre le miroir), l'agenda, la lecture en
  cours avec ses commandes, le stockage, et la tuile d'application — n'importe
  quelle application avec son compteur et sa dernière notification. Les widgets
  Android d'autres applications ne sont pas hébergeables (Android ne les expose
  qu'à un lanceur installé sur le téléphone) : ces cartes lisent les mêmes
  données directement sur l'appareil.
- **Téléphone : sonnerie, Ne pas déranger, Wi-Fi et Bluetooth** dans le volet et
  dans l'accès rapide flottant, avec l'état réel lu sur l'appareil.
- **Téléphone : envoyer un dossier entier**, son arborescence recréée dans les
  téléchargements. L'envoi de plusieurs fichiers à la fois existait déjà mais ne
  se devinait pas — le libellé le dit maintenant.
- **Miroir : images par seconde et débit vidéo réglables.** Ils étaient
  appliqués sans être réglables nulle part ; ce sont les deux boutons que l'on
  cherche sur une liaison sans fil.

### Modifié
- **Accès rapide au téléphone : la pastille flottante porte sa propre
  identité.** Elle affichait l'icône de la première application épinglée, donc
  elle annonçait une application alors qu'un clic ouvre un panneau. Ce panneau
  réunit désormais les applications épinglées *et* les raccourcis du téléphone.
- **Téléphone : une barre de moins.** L'en-tête répétait ce que la barre d'état
  du bureau affiche déjà, et son engrenage doublait l'onglet Réglages.
- **Le bouton Téléphone de la barre du haut ne se réimpose plus.** Il était
  réinséré à chaque démarrage : l'enlever ne servait à rien. C'est un module
  comme un autre, que l'on place soi-même.
- **Réglages du Téléphone : le ménage.** Quatre réglages qui ne pilotaient rien
  ont disparu ; trois autres, à moitié branchés, fonctionnent enfin — le tri du
  tiroir est mémorisé, « largeur minimale d'une tuile » agit vraiment, et
  « taille des icônes » vaut aussi pour le bureau.
- **Les listes d'applications remplissent la largeur.** Favoris, récentes et
  tiroir s'étalaient sur un nombre fixe de colonnes ou défilaient
  horizontalement : ils s'adaptent maintenant à la fenêtre.

### Corrigé
- **Un appel entrant pouvait s'annoncer « null ».** Le champ `tickerText` d'une
  notification Android vaut littéralement « null » quand il est vide, et ce mot
  passait pour le nom de l'appelant dès que le titre était générique.
- **Souris & Défilement 1.1.1** : correctif d'accessibilité de la page d'options
  qui n'avait jamais été publié, l'archive étant restée en retard sur ses
  sources. La publication refuse désormais cet écart.
- Un test de coffre-fort échouait au hasard une fois sur cinquante : il
  cherchait un identifiant de trois lettres dans une archive chiffrée, où une
  telle suite apparaît par pur hasard.

### Sécurité
- **Les archives d'extensions sont vérifiées avant installation.** L'adresse de
  téléchargement ne peut pas quitter le dossier du catalogue, la taille reçue
  est bornée pendant la réception, et l'empreinte SHA-256 doit correspondre à
  celle que le catalogue annonce — sans quoi l'archive est refusée, pas
  installée. Le catalogue lui-même n'est lu qu'en HTTPS, et chacune de ses
  entrées est validée avant d'être proposée.

## [1.19.0] — 2026-11-06

### Ajouté
- **Studio : la disposition « Présentation » donne enfin la priorité à ce qui
  porte l'information.** La capture garde toute la hauteur et presque toute la
  largeur ; la caméra devient une vignette posée à mi-hauteur sur le côté
  choisi — dans un coin, elle ne se distinguait plus de « écran + pastille ».
  Son **cadrage** se règle d'une touche (`O`) : *chevauché*, où elle mord sur
  la capture comme une incrustation de plateau, ou *espacé*, même vignette mais
  séparée. Sa **hauteur de pose** (haut / milieu / bas) se change avec `C` ou
  les flèches, pour la dégager de ce qu'on veut justement montrer.
- **Studio : les changements ne coupent plus l'image.** Changer de disposition,
  de cadrage ou de fond fait *glisser* la composition vers sa nouvelle place en
  une fraction de seconde, avec un fondu sur le fond. Un réglage qu'on fait
  glisser (taille de la pastille, marge) reste lui immédiat : l'animer donnerait
  un curseur que l'image suit avec un temps de retard.
- **Studio : chaque raccourci dit ce qu'il vient de changer**, sous l'aperçu —
  et dit aussi quand le réglage ne se voit pas encore (le cadrage sans caméra,
  le coin hors « écran + pastille »). Un raccourci sans effet visible était
  indiscernable d'un raccourci cassé.
- **Studio : les raccourcis marchent depuis l'application que vous filmez.**
  On filme son écran pour montrer autre chose : pendant la prise, le focus est
  ailleurs et les touches ne recevaient plus rien. Le temps de l'enregistrement
  seulement, Orbit pose les mêmes actions en raccourcis système
  (`Alt+Maj+D`, `F`, `C`, `Z`, `X`, `O`, `P`, `K`), et les libère à la fin.
  Seuls ceux réellement obtenus sont annoncés : un gestionnaire de fenêtres
  s'en réserve parfois un.
- **Studio : anneau de voix** (`V`) — un liseré respire autour de la caméra au
  rythme du micro, donc on voit qui parle. Mesuré en valeur efficace et non en
  crête, avec un seuil : sinon il clignoterait au rythme des consonnes ou
  vibrerait sur le bruit de fond.
- **Studio : coup de zoom** (`X`) — l'image se rapproche du curseur quelques
  secondes puis revient toute seule. C'est le geste qu'on fait au moment de
  montrer quelque chose, là où un zoom permanent finit par donner le mal de mer.
- **Studio : carton de titre** — quelques secondes de titre sur le fond, puis la
  composition se découvre dessous pendant qu'il s'efface.
- **Studio : la pause se voit dans la vidéo.** L'image se fige avec un bandeau
  qui reste un instant enregistré avant la coupure : à la relecture, la coupure
  se lit comme voulue au lieu d'un saut dont on se demande si on a manqué
  quelque chose.
- **Studio : cadrages mémorisés** — la mise en scène du moment s'enregistre sous
  un nom (jusqu'à cinq) et se rappelle d'un clic ou d'un `Alt`+chiffre. La
  définition et la cadence n'en font pas partie : ce sont des réglages propres à
  la machine, et les imposer donnerait une vidéo saccadée sans qu'on comprenne
  pourquoi.
- **Téléphone : la pastille des applications épinglées se replie en languette.**
  Poussée contre le bord gauche ou droit, il ne reste qu'un onglet discret ; un
  clic la rouvre, un glissement la ramène où vous voulez. Un point rouge y
  signale les notifications en attente. La pastille elle-même a maigri.
- **Veille des vulnérabilités** : un workflow hebdomadaire interroge OSV.dev et
  ouvre une alerte uniquement s'il y a quelque chose à dire. C'est le seul cas
  qu'une intégration continue classique ne voit jamais — devenir vulnérable
  sans qu'aucun commit ne soit poussé.

### Sécurité
- **`@xmldom/xmldom` passe de 0.7.13 à 0.8.15**, version abandonnée et visée par
  quinze CVE (injection via le DocType, entités externes). Elle était tirée par
  **kdbxweb**, c'est-à-dire par le parseur du XML des fichiers KDBX — donc d'une
  entrée qui vient de l'extérieur. La version corrigée est imposée en attendant
  que kdbxweb la suive.
- Trois autres avis publiés depuis la dernière version sont également couverts :
  `joi` → 18.3.1, `minimatch` → 11.0.1, `follow-redirects` → 1.16.2. Aucun
  n'était visible jusqu'ici : faute de synchronisation avec OSV.dev, l'analyse
  d'intégration continue comparait les dépendances à une liste de dix-sept
  paquets. Elle était verte sans avoir presque rien vérifié — le symptôme est
  exactement l'inverse d'une alerte.

### Modifié
- **Démarrage plus rapide** : la visionneuse de documents, le studio, le
  coffre-fort et la relecture hors ligne ne sont plus chargés au lancement mais
  à leur première ouverture. KaTeX (~280 Ko), que la visionneuse embarque pour
  les formules, sortait ainsi du paquet principal : **1145 Ko → 734 Ko**.
- **L'analyse de qualité ne tourne plus à chaque push**, mais aux versions et à
  la demande. Elle mesure une dette, qui bouge lentement ; en faire échouer un
  push plusieurs fois par jour pour les mêmes constats apprend à ne plus lire
  les notifications — y compris le jour où il y a vraiment quelque chose. Les
  tests, eux, restent à chaque push.

### Corrigé
- **Le bouton d'opacité d'une capture épinglée ne faisait rien sous Linux.**
  `BrowserWindow.setOpacity` n'existe que sous Windows et macOS et échoue en
  silence ailleurs. L'opacité est désormais appliquée dans la fenêtre, en CSS :
  même rendu partout, et la barre d'outils reste lisible à 30 %.
- **Accessibilité** : les champs de la page d'options de l'extension Souris &
  Défilement n'avaient pas d'étiquette associée — un intitulé posé à côté se
  voit, mais ne se lit pas à voix haute.

## [1.18.0] — 2026-11-05

### Ajouté
- **Annotation des captures avant enregistrement** : l'aperçu devient un
  éditeur — flèche, rectangle, ellipse, dessin libre, surligneur, texte,
  **étapes numérotées** (la pastille suivante se numérote toute seule, même
  après une annulation), **recadrage**, **masquage par pixellisation** (un flou
  se devine sur du texte, des blocs non), plus luminosité, contraste et
  saturation. Tout est dessiné DANS l'image : « Enregistrer » et « Copier »
  rendent exactement ce qui est affiché, et une capture non retouchée part
  telle quelle, sans ré-encodage. Le recadrage ne déplace pas les annotations :
  il change la fenêtre regardée, et « Tout l'écran » revient en arrière.
- **Masquage assisté des données sensibles** : adresses e-mail, IBAN, numéros
  de carte et de téléphone sont repérés **dans la page**, avant la capture —
  seul moment où le texte est encore du texte, avec ses coordonnées. Un bouton
  les masque d'un coup ; chaque masque reste une forme annulable. Les numéros
  de carte sont validés par la clé de Luhn et les IBAN par le modulo 97, pour
  ne pas masquer une référence de commande. L'échelle page → image est
  **mesurée**, jamais déduite du zoom et de la densité d'écran : un masque mal
  placé serait pire que pas de masque.
- **Épingler une capture** : la capture (annotée ou non) passe dans une petite
  fenêtre flottante toujours visible, déplaçable, redimensionnable et
  translucide au besoin (quatre niveaux) — pour la garder sous les yeux pendant
  qu'on travaille. Plusieurs épinglages se décalent en cascade. `Ctrl+C`
  copie, `Ctrl+S` enregistre, `Échap` ferme.
- **Qui appelle, dans le toast d'appel entrant** : le titre des notifications
  Android est souvent générique (« Appel entrant »). Orbit lit désormais les
  autres champs de la notification (dont les numéros portés par
  `android.people`), interroge la radio au besoin, puis **cherche le nom dans
  les contacts du téléphone**. Le toast affiche l'appelant, son numéro,
  l'application qui sonne et depuis combien de temps ça sonne ; à défaut, il
  dit franchement qu'aucune identité n'a été transmise.
- **Appels récents du téléphone** (widget d'accueil du Téléphone) : le journal
  d'appels du mobile, appels manqués en évidence, avec durée et horodatage.
  **Rappeler** lance l'appel depuis le téléphone, **Préparer** ouvre son clavier
  avec le numéro prêt (à confirmer sur l'appareil) — un appel ne part jamais par
  surprise. Les numéros inconnus du journal sont rapprochés des contacts, et un
  numéro masqué est signalé comme tel au lieu d'offrir un bouton mort.
- **Annoter l'écran** (studio : bouton « Annoter l'écran » ou touche `A`) :
  une couche de dessin plein écran, au-dessus de tout — stylo, surligneur,
  flèche, rectangle, ellipse, pointeur laser, six couleurs, trois épaisseurs,
  annuler, tout effacer. C'est une **vraie fenêtre**, donc l'enregistrement et
  les captures la reprennent telles quelles, sans que le studio ait à la
  composer, et elle fonctionne par-dessus n'importe quelle application. En mode
  pointeur, la couche est traversante : les clics vont aux applications et les
  tracés restent affichés. `Échap` rend la main, un second `Échap` ferme.
- **Envoyer un fichier au téléphone** : bouton dans les contrôles rapides de
  l'accueil du Téléphone. Le sélecteur est ouvert par le processus principal —
  aucun chemin ne vient de l'interface — et les fichiers arrivent dans les
  téléchargements du mobile. Le nom distant est assaini (ni séparateur, ni
  remontée de dossier, ni caractère de contrôle) ; les dossiers sont refusés.
- **Extension « Souris & Défilement »** (optionnelle, dans Extensions → 
  Extensions Orbit) : défilement lissé réglable (souplesse, pixels par cran,
  vitesse, sens, `Maj`+molette horizontal, défilement rapide), défilement
  automatique au clic du milieu, et une **palette de présentation**
  (`Alt+Maj+D`) — pointeur laser, stylo, surligneur, flèche, rectangle,
  ellipse, couleurs, épaisseurs, spot lumineux, halo de clic, curseur mis en
  évidence. Le pavé tactile est laissé tranquille (il défile déjà en continu)
  et les applications qui pilotent la molette elles-mêmes (cartes, Figma,
  éditeurs de code) ne sont jamais touchées.
- **Studio d'enregistrement** (`Alt+K` → « Studio », ou `Alt+Maj+S` → `4`) :
  filme un écran ou une fenêtre, avec ou sans caméra, et le met en scène —
  fond uni ou dégradé, marge, coins arrondis, ombre portée. Tout est composé
  sur un canvas, et c'est ce canvas qui est enregistré : l'aperçu EST la vidéo.
  - **Dispositions** : écran + pastille, caméra seule, côte à côte,
    présentation (caméra ronde qui chevauche le bord de la capture). La
    présentation existe aussi **sans caméra** : la capture est alors réduite et
    centrée, à la manière d'une diapositive.
  - **Caméra** : cercle ou arrondi, quatre coins, côté gauche/droite, taille,
    effet miroir.
  - **Mouvement** : halo qui met le curseur en valeur, zoom qui suit le
    pointeur en douceur.
  - **Raccourcis** pendant la prise. Accès DIRECT : `1`–`5` vont à une
    disposition, `Maj`+`1`–`8` à un fond, et les flèches placent la caméra un
    axe à la fois (`↑`/`↓` haut ou bas, `←`/`→` gauche ou droite). Les lettres
    font défiler quand on cherche encore : `F` fond, `D` disposition, `C` coin,
    `Z` zoom, `H` halo, `M` miroir. Et `P` pause, `S` arrêt, `R` réduire.
  - **« Écran seul »** garde la caméra branchée sans l'afficher : on explique
    en plein écran, puis on se réaffiche d'une touche, sans rechoisir le
    périphérique.
  - **Fenêtre réduite** : le studio se replie en une barre (chronomètre, pause,
    arrêt) — c'est ce qui permet de filmer Orbit lui-même.
  - **Définition et cadence réglables** (720p/1080p, 15/24/30 img/s) avec la
    cadence RÉELLEMENT tenue affichée pendant l'enregistrement : l'encodage se
    fait par le processeur, et une vidéo saccadée se découvre sinon à la
    relecture.
  - Sortie WebM dans « Vidéos/Orbit », conversion MP4 facultative si ffmpeg est
    présent.

### Modifié
- **Un espace de travail peut être réenregistré** sur la disposition actuelle
  (icône disquette, au survol de sa ligne) : l'ajuster n'oblige plus à le
  supprimer puis à le recréer sous le même nom.
- **La documentation se construit, elle ne se recopie plus.**
  `docs/guide-utilisateur.md` est la seule source ; `npm run docs` en dérive le
  HTML et le PDF (`scripts/build-docs.js`). Auparavant les trois fichiers
  vivaient leur vie séparément, et leur contenu divergeait. `test/docs.test.js`
  confronte en plus le guide aux listes qui vivent dans le code (outils
  d'annotation, raccourcis du studio, widgets du Téléphone, données sensibles,
  extensions du catalogue) : livrer une fonctionnalité sans la documenter fait
  désormais échouer `npm test`. La démarche est décrite dans `docs/README.md`.
- Le menu de capture (`Alt+Maj+S`) propose une quatrième voie, « Enregistrer
  une vidéo » : la question posée est la même, et on ne sait pas toujours
  d'avance si une image suffira.
- Orbit ne laisse plus Chromium endormir sa fenêtre quand elle passe en
  arrière-plan. C'est sans effet visible à l'usage, mais indispensable au
  studio : on filme son écran POUR montrer autre chose, donc Orbit passe
  derrière — et la vidéo tombait alors à deux ou trois images par seconde.

### Corrigé
- **Fermer une capture épinglée ouvrait une boîte « A JavaScript error occurred
  in the main process ».** Le gestionnaire `closed` lisait
  `win.webContents.id` alors que la fenêtre était déjà détruite
  (« Object has been destroyed »). L'identifiant est désormais retenu à la
  création.
- **Une extension Orbit livrée en version plus récente ne pouvait pas être mise
  à jour.** Le catalogue comparait les seuls NOMS et grisait le bouton dès
  qu'une extension du même nom était installée : l'ancienne version continuait
  de tourner — avec ses anciens raccourcis — sans qu'aucun écran ne le dise.
  Le catalogue compare maintenant les versions (numériquement : `1.10.0` est
  bien postérieur à `1.9.3`) et propose **« Mettre à jour »**, en affichant la
  version installée. Il ne propose jamais de revenir en arrière si la copie
  installée est plus récente que l'archive livrée.

## [1.17.3] — 2026-11-03

### Ajouté
- **Appels et applications épinglées dans Orbit Phone** : un toast global
  propose de décrocher ou refuser les appels entrants ; jusqu'à huit
  applications Android peuvent être épinglées dans une barre flottante.
- **Aperçu des captures d'écran** : choisir de sauvegarder, copier ou annuler
  après la capture, avec un délai réglable pour préparer l'écran.
- **Catalogue des modèles IA locaux** : actualiser les modèles disponibles et
  suivre leur téléchargement depuis les réglages.

### Modifié
- La correction orthographique tient compte de la langue détectée dans le texte,
  au lieu d'imposer la langue de l'interface.
- Les contrôles et erreurs de l'assistant IA sont rapprochés de la conversation.

## [1.17.2] — 2026-11-01

### Ajouté
- **Ouverture directe d'une base KeePass (.kdbx)** — Transférer → « Ouvrir une
  base KeePass ». C'est la voie COMPLÈTE : elle n'exige ni que KeePassXC
  tourne, ni association, et reprend **toutes** les entrées, y compris celles
  sans adresse de site, que le protocole navigateur ne peut pas rendre. Les
  groupes de la base deviennent des catégories ; la corbeille et les entrées
  vides sont écartées. Le fichier est lu en LECTURE SEULE et son mot de passe
  n'est ni conservé ni journalisé. KDBX 4 (Argon2) pris en charge.

### Corrigé
- **Le rapatriement KeePassXC répondait « Action incorrecte ».** L'action
  `get-database-entries` n'existe que depuis KeePassXC 2.8 ; sur 2.7.x — la
  version la plus répandue — la base ne peut pas être énumérée. Orbit interroge
  désormais, dans ce cas, les adresses de ses propres apps (ce que `get-logins`
  sait faire sur toutes les versions) et l'écran annonce clairement que
  l'import est partiel, en indiquant les deux moyens de tout rapatrier :
  KeePassXC 2.8+, ou l'ouverture directe du fichier .kdbx ci-dessus.

## [1.17.1] — 2026-11-01

### Corrigé
- **Le menu « Transférer » du coffre ne faisait rien.** Son détecteur de clic
  extérieur s'exécutait en phase capture : il refermait le menu avant que le
  clic n'atteigne l'entrée choisie. « Rapatrier la base KeePassXC », comme les
  trois autres actions, restait donc sans effet.
- **Ce menu s'ouvrait vers la gauche** et passait sous la colonne des sections
  des réglages, où ses entrées devenaient illisibles.
- **Réglages tronqués à droite** : la colonne de contenu gardait
  `min-width: auto`, donc elle refusait de rétrécir sous la largeur de son
  contenu. Une seule URL longue dans une entrée du coffre élargissait toute la
  colonne, et le panneau rognait le reste — barre d'outils et textes coupés.

## [1.17.0] — 2026-11-01

### Ajouté
- **Rapatriement KeePassXC** : un bouton recopie les identifiants de la base
  KeePassXC ouverte dans un trousseau Orbit, sans doublon (rapprochement par
  domaine et nom d'utilisateur, avec choix fusionner / écraser). Nécessite
  l'option « Allow limited access to all entries in connected databases » dans
  KeePassXC. Les entrées sans URL, que le protocole ne permet pas de récupérer,
  sont listées à la fin du rapatriement.
- **Sauvegarde chiffrée du coffre** : export `.orbitvault` en AES-256-GCM, clé
  dérivée par scrypt d'une phrase de passe dédiée, et restauration depuis
  l'application. L'archive conserve tout le trousseau (catégories, URLs
  secondaires, favoris, historique des mots de passe), contrairement au CSV.
- **Mots de passe dans la palette** : `Alt+K` cherche aussi dans les trousseaux
  déverrouillés et copie un mot de passe — ou un code TOTP — sans ouvrir les
  réglages. Le secret ne passe pas par l'interface : le processus principal
  écrit dans le presse-papiers et le vide après 30 s.
- **Vidage de l'historique** : oubli d'une page depuis `Alt+K` (bouton ou
  `Maj+Suppr`), commandes « oublier la dernière heure » et « vider tout
  l'historique », et une section Réglages → Confidentialité qui affiche ce qui
  est mémorisé, permet d'arrêter l'enregistrement et de vider par période.
- **Rendu markdown enrichi** (visionneuse de documents) : formules
  mathématiques TeX (`$…$`, `$$…$$`, `\(…\)`, `\[…\]`) mises en forme par
  KaTeX, lecteurs audio et vidéo (chargés seulement au clic), notes de bas de
  page numérotées avec aller-retour, titres soulignés, alertes GitHub
  (`> [!NOTE]`), échappements `\*` et adresses web reconnues sans crochets.
- **Sauvegarde automatique chiffrée du coffre** : archive `.orbitvault` écrite
  à intervalle régulier dans un dossier au choix, avec rotation des N dernières.
  La phrase de passe est confiée au trousseau du système ; sans trousseau
  disponible, Orbit refuse d'activer la fonction plutôt que d'écrire la phrase
  en clair. Seuls les trousseaux déverrouillés sont archivés, et l'écran le dit.
- **Déverrouillage sans saisie** (facultatif, par trousseau) : le mot de passe
  maître peut être confié au trousseau du système de la machine. L'écran
  explique ce que ça implique. La mémorisation est oubliée automatiquement si le
  mot de passe maître change ou si le trousseau est supprimé.
- **Code 2FA dans les pages** : après un remplissage, un bouton ⏱ remplit le
  champ de code du site — ou le copie par le processus principal si le champ
  n'existe pas encore, auquel cas le code n'entre jamais dans la page. Orbit
  revérifie que l'entrée demandée appartient bien au domaine affiché.
- **Réglages → Général → Recherche** : chaque source de la palette `Alt+K`
  (pages visitées, pages ouvertes, identifiants, code 2FA) s'active ou se coupe
  séparément.

### Corrigé
- **Alignement des colonnes de tableau** dans la visionneuse de documents :
  `|---:|` était analysé mais jamais appliqué, une colonne de nombres restait
  collée à gauche.

### Modifié
- L'écran d'export distingue la sauvegarde chiffrée (recommandée) de l'export
  CSV / JSON en clair, désormais présenté comme un outil de migration.
- **`npm test` passe au vert sans `node_modules`** : `shields-rules` n'a plus
  besoin de `tldts` (son module testé ne dépend de rien), et les trois fichiers
  qui exercent une vraie bibliothèque (react-markdown, zustand) sont ignorés
  avec une raison lisible au lieu d'échouer. La construction d'une page volante
  sort du magasin vers `src/lib/flyPages.js`, désormais testée sans dépendance.
- **Dictionnaire i18n découpé par domaine** (`src/lib/i18n/`) : le fichier
  unique dépassait 3 900 lignes. L'API ne change pas, et le test vérifie en
  plus qu'aucune clé n'est définie dans deux modules — un doublon y serait
  silencieux.
- Le choix des sources d'identifiants porte aussi le bouton de code 2FA des
  pages, pour que la décision reste au même endroit.
- Les notes de bas de page des réponses de l'assistant sont mises en valeur au
  lieu de se confondre avec le dernier paragraphe.

## [1.16.2] — 2026-10-27

### Ajouté
- **Santé du coffre-fort** : évaluation des mots de passe faibles ou réutilisés,
  statistiques de robustesse et vérification facultative des mots de passe
  compromis avec le protocole k-anonymity de Have I Been Pwned.
- **Import de trousseaux** : choisissez de fusionner ou remplacer un trousseau
  existant portant le même nom.
- **Formulaires et snippets** : `Alt+Maj+F` remplit les champs visibles du
  formulaire actif ; Text Snippets développe immédiatement les abréviations,
  y compris dans les modales.
- **Documentation publique** : guides utilisateur et développeur, guide PDF et
  page de présentation Orbit publiable avec GitHub Pages.

### Corrigé
- Les extensions et raccourcis de page sont maintenant disponibles dans les
  fenêtres détachées et leurs fenêtres de connexion.
- Le chargement des extensions dans une session détachée attend leur
  synchronisation avec les réglages du profil.

## [1.16.1] — 2026-10-25

### Ajouté
- **Gestionnaire de téléchargements** : page dédiée aux téléchargements,
  historique, choix du dossier, liens torrent magnet et options de médias.
- **Web Clipper** : capture locale d'une sélection ou d'une page, recherche
  dans la bibliothèque et export Markdown d'une capture ou de toute la collection.
- **Correcteur hors ligne** : détection du système et du runtime Java pour
  guider l'installation de LanguageTool sur Linux, macOS et Windows.

### Corrigé
- Le choix du dossier de destination ne déclenche plus de demande de dossier
  en double et les téléchargements sont finalisés dans le dossier sélectionné.
- Le serveur de modèles locaux limite maintenant le CORS aux origines Orbit
  autorisées ; les liens magnet sont validés avant d'ouvrir le client torrent.
- Les tests imbriqués d'agents sont maintenant exécutés de manière fiable sous
  Node 22, utilisé par la CI.
- Les releases mettent à jour le manifeste npm et le lockfile ensemble. Le
  workflow de release ne se déclenche que sur un tag de version.

## [1.16.0] — 2026-10-24

### Ajouté
- **Discussions IA enrichies** : réponses et messages affichent le Markdown
  (titres, listes, tableaux, code et liens) ainsi que les formules LaTeX,
  intégrées ou sur plusieurs lignes.
- **Espace de travail IA** : discussions et agents sont accessibles depuis une
  barre latérale repliable. Les agents sont classés par catégorie, leurs
  commandes `/` sont propres à l'agent actif, et les réponses comme les
  conversations peuvent être copiées, supprimées ou exportées en Markdown,
  seules ou en groupe.
- **Accueil Orbit Phone** : « Tout effacer » écarte les notifications du
  téléphone ; le fond peut être choisi parmi des dégradés ou photos, une image
  locale ou une URL. Les widgets Orbit de l'accueil restent personnalisables.
- **Personnalisation de l'espace de travail** : dossiers et liens partagés entre
  profils complètent la réorganisation des applications dans la barre latérale.

### Corrigé
- Les téléchargements de modèles locaux utilisent désormais des révisions
  immuables, une taille attendue et une empreinte SHA-256 vérifiée. Les choix
  SmolLM2 135M et Qwen2.5 0.5B correspondent à leurs vrais fichiers publiés ;
  le modèle Llama 1B incomplet n'est plus proposé.
- Les règles de permissions demandent une décision explicite pour les accès
  sensibles et refusent par défaut quand aucune interface de confirmation n'est
  disponible.

### Sécurité
- Mise à jour d'Electron et des dépendances vulnérables ; l'audit npm ne relève
  plus de vulnérabilité connue.
- Le rendu Markdown de l'assistant n'exécute pas le HTML fourni et neutralise
  les liens non sûrs ; les images distantes ne sont pas chargées.

## [1.15.0] — 2026-10-22

### Ajouté
- **Orbit Phone — bureau repensé** : favoris et applications récentes en
  cartes compactes, avec une disposition qui utilise toute la largeur disponible.
  Les commandes Écran, Miroir, Retour, Accueil, Récents et Volume sont accessibles
  directement depuis l'accueil, sans ouvrir le tiroir d'applications.
- **Contrôles Android** : bascule du Wi-Fi et du Bluetooth, commandes de volume
  et raccourcis vers les réglages Android du réseau, du son et de l'appareil.
  Les contrôles rapides peuvent être masqués dans les réglages du bureau Phone.

### Corrigé
- **Réorganisation des applications** : le glisser-déposer dans l'espace entre
  deux applications les place maintenant près de la cible visée, au lieu de les
  envoyer en fin de liste. Un repère indique l'insertion avant ou après la cible.
- **Suggestions du correcteur** : les corrections orthographiques utilisent le
  menu natif pour que Chromium conserve le champ actif et remplace effectivement
  le mot sélectionné.
- **Choix du dossier de téléchargement** : les erreurs d'ouverture du sélecteur
  sont désormais signalées dans les réglages, et le dialogue démarre dans un
  dossier valide.

### Modifié
- Les commandes rapides de Phone sont regroupées avec les raccourcis d'écran
  dans une barre compacte ; les actions par icône affichent leur libellé au
  survol et les sections Favoris/Récents s'étendent lorsqu'elles sont seules.

## [1.14.0] — 2026-10-13

### Ajouté
- **Ouvrir des liens avec Orbit** : Orbit se propose dans la liste « Ouvrir avec »
  du système pour les liens web (`http` / `https`) et les fichiers `.html` /
  `.htm` / `.xhtml`. Rien ne change tant qu'on n'active pas cette option dans
  Réglages : on ne prend **jamais** le gestionnaire par défaut. Une fois activé,
  un lien ou un fichier reçu depuis l'extérieur s'ouvre dans une **page volante**
  (session isolée, jetable).
- **Page d'accueil personnalisable** : quand aucune app n'est ouverte dans un
  profil, on affiche maintenant une page d'accueil au lieu d'un écran noir.
  Fond configurable (presets dégradés, image, flou/assombrissement),
  raccourci Alt+K affiché sur la page, et quelques widgets légers.

### Corrigé
- **Impossible de se connecter depuis une app en localhost** : les cookies d'un
  site local (`localhost`, `127.0.0.1`) étaient supprimés lors de la navigation.
  La cause était la règle des Boucliers qui classait ces requêtes comme tierces
  : la règle replie désormais sur l'hôte quand l'origine n'a pas de domaine
  enregistrable — sans toucher aux tiers (un vrai site tiers reste bloqué).

### Modifié
- Le choix des liens reçus (cli, second-instance, `open-url`, `open-file` macOS)
  est centralisé dans `electron/open-links.js` : règles strictes (http/https
  uniquement, et uniquement les pages `.html`), gère les arguments cités,
  ignore les options CLI et le serveur de dev.
- **Release** : ajout des déclarations d'association dans `package.json` (`linux`
  `mimeTypes`, `mac` `fileAssociations` + `protocols`) et d'un module
  `electron/default-app.js` pour la proposition réversible sur Linux.

### Interne
- `electron/open-links.js` et `electron/default-app.js` couverts par des tests
  unitaires (dépôt intégrité, types MIME, refus hors-Linux, non-écrasement
  d'un fichier étranger).
- Suite de tests portée à **294 tests**.

## [1.13.0] — 2026-10-09

### Ajouté
- **Mémoire et CPU de chaque app** : survoler une ligne de la barre latérale
  (une application installée comme une page volante) affiche sa mémoire
  résidente et son CPU, **ainsi que le classement des cinq plus gourmandes**
  avec leur total — de quoi repérer d'un coup d'œil l'app qui mange la machine,
  sans les survoler une par une. Le relevé est **local** et ne tourne que
  pendant le survol (toutes les 2 s). Une app en veille, non chargée, ou dont le
  processus de rendu n'est pas encore né, affiche un état explicite (« en
  veille », « non chargée », « relevé en cours ») plutôt qu'un chiffre faux.

### Corrigé
- **Page blanche sur une adresse IP littérale** : avec « passer en HTTPS »
  activé, Orbit réécrivait `http://192.168.1.50:8080` en `https://…`. Un serveur
  joignable en `IP:port` (NAS, box, backend auto-hébergé, dev local) ne parle
  presque jamais TLS — le handshake échouait et la page restait **blanche**,
  alors qu'un navigateur classique l'affiche sans broncher. Les adresses IP
  (IPv4 comme IPv6) sont désormais traitées comme les hôtes locaux : jamais
  « upgradées ».
- **Correcteur orthographique : la suggestion ne remplaçait rien** : cliquer un
  mot proposé dans le menu contextuel laissait le mot fautif souligné — « rien
  ne change ». Le menu est une surcouche HTML dans la fenêtre d'Orbit : il
  prenait le focus de la fenêtre, alors que Chromium remplace le mot de la frame
  **focalisée**, c'est-à-dire celle de l'app. Le remplacement visait donc une
  frame qui n'était plus la bonne. Le menu ne vole plus le focus, et le
  remplacement attend qu'il soit effectivement acquis avant d'agir.

### Interne
- Le relevé de mémoire passe par `app.getAppMetrics()` :
  `webContents.getProcessMemoryInfo()` n'existe pas dans le build Electron
  épinglé, et l'appel échouait silencieusement.
- Suite de tests portée à **234 tests** (dont l'exclusion des IP littérales de
  la réécriture HTTPS).

## [1.12.0] — 2026-09-29

### Ajouté
- **Synchronisation entre machines** (Réglages → Sauvegarde) : profils, apps,
  conteneurs, espaces de travail, automatisations et réglages restent
  identiques sur tous vos postes. Orbit n'héberge rien — il dépose un fichier
  **chiffré** dans un dossier que vous choisissez (Drive, Nextcloud, Dropbox,
  partage réseau…), et c'est ce service qui le convoie. La fusion se fait
  entité par entité : ajouter une app sur le portable pendant qu'on en renomme
  une sur le fixe ne perd aucune des deux modifications.
- **Pages volantes** : tapez une adresse dans `Alt/⌘ + K` et elle s'ouvre
  *dans* Orbit, dans une section dédiée en bas de la barre latérale. Éphémères
  (elles disparaissent à la fermeture), avec leur propre session jetable — et
  promouvables en vraie application d'un clic droit.
- **Recherche transverse** dans `Alt/⌘ + K` : retrouvez « cette page vue hier »
  sans vous rappeler dans quelle app. La palette cherche désormais dans le
  titre des pages ouvertes et dans votre historique de navigation, puis rouvre
  la page dans son application d'origine. L'historique reste **local** : il
  n'entre jamais dans la synchronisation, et les pages de connexion n'y sont
  pas consignées.
- **Automatisations** (Réglages → Automatisations) : des règles « quand ceci,
  fais cela ». Router un lien vers une app précise (`github.com` → votre app
  GitHub), l'ouvrir en page volante, dans le navigateur, ou le bloquer. Et
  basculer de profil à heure fixe, certains jours seulement.

### Corrigé
- **Fenêtres secondaires non redimensionnables** : les pop-ups (connexion
  Google, liens externes) restaient figées à leur taille d'ouverture. Sans
  cadre système, elles ne recevaient aucune bordure de redimensionnement —
  elles ont désormais leurs propres poignées sur les quatre bords et les quatre
  coins, et le double-clic sur l'en-tête les agrandit.
- **Restauration d'une sauvegarde invalide** : le message d'erreur affichait un
  texte technique au lieu de « Fichier de sauvegarde invalide ».
- **Calendrier de l'en-tête** : les info-bulles des flèches de mois
  affichaient leur clé de traduction brute.
- **Interface en anglais** : trois libellés de la barre latérale (Boutique,
  Profils, Réglages) restaient en français.

### Sécurité
- La **phrase secrète de synchronisation** est confiée au trousseau de votre
  système d'exploitation (comme la clé KeePassXC), jamais écrite en clair sur
  le disque.
- Une **page volante n'écrit jamais dans les cookies d'une app connectée** :
  elle garde sa propre session jetable, purgée à sa fermeture, même dans un
  profil configuré en session partagée.

### Interne
- Suite de tests portée de 24 à **177 tests**, toujours sans aucune dépendance
  à installer. ESLint (avec les règles React Hooks) ajouté au projet et branché
  sur l'intégration continue.

## [1.11.1] — 2026-09-15

### Ajouté
- **Écran partagé — redimensionnement en grille** (3-4 apps) : glissez les
  séparateurs entre les panneaux pour ajuster leurs tailles (en plus du mode
  2 apps déjà ajustable).

### Corrigé
- **Écran partagé — le redimensionnement « collait »** : en glissant le
  séparateur, dès que le curseur passait sur une app le drag restait actif (la
  taille suivait la souris même après avoir lâché). Un voile de capture pendant
  le glissement corrige le problème.

## [1.11.0] — 2026-09-15

### Ajouté
- **Écran partagé — dispositions personnalisables** (façon Snap Windows 11) :
  choix de la forme via des vignettes dans le menu Écran partagé — maître à
  gauche / droite / haut / bas, colonnes, lignes, grille 2×2.
- **Placement libre des apps** : une grille de zones cliquables reflète la
  disposition ; on clique deux zones pour échanger les apps (gauche/droite
  **et** haut/bas).
- Les apps de portée **« tous les profils »** peuvent désormais être mises en
  écran partagé avec les apps du profil ouvert.
- Premiers **tests unitaires** (partition de session, disposition de barre,
  raccourcis, génération de mots de passe) et **analyse Argus** en intégration
  continue.

### Modifié
- À 3 apps, la disposition remplit tout l'espace (maître + 2) — fini la
  cellule vide avec « + ». Le déplacement des panneaux se choisit dans le menu.

### Corrigé
- **Calendrier** de la barre : en anglais, les en-têtes de jours étaient
  décalés (dimanche en premier) alors que la grille commence le lundi → la date
  du jour tombait sous le mauvais jour. En-têtes alignés en lundi-premier.

## [1.9.0] — 2026-09-06

### Ajouté
- Extension **Fake Data Filler** intégrée à Orbit : bouton 🎲 sur les champs
  de formulaire (sauf connexion), raccourci **Alt+F**, valeurs personnalisables
  dans **Réglages → Extensions**, export en ZIP pour partage.
- Installation d'extensions depuis un **ZIP** ou un dossier dépaqueté
  (Réglages → Extensions) — les ZIP distributables sont partagés dans le dépôt
  (color picker, page → Markdown, text snippets, notes, QR code…).
- Le menu contextuel s'enrichit des actions proposées par les extensions
  installées (extraction de couleur, page → Markdown, etc.).
- Barre : les extensions **épinglables** en icônes directes ; les autres se
  replient derrière une pastille unique (liste dépliable au clic).

### Modifié
- Les réglages « Données de test » quittent « Général » pour rejoindre
  l'extension Fake Data Filler (Réglages → Extensions).
- Texte de remplissage des champs plus réaliste (phrases complètes au lieu de
  « Lorem »).

### Corrigé
- **Text Snippets** : les abréviations créées dans la page d'options ne se
  déclenchaient jamais — les options s'ouvrent désormais dans la partition de
  l'app active, partageant le même stockage (chrome.storage) que les content
  scripts.
- Le générateur natif de mot de passe ne se superposait plus au panneau de
  l'extension Fake Data Filler.
- Les items d'extension du menu contextuel sont nettoyés quand le menu se
  ferme sans action, et un clic dans une app embarquée referme les menus de
  la barre.

## [1.7.4] — 2026-08-25

### Corrigé
- Erreurs d'affichage d'alert dans orbite.
- Mise à jour du gestion des micros et confirmation, alerte etc.. et appel par les applicaiton de messagerie.

## [1.7.3] — 2026-08-27

### Corrigé
- KeePassXC ne proposait plus aucun identifiant. Les pages de connexion
  donnent elles-mêmes le focus au champ au chargement ; ce focus arrive avant
  toute interaction, la protection anti-récolte le refuse — et `focusin` ne se
  redéclenche jamais sur un champ déjà focalisé, donc le clic ne relançait
  rien. La recherche est maintenant rejouée sur le clic.
- La page d'une app « tous les profils » ne s'affichait que dans son profil
  d'origine : elle apparaissait dans la barre latérale mais restait invisible
  ailleurs.

### Ajouté
- Choix de la source des identifiants : KeePassXC, trousseaux intégrés, les
  deux ou aucun. Le filtrage est appliqué dans le processus principal.
- Notes de version consultables dans l'application (onglet « À propos »).

### Modifié
- La recherche de mise à jour rejoint l'onglet « À propos », auprès du numéro
  de version, au lieu d'être répétée dans « Général ».
- L'interrupteur « activer KeePassXC » disparaît au profit du choix de source :
  il ne décidait que la moitié de la question.

## [1.7.2] — 2026-08-26

### Ajouté
- Coffre-fort de mots de passe intégré : trousseaux chiffrés AES-256-GCM, clé
  dérivée par scrypt, mot de passe maître jamais stocké. Catégories, TOTP,
  audit local, import/export, verrouillage automatique.
- Proposition d'enregistrement après une connexion et générateur de mot de
  passe à l'inscription, dans la page.
- Mode épuré : en-tête, barre latérale et barre du bas masquables, révélés au
  bord de l'écran, zone par zone.
- Menu contextuel dessiné par Orbit : rangée d'icônes de navigation, sections,
  navigation au clavier. Menu natif en repli.
- Lecture vocale des pages via le moteur du système, et voix neuronales hors
  ligne avec Piper (installation à la demande).
- Portée d'une app : ce profil seulement, ou tous les profils.
- Bloqueur de pub réglable app par app.
- Raccourci de changement de profil.

### Modifié
- Les favoris deviennent des « épinglés » : plus de doublon dans la liste.

### Corrigé
- Les téléchargements en cours ne sont plus interrompus quand l'application
  passe en arrière-plan, et quitter avec un téléchargement actif demande
  confirmation.
- Les modales et menus se ferment au clic à l'extérieur, y compris quand ce
  clic a lieu dans une page embarquée.
- Le panneau des téléchargements ne se fermait plus à chaque ligne supprimée.

### Sécurité
- Fuses Electron activées au packaging (`runAsNode`, inspection, `NODE_OPTIONS`,
  chargement depuis l'asar uniquement, intégrité de l'asar, chiffrement des
  cookies).
- Les pages embarquées ne peuvent plus atteindre les commandes du coffre.
- `shell.openExternal` valide le schéma des URL venues d'une page embarquée.
- Remplissage automatique refusé dans un champ invisible et avant toute
  interaction réelle de l'utilisateur.

## [1.7.1] — 2026-08-25

### Corrigé
- Erreurs de notifications.
- Mise à jour du catalogue d'applications.

## [1.7.0] — 2026-08-25

### Ajouté
- Capture d'écran d'une page d'application.

### Corrigé
- Détection audio dans les pages web.
- Affichage du bouton sur le bord de l'application.
- Son de notification.

---

Les versions antérieures à 1.7.0 n'ont pas de notes rédigées : leur historique
se lit dans les commits (`git log v1.6.0`).
