import { parseEncryptionKey } from './crypto.js';

/**
 * Configuração só por variáveis de ambiente — nenhum segredo em código.
 * Envs esperadas (Render): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 * VALORA_WHATSAPP_WORKER_SECRET, VALORA_WHATSAPP_ENCRYPTION_KEY e PORT
 * (PORT quem define é o Render).
 */

export function parseConfig(env = process.env) {
  const supabaseUrl = (env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supabaseServiceKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const workerSecret = (env.VALORA_WHATSAPP_WORKER_SECRET || '').trim();
  const encryptionKey = parseEncryptionKey(env.VALORA_WHATSAPP_ENCRYPTION_KEY);

  const portRaw = Number.parseInt(env.PORT || '', 10);
  const port = Number.isInteger(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : 10000;

  const missing = [];
  if (!supabaseUrl) missing.push('SUPABASE_URL');
  if (!supabaseServiceKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!workerSecret) missing.push('VALORA_WHATSAPP_WORKER_SECRET');
  if (!encryptionKey) missing.push('VALORA_WHATSAPP_ENCRYPTION_KEY (64 hex ou base64 de 32 bytes)');

  return {
    port,
    supabaseUrl,
    supabaseServiceKey,
    workerSecret,
    encryptionKey,
    missing,
    configured: missing.length === 0
  };
}
