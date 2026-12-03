# Orbit 🛰

**Hub applicatif tout-en-un** pour Windows, macOS et Linux — regroupez toutes vos
apps web (Gmail, Slack, Notion, ChatGPT…) dans une seule fenêtre, avec profils,
sessions isolées et multi-comptes.

![Orbit](docs/orbit-welcome.png)

📘 **Documentation complète :** [guide utilisateur PDF](docs/guide-utilisateur.pdf) ·
[guide utilisateur](docs/guide-utilisateur.md) ·
[guide développeur](docs/guide-developpeur.md) ·
[site de présentation](docs/index.html)

> D'autres captures (interface principale, écran partagé…) sont les bienvenues :
> déposez vos PNG dans `docs/` et référencez-les ici.

## ⬇️ Téléchargement

Récupérez la dernière version sur la page des **[Releases](https://github.com/Clarco-Mada-digital/orbit/releases/latest)** :

| Plateforme | Fichier |
|-----------|---------|
| 🪟 **Windows** | `Orbit-Setup-<version>.exe` (installateur) ou `Orbit-<version>.exe` (portable) |
| 🐧 **Linux** | `Orbit-<version>.AppImage` (portable, mise à jour auto) ou `orbit_<version>_amd64.deb` |
| 🍎 **macOS** | `Orbit-<version>.dmg` |

> L'app n'est pas signée : Windows (SmartScreen) et macOS (Gatekeeper) afficheront
> un avertissement « éditeur inconnu ». Choisissez « Exécuter quand même » /
> clic droit → Ouvrir.

## ✨ Fonctionnalités

- 🎯 **Profils multiples** — séparez pro et perso (Travail 💼, Personnel 🏠…)
- 🔒 **Sessions isolées** — chaque app a son coffre à cookies ; profil « partagé » possible (SSO)
- 👥 **Conteneurs multi-comptes** — plusieurs comptes d'un même service (2 Gmail…)
- 🖥️ **Écran partagé & espaces de travail** — 2 à 4 apps côte à côte, dispositions enregistrées
- 🪟 **Fenêtre détachée** — sortez une app dans sa propre fenêtre (2ᵉ écran)
- ⚡ **Palette de commandes** (`Alt/⌘ + K`) — apps, actions, mais aussi **calculatrice**
  (`4*4`, `20% de 150`, `sqrt(2)`), **conversions** (`10 km en mi`, `100 usd en eur`,
  `255 in hex`, `#6366f1`, `today + 30 jours`) — Entrée copie le résultat
- 🧩 **En-tête configurable** — choisissez les modules affichés et leur zone
  (gauche / centre / droite) : horloge, météo, batterie, moniteur système,
  minuteur de concentration (Pomodoro), profil actif…
- 🪟 **Fenêtres secondaires habillées** — les pop-ups (connexion Google, liens
  externes) s'ouvrent aux couleurs d'Orbit, coins arrondis et en-tête épuré
- 🔎 **Recherche dans la page** (`Ctrl/Cmd + F`)
- ✍️ **Relecture locale Orbit** — clic droit sur un texte sélectionné dans un champ
  pour repérer des fautes fréquentes en français ou en anglais ; les suggestions
  sont modifiables avant application et le texte reste sur l’appareil
- 📚 **LanguageTool local facultatif** — moteur de grammaire français/anglais
  téléchargeable à la demande depuis les réglages du correcteur ; nécessite Java 17+
  et plusieurs centaines de Mo d’espace disque. Orbit détecte Windows, macOS et les
  distributions Linux courantes et propose la commande d’installation adaptée
  (APT pour Debian, Ubuntu et Linux Mint). Le serveur reste chaud cinq minutes pour
  accélérer les vérifications suivantes ; les règles rapides d’Orbit restent
  disponibles en repli
- ⌨️ **Raccourcis de relecture** — `Alt + Maj + E` (ou `⌘ + Maj + E` sur macOS)
  pour relire le champ actif sans IA ; `Alt + Maj + I` (ou `⌘ + Maj + I`) pour
  ouvrir la relecture IA avec la sélection courante ou le contenu du champ
- 💬 **Discussion IA dédiée** — `Alt + Maj + A` (ou `⌘ + Maj + A` sur macOS)
  ouvre une fenêtre de conversation indépendante du correcteur ; activation,
  raccourci et touche personnalisables dans Paramètres → Assistant IA
- 🤖 **Assistant IA local facultatif** — modèles téléchargeables et vérifiés par
  empreinte : SmolLM2 (Hugging Face), Gemma 3 270M / 1B (Google), LFM2 700M
  (Liquid AI), Qwen (Alibaba), pour corriger, reformuler, résumer ou discuter ;
  le texte reste sur l’appareil. Orbit recommande les modèles adaptés à la
  mémoire détectée et à WebGPU.
- 🛠️ **Un assistant qui agit** — avec un fournisseur qui gère les outils, l'assistant
  lit la page affichée (« Joindre la page », ou `? question` dans `Alt+K`), ouvre
  une app ou une adresse à côté, met des apps côte à côte ou en veille, crée une app,
  une note, une automatisation… Chaque action passe par une carte **Faire / Annuler**
- 🔌 **Serveur MCP local** — Claude Desktop, Claude Code ou Cursor pilotent Orbit avec
  les mêmes outils : désactivé par défaut, `127.0.0.1` uniquement, jetons révocables
  par client avec niveaux d'accès, confirmation dans Orbit
- 💡 **Conseils d'utilisation** — sans IA ni réseau : raccourcis, écran partagé,
  veille des apps oubliées, sites à transformer en app, habitudes à automatiser
- 📚 **Lire plus tard** (`rl` dans `Alt+K`) et **historique du presse-papiers**
  facultatif (`cb`), en mémoire seulement et sans jamais garder de secret
- 🌐 **Fournisseurs IA au choix** — Ollama, LM Studio, OpenRouter, Groq, Gemini,
  xAI, OpenAI, Anthropic, Mistral, DeepSeek et d’autres services compatibles OpenAI.
  Orbit local reste le choix par défaut ; les clés sont chiffrées par le stockage
  sécurisé du système, et l’envoi à un fournisseur externe exige un consentement explicite.
  Les paramètres permettent de tester la clé/connexion et de lancer un essai sur le modèle
  choisi ; pour les serveurs compatibles OpenAI, un identifiant de modèle peut être saisi
  manuellement si l’endpoint de découverte n’est pas disponible.
- 🔎 **Zoom par app**, **veille** des apps inactives, **favoris**
- 🧅 **Réseau privé : Tor et VPN intégrés** — pour tout Orbit, un profil ou une
  seule app. Tor officiel (vérifié par empreinte, ponts Snowflake/obfs4/meek,
  nouvelle identité, sites `.onion`) et VPN WireGuard (Proton VPN Free, Mullvad…)
  sans droits administrateur. Fermé par défaut : tunnel coupé = rien ne part en
  direct ; DNS et WebRTC confinés ; aucune trace d’historique ni favicon hors
  tunnel pour les apps Tor ; liseré de couleur et avertissement avant toute
  sortie du tunnel. **Annuaire de 14 sites `.onion` officiels**
  (DuckDuckGo, BBC, Proton Mail…), chacun vérifié à la source
- 🚨 **Mode panique** — un raccourci global (`Ctrl+Alt+H` par défaut) cache toutes
  les fenêtres, coupe le son, ferme les coffres et verrouille Orbit ; en option,
  coupe Tor/VPN et efface les données des apps Tor
- 🔐 **Verrouillage** (global + par profil) et **verrouillage auto** après inactivité
- 💾 **Sauvegarde/restauration chiffrée** de la configuration, catégorie par
  catégorie (espace de travail, automatisations, API, bases de données,
  historique, autorisations…), et **synchronisation** entre ordinateurs
- 🗄️ **Base de données** — SQLite, MySQL/MariaDB, PostgreSQL, SQL Server et
  **Oracle** (sans Instant Client) : tables, édition, requêtes, analyse, diagramme
- 📱 **Téléphone Android** — miroir, notifications, apps, **fichiers dans les deux
  sens** (explorateur, récupération, glisser-déposer) ; **sans câble** par QR
  code (Android 11+) ou « Passer en sans fil », avec reconnexion automatique
- 🏪 **Boutique de 166 apps** aux icônes embarquées (affichage instantané, hors
  ligne, sans service tiers)
- 🎬 **Téléchargement vidéo/audio** (yt-dlp) depuis n'importe quel site
- 🛡️ **Bloqueur de pub** intégré et **remplissage KeePassXC**
- 🔑 **Coffre-fort de mots de passe** — trousseaux chiffrés (AES-256-GCM + scrypt),
  TOTP (y compris un bouton ⏱ dans les pages), contrôle de santé,
  **rapatriement de la base KeePassXC en un clic**, **sauvegarde chiffrée
  `.orbitvault`** manuelle ou automatique, et déverrouillage facultatif par le
  trousseau du système (l'export CSV/JSON reste disponible pour migrer vers un
  autre gestionnaire)
- 🔎 **Palette `Alt+K` configurable** — apps, calculs, conversions, pages
  visitées, pages ouvertes et mots de passe : chaque source s'active ou se coupe
  dans les réglages
- 🔄 **Mises à jour automatiques** (AppImage / Windows)
- 🎨 **Thèmes** clair/sombre/auto, polices et couleur d'accent

## 🚀 Développement

```bash
git clone https://github.com/Clarco-Mada-digital/orbit.git
cd orbit
npm install
npm run electron:dev
```

### Build local

```bash
npm run electron:build   # binaires dans dist-electron/ (plateforme courante)
```

## 📦 Publier une version

Les builds multi-plateformes sont automatisés par **GitHub Actions** : il suffit de
pousser un tag de version.

```bash
npm version minor -m "chore(release): v%s"   # bump + commit + tag
git push origin master --follow-tags          # déclenche le CI
```

Le workflow compile sur Linux, Windows et macOS puis publie automatiquement la
release avec tous les artefacts et des notes de version générées depuis les
commits.

## 🏗️ Architecture

- **Frontend** : React 18 + Vite + TailwindCSS + Zustand (persisté)
- **Desktop** : Electron 43, `<webview>` embarquées (partitions par profil/app)
- **Mises à jour** : electron-updater (feed GitHub Releases)
- **Assistant local** : Transformers.js + ONNX Runtime, modèles installés à la demande
- **Icons** : Lucide React

### 🧩 Extensions (Fake Data Filler et autres)

Orbit intègre un bouton **🎲 « Remplir avec des données de test »** sur les champs de
formulaire non de connexion. Il détecte le type du champ (email, nom, téléphone, ville,
date, IBAN, carte de test, etc.) et le remplit avec des données réalistes depuis des
listes locales — comme les extensions **Fake Filler** (Chrome) ou **Fake Data Filler**
(Firefox).

**Images de test.** Un champ d’avatar (ou d’URL de photo) reçoit l’adresse d’un portrait
de stock ([randomuser.me](https://randomuser.me)) ou d’une photo aléatoire
([picsum.photos](https://picsum.photos)) ; l’insertion d’une image est facultative et se
coupe dans **Réglages → Extensions** (« Photos et images de test »). Un
`<input type="file">` qui attend une image reçoit, lui, un fichier PNG **dessiné
localement** dans un `<canvas>` puis injecté via `DataTransfer` : aucun réseau, et les
sites qui vérifient le type MIME ou affichent un aperçu y voient un vrai fichier.
Seuls les champs de fichier qui acceptent une image sont touchés (un `accept=".pdf"`
est ignoré).

#### Architecture des extensions

```
extensions-dist/            ← ZIPs distribuables (SUIVI EN GIT, publiés sur GitHub Pages,
                               PAS embarqués dans l'application)
  └── fake-data-filler-orbit.zip   (29 Ko, Manifest V3)
  └── color-picker.zip             (28 Ko) — pipette de couleur (bouton 🎨, Alt+C)
  └── page-to-markdown.zip         (21 Ko) — page → Markdown (clic droit, Alt+M)
  └── text-snippets.zip            (14 Ko) — abréviations extensibles (;email → texte complet)
  └── sticky-notes.zip             (14 Ko) — notes par site (bouton 📝, Alt+N)
  └── qr-code-generator.zip        (17 Ko) — QR codes locaux (bouton ⊞, Alt+Q, clic droit)
  └── web-clipper.zip              — captures locales de pages et de sélections, recherche et export Markdown

userData/extensions/         ← Extensions installées par l'utilisateur (Electron, jamais en git)

# Les sources des extensions présentes dans electron/extensions/ sont suivies en git.
# Pour créer/modifier une extension :
#   1. Créer electron/extensions/<mon-extension>/ localement
#   2. Lancer npm run export:extensions
#   3. Le ZIP est créé dans extensions-dist/ et suivi en git
#   4. Un push sur master le publie sous /extensions/ (le catalogue d'Orbit)
```

#### Fake Data Filler — intégré nativement

- Le bouton 🎲 apparaît automatiquement sur les champs de formulaire, y compris
  les champs d’image (avatar, couverture) et les listes déroulantes
- Raccourci **Alt+F** pour remplir le champ focalisé
- Raccourci **Alt+Maj+F** pour remplir les champs visibles du formulaire actif
- Types reconnus : identité (prénom, nom, nom complet, identifiant, sexe, date de
  naissance, âge), coordonnées (email, téléphone, adresse, ville, code postal, pays,
  région), société/fonction, sujet et texte libre, URL, avatar et images, dates et
  heures, couleurs, cases et boutons radio, IBAN français valide (clé modulo 97),
  numéro de carte de test valide au sens de Luhn, date d’expiration et CVC
- Personnalisation dans **Réglages → Extensions** → section Fake Data Filler
- Toggle **Activer/Désactiver** pour masquer le bouton 🎲
- Export en ZIP pour partage : **Réglages → Extensions → Exporter en ZIP**

#### Installation manuelle d'une extension depuis ZIP

1. Récupérer le ZIP depuis `extensions-dist/` (ex: `web-clipper.zip`) — utile
   surtout hors ligne : sinon, le magasin de **Réglages → Extensions** les
   télécharge lui-même
2. Dans Orbit : **Réglages → Extensions → Extensions installables → Installer depuis ZIP**
3. Sélectionner le fichier ZIP
4. L'extension est extraite et chargée automatiquement

#### Web Clipper

- Sur une page web, ouvrir le bouton flottant **⌑** pour capturer la sélection
  ou le texte de l'article/page.
- Les captures restent dans le stockage local de l'extension ; aucune donnée
  n'est envoyée à un service distant.
- **Ouvrir mes captures** donne accès à la recherche, à l'export Markdown
  individuel ou groupé et à la suppression des captures.

#### Distribution des extensions

Les archives ne sont **pas embarquées dans l'application**. Orbit lit un
catalogue publié et télécharge l'archive au moment de l'installation : une
application qui portera peut-être cent extensions ne grossit pas de celles que
personne n'installe, et une extension corrigée n'attend pas la prochaine
version d'Orbit.

- Les ZIP et `catalog.json` sont dans `extensions-dist/` (suivis en git)
- Pour créer/actualiser tous les ZIPs : `npm run export:extensions`
- Pour créer un ZIP spécifique : `npm run export:extensions -- <nom-dossier>`
- Pour ne régénérer que le catalogue : `npm run export:extensions -- --catalog-only`
- Un push sur `master` publie `extensions-dist/` sur GitHub Pages sous
  `/extensions/` (workflow `pages.yml`) : c'est le catalogue que lit Orbit
- Chaque entrée porte la **taille** et l'**empreinte SHA-256** de son archive ;
  une archive dont l'empreinte ne correspond pas est refusée à l'installation
- `ORBIT_EXTENSIONS_URL` vise un autre catalogue (recette, miroir interne)
- Hors ligne, le magasin affiche la dernière copie connue du catalogue, datée
- Les utilisateurs qui téléchargent une release n'ont **pas** d'extensions pré-installées

#### Écrire sa propre extension

Un guide dédié décrit le format, ce que le moteur supporte (et ce qu'il ne
supporte pas), le champ `orbit.nativeApp`, les essais et la publication :
**[docs/guide-extensions.md](docs/guide-extensions.md)**. La liste des
extensions disponibles, avec téléchargement direct des archives, est publiée
sur [la page Extensions](https://clarco-mada-digital.github.io/orbit/extensions.html).

#### Ajouter une nouvelle extension

1. Créer un dossier dans `electron/extensions/` (ex: `electron/extensions/mon-extension/`)
2. Ajouter un `manifest.json` + les fichiers de l'extension (content.js, icônes...)
3. Générer le ZIP : `npm run export:extensions`
4. Le ZIP est créé dans `extensions-dist/mon-extension.zip`

Point technique : les extensions Chrome installées **par le Chrome Web Store ne
fonctionnent pas bien dans Orbit** (contenu des webviews, sandboxing, API limitées).
C'est pourquoi Fake Data Filler est fourni en tant qu'extension **locale** : le
bouton 🎲 est déjà intégré nativement dans Orbit (via `credentials-preload.cjs`),
et l'extension exportable est un portage autonome pour les utilisateurs avancés.

## 🧪 Tests

```bash
npm test   # lance tous les tests unitaires (passgen, raccourcis, sessions, layout…)
```

## 📄 Licence

MIT © 2026

---

Fait avec ❤️ pour rassembler vos apps web au même endroit.
