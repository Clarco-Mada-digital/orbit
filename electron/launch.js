export function desktopEntry(executable, args = []) {
  const command = [executable, ...args].map(value => {
    if (!value || /[\r\n\0]/.test(value)) throw new Error('Invalid executable path');
    return '"' + value.replace(/%/g, '%%').replace(/["`$\\]/g, '\\$&').replace(/\\/g, '\\\\') + '"';
  }).join(' ');
  return `[Desktop Entry]\nType=Application\nName=Orbit\nExec=${command}\nTerminal=false\n`;
}

export function callbackProtocol(value) {
  if (typeof value !== 'string' || /[\s"<>\\\p{Cc}]/u.test(value)) return null;
  const scheme = /^([a-z][a-z0-9+.-]{1,100}):\/[^\s]/i.exec(value)?.[1].toLowerCase();
  if (!scheme || /^(https?|ftp|file|javascript|data|blob|filesystem|about|chrome.*|devtools|resource|view-source|shell|search.*|ms-.*|windows.*|powershell|cmd|smb|nfs|ssh|telnet|intent|vbscript|wscript|mailto)$/.test(scheme)) return null;
  try {
    return new URL(value).protocol === scheme + ':' ? scheme : null;
  } catch {
    return null;
  }
}
