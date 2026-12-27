/**
 * Destinatário da outbox já vem normalizado com DDI (ex.: 5585999572599).
 * Aqui só validamos: nada de letra, tamanho E.164 (10–15 dígitos) e DDI
 * nunca começa com 0. Sem DDI não tentamos adivinhar o país.
 */

export function normalizeRecipient(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const value = String(raw).trim();
  if (!/^\+?[\d\s().-]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return null;
  if (digits.startsWith('0')) return null;
  return digits;
}

export function recipientJid(digits) {
  return `${digits}@s.whatsapp.net`;
}

/** "5585999572599:12@s.whatsapp.net" -> "5585999572599" (ou null). */
export function phoneFromJid(jid) {
  if (typeof jid !== 'string') return null;
  const digits = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}
