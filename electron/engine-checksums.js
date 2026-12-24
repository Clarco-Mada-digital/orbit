// ---------------------------------------------------------------------------
// Empreintes SHA-256 des moteurs téléchargés à la demande.
//
// Ni Piper ni LanguageTool ne publient d'empreinte. Leur version étant figée
// dans Orbit, on inscrit ici celle des archives officielles, relevée le
// 24/12/2026 : un fichier remplacé depuis, sur le serveur ou en chemin, est
// refusé avant d'être extrait. Changer de version = mettre à jour ces valeurs.
// ---------------------------------------------------------------------------
export const PIPER_SHA256 = {
  'piper_linux_aarch64.tar.gz': 'fea0fd2d87c54dbc7078d0f878289f404bd4d6eea6e7444a77835d1537ab88eb',
  'piper_linux_x86_64.tar.gz': 'a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992',
  'piper_macos_aarch64.tar.gz': '6b1eb03b3735946cb35216e063e7eebcc33a6bbf5dd96ec0217959bf1cdcb0cc',
  'piper_macos_x64.tar.gz': 'ced85c0a3df13945b1e623b878a48fdc2854d5c485b4b67f62857cf551deaf8b',
  'piper_windows_amd64.zip': 'f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea',
};

export const LANGUAGETOOL_SHA256 = {
  '6.6': '53600506b399bb5ffe1e4c8dec794fd378212f14aaf38ccef9b6f89314d11631',
};

export function assertChecksum(name, expected, actual) {
  if (!expected) throw new Error(`Aucune empreinte connue pour ${name} : installation refusée.`);
  if (expected !== actual) {
    throw new Error(`Empreinte de ${name} incorrecte : téléchargement refusé.`);
  }
}
