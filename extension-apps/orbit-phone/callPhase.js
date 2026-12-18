import { describeCallState } from '../../src/lib/phone.js';

// « Ringing » peut être la tonalité entendue par la personne qui appelle.
// Le ticker Android peut encore contenir le premier état après décrochage.
function classify(fields) {
  const lines = fields.map((s) => String(s || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const has = (pattern) => lines.some((s) => pattern.test(s));
  const state = describeCallState({ title: lines[0], text: lines[1], bigText: lines[2], subText: lines[3] });
  if (state === 'ended') return state;
  if (has(/^calling\b(?!\s+you\b)|^appel en attente de r[ée]ponse|num[ée]rotation|composition du num[ée]ro|vous appelez|^appel (?:audio |vid[ée]o )?vers\b|\bsortant\b|\boutgoing\b|\bdiall?ing\b/i)) return 'outgoing';
  if (state === 'ongoing' || has(/en ligne avec|appel actif|en attente|call connected|\b\d{1,2}:\d{2}\s*$/i)) return 'ongoing';
  if (has(/\bcalling you\b|\bvous appelle\b|\bvous appelant\b|\b(?:incoming|entrant)\b|\brecevoir un appel\b/i)) return 'ringing';
  if (has(/\bringing\b|^sonnerie|^ça sonne|^appel(?: audio| vid[ée]o)?[.…]+$/i)) return 'uncertain';
  return 'unknown';
}

export function callPhase(notification, previousPhase, recentlyDialed = false) {
  const { title, text, bigText, subText, ticker } = notification;
  let phase = classify([text, bigText, title, subText]);
  if (phase === 'unknown') phase = classify([ticker]);
  if (['ended', 'ongoing', 'unknown'].includes(phase)) return phase;
  // Une mise à jour tardive du même appel ne doit pas reproposer de décrocher.
  if (previousPhase === 'ongoing') return 'ongoing';
  if (previousPhase === 'outgoing') return 'outgoing';
  if (recentlyDialed && phase === 'uncertain') return 'outgoing';
  if (recentlyDialed && phase === 'ringing') return 'uncertain';
  return phase;
}
