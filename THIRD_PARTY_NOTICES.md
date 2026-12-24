# Mentions des tiers

## Traitement du texte malgache (MG-Voca)

`src/lib/mgText.js` est une transposition en JavaScript de `mg_text.py` du
projet **mg-voca** (fork de **tiny-voca** par n4ze3m), sous licence
**Apache 2.0** — https://github.com/n4ze3m/tiny-voca ; modèle publié sur
https://huggingface.co/darioooooo0o/malagasy-tts-mgvoca.

Modifications : réécriture en JavaScript, sans changement des règles
(l'empreinte du traitement est identique à celle de l'original).

Texte de la licence : https://www.apache.org/licenses/LICENSE-2.0

## Voix téléchargées

Les voix ne sont pas distribuées avec Orbit : elles sont téléchargées à la
demande depuis Hugging Face, chacune sous sa propre licence (affichée sur sa
fiche) :

- **Piper** (rhasspy/piper-voices) : licence propre à chaque voix (voir son
  `MODEL_CARD`).
- **MMS-TTS** (Meta, conversions ONNX) : **CC BY-NC 4.0**, usage non
  commercial uniquement.
- **MG-Voca** : Apache 2.0 ; voix entraînées sur le jeu de données
  **Afrivoice Malagasy** de Digital Umuganda (CC BY 4.0), avec modifications
  (rééchantillonnage, filtrage, alignement, transcriptions automatiques).

## Polices de l'interface

**Inter** (The Inter Project Authors — https://github.com/rsms/inter) et
**JetBrains Mono** (The JetBrains Mono Project Authors —
https://github.com/JetBrains/JetBrainsMono) sont distribuées avec Orbit, sans
modification, sous licence **SIL Open Font License 1.1** —
https://openfontlicense.org
