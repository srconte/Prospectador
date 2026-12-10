/** Utilitários de telefone (Brasil). */

export function onlyDigits(s) {
  return String(s || '').replace(/\D/g, '');
}

/**
 * Normaliza para DDD + número (10 ou 11 dígitos), sem o 55.
 * Retorna null se não parecer um telefone brasileiro válido.
 */
export function normalizeBR(raw) {
  let d = onlyDigits(raw);
  if (!d) return null;
  d = d.replace(/^0+/, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return null;
  const ddd = Number(d.slice(0, 2));
  if (ddd < 11 || ddd > 99) return null;
  if (d.length === 11 && d[2] !== '9') return null;
  return d;
}

export function isMobile(br) {
  if (!br) return false;
  if (br.length === 11) return true;
  return /^[6-9]/.test(br.slice(2));
}

/** Números candidatos (com 55) para checar no WhatsApp, do mais provável ao menos. */
export function whatsappCandidates(raw) {
  const br = normalizeBR(raw);
  if (!br) return [];
  const ddd = br.slice(0, 2);
  const num = br.slice(2);
  if (num.length === 9) return [`55${ddd}${num}`, `55${ddd}${num.slice(1)}`];
  if (/^[6-9]/.test(num)) return [`55${ddd}9${num}`, `55${ddd}${num}`];
  return [`55${ddd}${num}`]; // fixo: pode ser WhatsApp Business
}

export function formatBR(raw) {
  const br = normalizeBR(raw);
  if (!br) return raw || '';
  const ddd = br.slice(0, 2);
  const num = br.slice(2);
  return num.length === 9 ? `(${ddd}) ${num.slice(0, 5)}-${num.slice(5)}` : `(${ddd}) ${num.slice(0, 4)}-${num.slice(4)}`;
}

export function jidToDigits(jid) {
  return onlyDigits(String(jid || '').split('@')[0].split(':')[0]);
}
