import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Cifra do auth state da sessão de WhatsApp (AES-256-GCM), mesmo formato do
 * Mangora: v1.<iv base64>.<authTag base64>.<ciphertext base64>.
 * A chave vem de VALORA_WHATSAPP_ENCRYPTION_KEY: 64 hex ou base64 de 32 bytes.
 * Nunca logar chave, texto puro nem o valor cifrado.
 */

const FORMAT_VERSION = 'v1';
const KEY_BYTES = 32;

export function parseEncryptionKey(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return null;
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, 'hex');
  // Base64 (padrão ou url-safe) de exatamente 32 bytes.
  if (/^[A-Za-z0-9+/=_-]+$/.test(value)) {
    try {
      const decoded = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
      // Buffer.from é tolerante demais: exige que re-codificar reproduza a
      // entrada (ignorando padding/alfabeto) e que o tamanho seja 32 bytes.
      const canonical = decoded.toString('base64').replace(/=+$/, '');
      const given = value.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
      if (decoded.length === KEY_BYTES && canonical === given) return decoded;
    } catch {
      return null;
    }
  }
  return null;
}

export function encryptSessionState(plaintext, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [
    FORMAT_VERSION,
    iv.toString('base64'),
    authTag.toString('base64'),
    ciphertext.toString('base64')
  ].join('.');
}

export function decryptSessionState(encrypted, key) {
  const parts = String(encrypted || '').split('.');
  if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) {
    throw new Error('Formato de sessão de WhatsApp não reconhecido.');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final()
  ]).toString('utf8');
}
