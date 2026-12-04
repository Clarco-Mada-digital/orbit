# Onda

Extension **optionnelle** d'Orbit (`orbit.nativeApp: "onda"`) : tes émissions,
à l'heure. Ce n'est pas une radio qui tourne en continu : Onda récupère ce que
tu veux écouter, te **prévient à l'heure prévue**, et la lecture démarre d'un
clic sur la notification.

Elle s'ouvre depuis le menu des extensions (ou la palette, Ctrl+K → « Onda ») ;
aucune icône n'est ajoutée d'office à la barre.

## Sources

| Type | Exemples | Ce qu'Onda fait |
| --- | --- | --- |
| Podcast | flux RSS / Atom | prend l'épisode voulu et le télécharge à l'avance |
| Vidéo / audio en ligne | chaîne ou playlist YouTube, page Facebook, SoundCloud… | yt-dlp, **audio seul** |
| Radio en direct | flux MP3/AAC, `.m3u`, `.pls`, HLS | prévient à l'heure, ou l'enregistre (magnétoscope) |
| Fichier audio | adresse directe d'un `.mp3`, `.m4a`… | téléchargé à l'avance |

Pour chaque émission : jours (ou une date unique), heure, et quel épisode
prendre — *le plus récent*, *celui du jour* (date dans le titre ou de
publication) ou *seulement un nouveau*.

**OPML** : les abonnements d'une autre app de podcasts s'importent d'un coup
(en pause, il reste à choisir l'heure de chacun) ; tes podcasts s'exportent
de la même façon.

## À l'heure

- Récupération 15 min à 12 h avant (réglable) ; échec visible dans la Semaine.
- Notification « C'est l'heure » → clic → lecture. Dans Orbit, une carte
  « Écouter / Plus tard ».
- **Mode réveil** (par émission) : lecture automatique, volume qui monte en 20 s.
- **Air Focus** : pendant un Boost, la notification attend la fin (3 h au plus).
- **Émissions manquées** : Orbit était fermé ? Elles sont listées à
  l'ouverture, épisode récupéré.

## Enchaîner comme à la radio

Quand deux émissions se suivent à moins de *N* minutes, Onda demande à la fin
de la première s'il faut mettre de la musique jusqu'à la suivante — Oui, Non,
Toujours, Jamais pour ces deux. La musique : générée (moteur d'Air Focus),
ton dossier de musique ou une webradio. La seconde émission démarre seule à
l'heure (réglable). Le choix se règle aussi d'avance dans la Semaine.

## Ma matinale

Un bonjour, la date et la météo (Open-Meteo, ville choisie par toi) lus par la
voix d'Orbit, puis les épisodes du jour de tes émissions choisies, puis un peu
de musique. À une heure fixe, ou en mode réveil.

## Lecture

Reprise à la seconde près, vitesse 0,8× à 2×, saut des silences et volume égalisé
entre épisodes (analyse ffmpeg si présent), touches média du clavier,
mini-lecteur quand l'app est fermée, **minuterie de sommeil** (15 à 90 min,
ou fin de l'épisode, avec un fondu). Une lecture Onda coupe le Boost Air Focus.

## Écouter plus tard

Clic droit sur un lien (ou une page) → « Onda — écouter plus tard » : l'audio
est récupéré dans ta file. Aussi depuis la palette, la Bibliothèque ou
l'assistant (« ajoute cette vidéo à Onda »).

## Conservation

Ce n'est pas une radio : rien n'est gardé longtemps. Au choix, supprimé après
écoute, ou au bout de 1, 3, 7 ou 30 jours, avec un plafond de place (500 Mo à
10 Go). Un épisode **épinglé** n'est jamais supprimé ; ceux attendus dans les
prochaines 24 h non plus.

## Données

Tout reste sur l'ordinateur, dans `<données d'Orbit>/onda/`. Seules sorties
réseau : les sources que tu ajoutes, et Open-Meteo si tu actives la météo de
Ma matinale (nom de la ville puis coordonnées). L'assistant ne peut pas
viser une adresse du réseau local (protection contre une page piégée).

## Intégrations

- Assistant : outil `onda` (programme, programmer, écouter plus tard, jouer).
- Palette : Onda, Ma matinale maintenant, Écouter cette page plus tard.
- Automatisations : « Onda : lancer Ma matinale », « Onda : arrêter la lecture ».
