/**
 * Regras puras de retry/TTL/reconexão (testáveis sem rede).
 * Mesmos números do WhatsApp automático provado no Mangora.
 */

export const MAX_SEND_ATTEMPTS = 5;
export const RETRY_DELAYS_MINUTES = [1, 5, 15, 60, 240];
export const OUTBOX_TTL_MS = 24 * 60 * 60_000;
export const QR_TTL_MS = 3 * 60_000;

export const MAX_RECONNECT_ATTEMPTS = 5;
export const RECONNECT_DELAYS_MS = [5_000, 15_000, 45_000, 120_000, 300_000];

/** Espera após a tentativa nº `attemptsMade` (1 = primeira falha -> 1min). */
export function retryDelayMs(attemptsMade) {
  const index = Math.min(Math.max(attemptsMade, 1) - 1, RETRY_DELAYS_MINUTES.length - 1);
  return RETRY_DELAYS_MINUTES[index] * 60_000;
}

export function shouldFailAfterAttempt(attemptsMade) {
  return attemptsMade >= MAX_SEND_ATTEMPTS;
}

/** Próxima tentativa (ms epoch) ou null quando esgotou as tentativas. */
export function nextRetryAtMs(attemptsMade, nowMs) {
  if (shouldFailAfterAttempt(attemptsMade)) return null;
  return nowMs + retryDelayMs(attemptsMade);
}

/** Mensagem na fila há mais de 24h não é mais enviada (resumo velho). */
export function isOutboxExpired(createdAt, nowMs) {
  const createdMs = typeof createdAt === 'number' ? createdAt : Date.parse(createdAt);
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs > OUTBOX_TTL_MS;
}

/** Backoff de reconexão do socket; attemptIndex 0 = primeira queda. */
export function reconnectDelayMs(attemptIndex) {
  const index = Math.min(Math.max(attemptIndex, 0), RECONNECT_DELAYS_MS.length - 1);
  return RECONNECT_DELAYS_MS[index];
}

/**
 * O que fazer quando o socket fecha, pelo código do Baileys/WhatsApp:
 * - 401 loggedOut: aparelho removido -> limpa a sessão, pede repareamento.
 * - 403/411/440: recusa, mismatch multi-device ou conexão substituída ->
 *   para sem insistir (reconectar sozinho piora o risco de bloqueio).
 * - 515 restartRequired: fluxo normal pós-pareamento -> reconecta já.
 * - resto (408, 428, 500, 503...): reconecta com backoff limitado.
 */
export function classifyDisconnect(statusCode) {
  if (statusCode === 401) return 'logged_out';
  if (statusCode === 403 || statusCode === 411 || statusCode === 440) return 'stop';
  if (statusCode === 515) return 'restart';
  return 'retry';
}
