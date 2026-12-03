// ---------------------------------------------------------------------------
// Scripts exécutés DANS une page (webview.executeJavaScript) pour les outils
// de l'assistant : lire le texte, cliquer, remplir un champ.
//
// Toute valeur venue de l'IA est passée par JSON.stringify — jamais collée
// telle quelle dans le code. Les scripts ne renvoient que des données simples
// (chaînes, nombres) et ne touchent jamais aux champs de mot de passe.
// ---------------------------------------------------------------------------

export const MAX_PAGE_TEXT = 20_000;

// Texte lisible de la page : on préfère <main>/<article>, on retire ce qui
// n'est pas du contenu (scripts, styles, menus de navigation répétés).
export function readPageScript(maxChars = MAX_PAGE_TEXT) {
  return `(() => {
    try {
      const pick = document.querySelector('main, article, [role="main"]') || document.body;
      if (!pick) return { ok: false, reason: 'empty' };
      const clone = pick.cloneNode(true);
      clone.querySelectorAll('script, style, noscript, template, svg, canvas, iframe, input[type="password"]').forEach((n) => n.remove());
      const text = String(clone.innerText || clone.textContent || '')
        .replace(/[ \\t\\u00a0]+/g, ' ')
        .replace(/\\n\\s*\\n\\s*\\n+/g, '\\n\\n')
        .trim();
      const selection = String(window.getSelection ? window.getSelection() : '').trim().slice(0, 4000);
      return {
        ok: true,
        title: String(document.title || '').slice(0, 300),
        url: location.href,
        text: text.slice(0, ${Number(maxChars) || MAX_PAGE_TEXT}),
        truncated: text.length > ${Number(maxChars) || MAX_PAGE_TEXT},
        selection,
      };
    } catch (e) {
      return { ok: false, reason: 'error', message: String(e && e.message || e) };
    }
  })()`;
}

// Recherche partagée : normalise un libellé (accents, casse, espaces).
const NORMALIZE_FN = `const norm = (s) => String(s || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/\\s+/g, ' ').trim();
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return false;
        const cs = getComputedStyle(el);
        return cs.visibility !== 'hidden' && cs.display !== 'none';
      };`;

export function clickScript(text) {
  return `(() => {
    try {
      ${NORMALIZE_FN}
      const wanted = norm(${JSON.stringify(String(text || ''))});
      if (!wanted) return { ok: false, reason: 'empty' };
      const nodes = Array.from(document.querySelectorAll('button, a[href], [role="button"], [role="link"], [role="menuitem"], [role="tab"], input[type="submit"], input[type="button"], summary, label'));
      const label = (el) => norm(el.innerText || el.value || el.getAttribute('aria-label') || el.title || '');
      const candidates = nodes.filter(visible);
      const target = candidates.find((el) => label(el) === wanted) || candidates.find((el) => label(el).includes(wanted));
      if (!target) return { ok: false, reason: 'not-found' };
      if (target.closest('form') && target.closest('form').querySelector('input[type="password"]') && /submit/i.test(target.type || '')) {
        return { ok: false, reason: 'login-form' };
      }
      target.scrollIntoView({ block: 'center' });
      target.click();
      return { ok: true, label: String(target.innerText || target.value || target.getAttribute('aria-label') || '').trim().slice(0, 120) };
    } catch (e) {
      return { ok: false, reason: 'error', message: String(e && e.message || e) };
    }
  })()`;
}

export function fillScript(field, value) {
  return `(() => {
    try {
      ${NORMALIZE_FN}
      const wanted = norm(${JSON.stringify(String(field || ''))});
      const value = ${JSON.stringify(String(value ?? ''))};
      if (!wanted) return { ok: false, reason: 'empty' };
      const fields = Array.from(document.querySelectorAll('input, textarea, select, [contenteditable="true"], [role="textbox"]'))
        .filter((el) => visible(el) && !el.disabled && !el.readOnly);
      const describe = (el) => {
        const parts = [el.getAttribute('aria-label'), el.placeholder, el.name, el.id, el.title];
        if (el.id) {
          const lab = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
          if (lab) parts.push(lab.innerText);
        }
        const wrap = el.closest('label');
        if (wrap) parts.push(wrap.innerText);
        const by = el.getAttribute('aria-labelledby');
        if (by) by.split(/\\s+/).forEach((id) => { const n = document.getElementById(id); if (n) parts.push(n.innerText); });
        return parts.filter(Boolean).map(norm);
      };
      const match = (el, exact) => describe(el).some((d) => (exact ? d === wanted : d.includes(wanted)));
      const target = fields.find((el) => match(el, true)) || fields.find((el) => match(el, false));
      if (!target) return { ok: false, reason: 'not-found' };
      const type = String(target.type || '').toLowerCase();
      if (type === 'password' || type === 'file' || type === 'hidden' || /cc-|one-time-code|current-password|new-password/.test(target.autocomplete || '')) {
        return { ok: false, reason: 'sensitive-field' };
      }
      target.focus();
      if (target.isContentEditable || target.getAttribute('role') === 'textbox') {
        target.textContent = value;
      } else if (target.tagName === 'SELECT') {
        const opt = Array.from(target.options).find((o) => norm(o.text) === norm(value) || o.value === value);
        if (!opt) return { ok: false, reason: 'no-option' };
        target.value = opt.value;
      } else {
        const proto = target.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(target, value); else target.value = value;
      }
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: 'error', message: String(e && e.message || e) };
    }
  })()`;
}
