import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  classifyDisconnect,
  isOutboxExpired,
  MAX_SEND_ATTEMPTS,
  nextRetryAtMs,
  OUTBOX_TTL_MS,
  reconnectDelayMs,
  retryDelayMs,
  shouldFailAfterAttempt
} from '../src/backoff.js';

describe('retry da outbox', () => {
  it('backoff 1/5/15/60/240 minutos', () => {
    assert.equal(retryDelayMs(1), 1 * 60_000);
    assert.equal(retryDelayMs(2), 5 * 60_000);
    assert.equal(retryDelayMs(3), 15 * 60_000);
    assert.equal(retryDelayMs(4), 60 * 60_000);
    assert.equal(retryDelayMs(5), 240 * 60_000);
    assert.equal(retryDelayMs(99), 240 * 60_000);
  });

  it('máximo de 5 tentativas', () => {
    assert.equal(MAX_SEND_ATTEMPTS, 5);
    assert.equal(shouldFailAfterAttempt(4), false);
    assert.equal(shouldFailAfterAttempt(5), true);
    const now = 1_700_000_000_000;
    assert.equal(nextRetryAtMs(1, now), now + 60_000);
    assert.equal(nextRetryAtMs(5, now), null);
  });
});

describe('TTL de 24h da fila', () => {
  const now = Date.parse('2026-12-27T12:00:00.000Z');

  it('expira só depois de 24h', () => {
    assert.equal(isOutboxExpired(new Date(now - OUTBOX_TTL_MS + 1000).toISOString(), now), false);
    assert.equal(isOutboxExpired(new Date(now - OUTBOX_TTL_MS - 1000).toISOString(), now), true);
  });

  it('data inválida não expira', () => {
    assert.equal(isOutboxExpired('não é data', now), false);
    assert.equal(isOutboxExpired(null, now), false);
  });
});

describe('reconexão do socket', () => {
  it('backoff limitado 5s/15s/45s/120s/300s', () => {
    assert.equal(reconnectDelayMs(0), 5_000);
    assert.equal(reconnectDelayMs(1), 15_000);
    assert.equal(reconnectDelayMs(2), 45_000);
    assert.equal(reconnectDelayMs(3), 120_000);
    assert.equal(reconnectDelayMs(4), 300_000);
    assert.equal(reconnectDelayMs(50), 300_000);
  });

  it('classifica os códigos de desconexão', () => {
    assert.equal(classifyDisconnect(401), 'logged_out');
    assert.equal(classifyDisconnect(403), 'stop');
    assert.equal(classifyDisconnect(411), 'stop');
    assert.equal(classifyDisconnect(440), 'stop');
    assert.equal(classifyDisconnect(515), 'restart');
    assert.equal(classifyDisconnect(408), 'retry');
    assert.equal(classifyDisconnect(428), 'retry');
    assert.equal(classifyDisconnect(500), 'retry');
    assert.equal(classifyDisconnect(undefined), 'retry');
  });
});
