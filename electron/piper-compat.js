import fs from 'fs';

// Réglages de la voix lisibles par le moteur Piper autonome (2023.11). Les
// voix rééditées au format Piper 1.5 ajoutent des groupes de voyelles de
// plusieurs caractères (« aɪ »…) que ce moteur refuse (« Phonemes must be one
// codepoint ») et il s'arrête net. On les retire dans « <voix>.compat.json » :
// ils ne servent pas à sa prononciation et les autres sons gardent leur
// numéro, la voix est donc identique. Même nom de fichier qu'Ondaria, pour
// partager ce fichier quand le dossier des voix est commun.
export function compatibleConfig(config) {
  let json;
  try {
    json = JSON.parse(fs.readFileSync(config, 'utf8'));
  } catch {
    return config;
  }
  const map = json?.phoneme_id_map;
  const multi = map && typeof map === 'object' && Object.keys(map).some((k) => [...k].length !== 1);
  if (!multi && !('vowel_clusters' in (json || {}))) return config;
  const compat = config.replace(/\.onnx\.json$/, '.compat.json');
  try {
    if (fs.statSync(compat).mtimeMs >= fs.statSync(config).mtimeMs) return compat;
  } catch {
    /* pas encore fabriqué */
  }
  if (map) for (const k of Object.keys(map)) if ([...k].length !== 1) delete map[k];
  delete json.vowel_clusters;
  try {
    const tmp = `${compat}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(json));
    fs.renameSync(tmp, compat);
    return compat;
  } catch {
    return config; // dossier en lecture seule : on tente quand même
  }
}
