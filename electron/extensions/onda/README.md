# Onda — tes émissions, à l’heure

App d’extension d’Orbit (≥ 1.25.0). **Tout le code est ici** : Orbit n’affiche
que la page (`app.html`) et prête ses outils génériques (`window.orbit`, voir
`docs/guide-extensions.md` §5). Une correction ou une nouveauté d’Onda se livre
donc par une nouvelle version de cette extension — elle arrive toute seule chez
les utilisateurs —, sans nouvelle version d’Orbit.

## Ce que fait Onda

Ce n’est **pas une radio** : pas d’antenne, rien ne tourne en continu, et les
fichiers ne sont gardés que le temps choisi. On choisit ce qu’on veut écouter
et quand ; Onda le récupère à l’avance et le joue à l’heure.

- **Sources** : plusieurs liens par émission (YouTube, Facebook, SoundCloud,
  Mixcloud, Vimeo… via yt-dlp, fichiers audio, flux RSS), podcast, dossier de
  l’ordinateur (lu sur place), radio en direct.
- **Choix de l’épisode** (repris d’Ondaria) : le nouveau, le plus récent, par
  date (dans le titre, avec décalage pour les rediffusions), dans l’ordre (n°
  d’épisode), au hasard sans répétition, le plus ancien, alphabétique, toujours
  le même ; plusieurs à la suite ; le même toute la journée ou N passages ;
  repli si rien ne correspond ; filtres (mots, exclusions, âge, durée).
- **Surveillance** des liens : fréquence, jours, plage horaire, une
  publication par jour.
- **Horaire** : jours + heures, heures selon le jour, dates précises, période
  de validité.
- **Départ** : demander, lancer tout seul, après ce qui joue, dans la file.
- **Semaine** : ce qui passera et ce qui manque ; vérification automatique du
  lendemain chaque soir.
- **Enchaînements** au choix (musique composée, dossier, webradio), **Ma
  matinale**, **magnétoscope**, **écouter plus tard**, minuterie de sommeil,
  reprise, vitesse, saut des silences, volume égalisé, conservation réglable.

## Fichiers

| Fichier | Rôle |
|---|---|
| `manifest.json` | App, permissions, commandes (palette, clic droit, automatisations) et outil de l’assistant |
| `app.html`, `styles.css`, `app.js`, `ui.js` | Interface |
| `lib.js` | Logique pure (horaires, choix, filtres, flux…) — testée par `test/onda-extension.test.js` |
| `engine.js` | Horloge, récupération, surveillance, semaine, conservation |
| `player.js`, `music.js` | Lecteur et musique d’enchaînement |
| `store.js`, `host.js` | Mémoire (`data.json` de l’app) et pont vers Orbit |

## Publier

```bash
node scripts/export-extensions.cjs onda   # ZIP + catalogue
git push                                   # GitHub Pages → mise à jour automatique
```

Augmenter `version` dans `manifest.json` à chaque publication : Orbit ne met à
jour que vers une version plus récente.
