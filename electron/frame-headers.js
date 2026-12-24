// Ce qui interdit à un site d'être affiché dans Orbit, et rien d'autre : le
// reste de sa politique de sécurité est conservé. Logique pure, testée.

// Retire la directive `frame-ancestors` d'une valeur de CSP, garde le reste.
// Renvoie null si, une fois retirée, il ne reste plus rien d'utile.
export function stripFrameAncestors(cspValue) {
  const kept = String(cspValue)
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d && !/^frame-ancestors\b/i.test(d));
  return kept.length ? kept.join('; ') : null;
}

// Réécrit une clé de header CSP (valeur = tableau de chaînes chez Electron).
function rewriteCspHeader(headers, key) {
  const value = headers[key];
  if (!value) return;
  const list = Array.isArray(value) ? value : [value];
  const next = list.map(stripFrameAncestors).filter(Boolean);
  if (next.length) headers[key] = next;
  else delete headers[key];
}

// Retire X-Frame-Options + frame-ancestors d'un jeu de headers (mutation en place)
export function stripFramingHeaders(headers) {
  delete headers['x-frame-options'];
  delete headers['X-Frame-Options'];
  for (const key of Object.keys(headers)) {
    if (/^content-security-policy(-report-only)?$/i.test(key)) {
      rewriteCspHeader(headers, key);
    }
  }
}
