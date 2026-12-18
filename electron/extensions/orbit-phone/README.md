# Téléphone Orbit

Extension **optionnelle** d'Orbit. Elle n'embarque pas de code d'interface
dans les pages web : elle déclare au manifeste `orbit.nativeApp: "phone"`, et
Orbit active alors son pont natif (adb/scrcpy). Il n'y a donc **pas de
`content.js`** : rien n'est injecté dans les sites, tout se passe côté
application de bureau.

Sans elle :

- aucun bouton Téléphone dans la barre d'Orbit ;
- aucune app dans la barre latérale (elle n'y a jamais sa place) ;
- aucune commande adb/scrcpy acceptée ;
- le pont natif n'est pas chargé en mémoire et l'interface Téléphone n'est
  jamais téléchargée par le renderer.

## Installation

1. Dans Orbit : **Extensions → Extensions Orbit**, puis **Installer** en face de
   « Téléphone Orbit » (l'archive est livrée avec Orbit, mais reste inerte tant
   qu'elle n'est pas installée). Sinon : **Installer un ZIP** et choisissez
   `orbit-phone.zip` (dossier `extensions-dist/` du dépôt).
2. Un bouton **Téléphone** apparaît dans la barre du haut (avant la cloche),
   avec le nombre de notifications du mobile.
3. Branchez le téléphone en USB avec le **débogage USB** activé, ou utilisez la
   connexion sans fil (Android 11+).
4. Depuis le panneau, installez le moteur scrcpy embarqué — Orbit le télécharge
   dans ses propres données, sans toucher au système.

## Fonctionnement

- **Bouton de barre** → panneau Téléphone (Échap ou croix pour fermer). Rien
  n'est monté tant que le panneau n'est pas ouvert.
- **Accueil personnalisable** : horloge, batterie, notifications, favoris,
  applications récentes et contrôles rapides peuvent être affichés ou masqués.
  Quatre dégradés et quatre photos sont proposés ; une image locale (PNG, JPEG,
  WebP ou GIF, jusqu'à 4 Mo) ou une URL d'image peut aussi servir de fond.
  « Tout effacer » écarte les notifications du téléphone (mise en sommeil
  Android de 24 h, comme l'action individuelle). Les contrôles rapides ajustent
  le volume, pilotent le Wi-Fi et le Bluetooth via ADB et ouvrent les réglages
  Android du réseau, du son ou de l'appareil. Certains constructeurs peuvent
  restreindre les commandes radio ; Orbit affiche alors l'erreur et laisse les
  réglages Android accessibles.
  Les cartes de cet accueil sont des widgets Orbit : les widgets Android
  publiés par des applications installées ne sont pas hébergés ici, car cela
  nécessite un hôte de widgets Android natif.
- Les raccourcis **Écran**, **Miroir**, **Retour**, **Accueil**, **Récents** et
  **Volume** restent accessibles directement sur le bureau, sans ouvrir le
  tiroir d'applications. Les favoris et les apps récentes y sont affichés en
  cartes compactes et défilantes.
- **Applications** : recherche par nom, paquet ou initiales, ouverture de liens,
  favoris et récents.
- **Wi-Fi et Bluetooth** sont visibles sur l’accueil, dans le panneau flottant
  et sous **Réglages → Connexions**. Un clic ouvre les réglages Android.
  Les noms apparaissent si Orbit et Android les transmettent. « Activé »
  indique seulement que la radio fonctionne. « Non connecté » indique
  qu’Android confirme l’absence de connexion.
  Choisissez le réseau, entrez le mot de passe dans Android ou confirmez
  l’association Bluetooth. Pour changer de Wi-Fi sans perdre la connexion
  à Orbit, branchez le téléphone en USB.
- **Portail** ouvre `http://neverssl.com/` dans le navigateur du téléphone
  pour permettre la redirection vers le portail Wi-Fi. Si le réseau ne
  redirige pas le navigateur, utilisez la notification de connexion Android
  dans le volet du miroir.
- **Ouverture des applications** dans **Réglages → Fenêtres des applications**
  permet de conserver une fenêtre par application ou de tout ouvrir dans le
  miroir. Par défaut, Téléphone, Contacts et Messages partagent l’écran réel
  pour suivre les changements d’application et le choix de la carte SIM.
  Le miroir affiche aussi les autres contenus visibles sur le téléphone.
  Les autres applications utilisent chacune un écran virtuel scrcpy
  (`--new-display --start-app`, scrcpy 3.0+ et Android 11+).
- **Fermer l'app** ferme sa fenêtre scrcpy. Fermer l'espace Téléphone dans Orbit
  laisse ouvertes les fenêtres d'applications déjà lancées.
- **Notifications** : Orbit sonde le téléphone toutes les 12 s (liste des clés
  seule), affiche les notifications dans sa propre cloche (section Téléphone)
  et peut alerter le bureau. Actions : ouvrir l'app concernée sur le téléphone,
  écarter (sommeil 24 h côté Android — seule action permise par ADB), voir le
  volet sur le mobile.
- **Appels**. Le bandeau propose **Décrocher** et **Refuser** lorsque
  la notification indique un appel entrant. Si le sens est incertain,
  **Voir l’écran du téléphone** permet de vérifier directement dans Android. Ces commandes utilisent les touches d'appel Android via ADB ; le
  résultat dépend des permissions et du constructeur du téléphone.
  Le toast dit **qui** appelle : beaucoup de dialers titrent « Appel entrant »
  et laissent l'identité ailleurs, Orbit lit donc aussi les autres champs de la
  notification (dont les numéros portés par `android.people`), interroge la
  radio au besoin, puis cherche le nom dans les **contacts du téléphone**
  (`phone_lookup`). À défaut, il annonce franchement un appelant inconnu
  plutôt que d'afficher un libellé qui ne nomme personne.
- **Appels récents** (widget d'accueil) : le journal d'appels du téléphone,
  appels manqués en évidence, avec la durée et l'horodatage. **Rappeler** lance
  l'appel depuis le mobile (`ACTION_CALL`) ; **Préparer** ouvre son clavier avec
  le numéro prêt, à confirmer sur l'appareil (`ACTION_DIAL`) — un appel ne part
  jamais par surprise. Un numéro masqué est signalé comme tel, sans bouton
  mort. Lecture seule du journal, via le shell ADB (`READ_CALL_LOG`).
- **Envoyer un fichier** (contrôles rapides de l'accueil) : `adb push` vers les
  téléchargements du téléphone. Le sélecteur de fichiers est ouvert par le
  processus principal — l'interface ne transmet jamais de chemin — et le nom
  distant est assaini. Les dossiers sont refusés (un envoi récursif réserverait
  des surprises).
- **Le presse-papiers partagé** n'a pas d'implémentation ADB sur Android
  moderne : seule l'application au premier plan peut lire le presse-papiers.
  Dans une fenêtre miroir, scrcpy assure déjà la synchronisation dans les deux
  sens — c'est la voie à utiliser.
- **Répondre à un SMS depuis Orbit n'est pas possible**, et ce n'est pas un
  oubli : l'action « Répondre » d'une notification Android est un `RemoteInput`,
  qu'ADB ne peut pas déclencher. La voie « pré-remplir puis valider » dépend du
  clavier et de l'application de messagerie, donc ne marcherait qu'ici ou là.
- **Applications épinglées** : l'icône punaise des applications ajoute jusqu'à
  huit raccourcis à une barre flottante toujours accessible dans Orbit. Cliquez
  sur une icône pour ouvrir son application dans une fenêtre scrcpy ; utilisez
  le petit bouton × de la bulle pour la désépingler.
- **Réglages** : moteur scrcpy, résolution et fréquence de l'aperçu, taille des
  icônes, orientation et densité des fenêtres d'applications, adaptation au
  redimensionnement, widgets et ambiance de l'accueil, alertes de bureau,
  connexion USB/sans fil.

## Désinstallation

**Extensions → Téléphone Orbit → poubelle** : le bouton disparaît de la barre,
le panneau se ferme et l'écran virtuel est arrêté. Les réglages de l'app
(dernier appareil, favoris) restent dans les données d'Orbit et sont retrouvés
si l'extension est réinstallée.

## Prérequis

- Orbit **1.14** ou plus récent.
- Aucun `adb` ni `scrcpy` système n'est nécessaire : l'app installe les siens.
- Écran virtuel : Android 11+ et appareil déverrouillé.
