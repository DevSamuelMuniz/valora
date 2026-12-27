import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';

import { decryptSessionState, encryptSessionState, parseEncryptionKey } from '../src/crypto.js';

describe('parseEncryptionKey', () => {
  it('aceita 64 hex', () => {
    const key = parseEncryptionKey('a'.repeat(64));
    assert.equal(key.length, 32);
    assert.equal(key.toString('hex'), 'aa'.repeat(32));
  });

  it('aceita base64 de 32 bytes', () => {
    const raw = randomBytes(32);
    const key = parseEncryptionKey(raw.toString('base64'));
    assert.deepEqual(key, raw);
  });

  it('rejeita vazio, curto e lixo', () => {
    assert.equal(parseEncryptionKey(''), null);
    assert.equal(parseEncryptionKey(undefined), null);
    assert.equal(parseEncryptionKey('abc'), null);
    assert.equal(parseEncryptionKey('z'.repeat(64)), null);
    assert.equal(parseEncryptionKey(randomBytes(16).toString('base64')), null);
    assert.equal(parseEncryptionKey(randomBytes(48).toString('base64')), null);
  });
});

describe('encrypt/decryptSessionState (AES-256-GCM)', () => {
  const key = parseEncryptionKey('0123456789abcdef'.repeat(4));

  it('roundtrip preserva o texto (inclusive unicode)', () => {
    const plaintext = JSON.stringify({ creds: { me: { id: '5585@s.whatsapp.net' } }, nota: 'sessão ✓' });
    const encrypted = encryptSessionState(plaintext, key);
    assert.match(encrypted, /^v1\.[^.]+\.[^.]+\.[^.]+$/);
    assert.equal(decryptSessionState(encrypted, key), plaintext);
  });

  it('IV aleatório: mesmo texto gera cifras diferentes', () => {
    assert.notEqual(encryptSessionState('x', key), encryptSessionState('x', key));
  });

  it('chave errada ou adulteração falham', () => {
    const encrypted = encryptSessionState('segredo', key);
    const otherKey = parseEncryptionKey('f'.repeat(64));
    assert.throws(() => decryptSessionState(encrypted, otherKey));
    const parts = encrypted.split('.');
    parts[3] = Buffer.from('adulterado').toString('base64');
    assert.throws(() => decryptSessionState(parts.join('.'), key));
  });

  it('formato desconhecido falha', () => {
    assert.throws(() => decryptSessionState('v2.a.b.c', key));
    assert.throws(() => decryptSessionState('', key));
    assert.throws(() => decryptSessionState(null, key));
  });
});
