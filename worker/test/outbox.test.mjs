import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseConfig } from '../src/config.js';
import { WhatsAppWorker } from '../src/worker.js';

const config = parseConfig({
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-de-teste',
  VALORA_WHATSAPP_WORKER_SECRET: 'segredo-de-teste',
  VALORA_WHATSAPP_ENCRYPTION_KEY: 'a'.repeat(64)
});
const silent = { log: () => undefined, warn: () => undefined };
const NOW = Date.parse('2026-12-27T12:00:00.000Z');

function fakeDb(messages) {
  const rows = new Map(messages.map((m) => [m.id, { status: 'queued', attempts: 0, ...m }]));
  return {
    rows,
    async getConnection() { return { id: 1, status: 'connected' }; },
    async upsertConnection() { return null; },
    async counts() {
      const all = [...rows.values()];
      return {
        pending: all.filter((r) => r.status === 'queued' || r.status === 'sending').length,
        failed: all.filter((r) => r.status === 'failed').length
      };
    },
    async recoverStaleSending() { return []; },
    async expireQueued(cutoffIso, reason) {
      const expired = [];
      for (const row of rows.values()) {
        if (row.status === 'queued' && row.created_at < cutoffIso) {
          row.status = 'failed';
          row.last_error = reason;
          expired.push(row);
        }
      }
      return expired;
    },
    async listDueQueued() {
      return [...rows.values()].filter((r) => r.status === 'queued');
    },
    async claimOutbox(id, attempts) {
      const row = rows.get(id);
      if (!row || row.status !== 'queued') return null;
      row.status = 'sending';
      row.attempts = attempts;
      return row;
    },
    async updateOutbox(id, patch) {
      const row = rows.get(id);
      Object.assign(row, patch);
      return row;
    }
  };
}

function makeWorker(db, { connected = true, sendMessage } = {}) {
  const worker = new WhatsAppWorker({
    config, db, logger: silent, now: () => NOW, sendGapMs: 0
  });
  worker.connected = connected;
  worker.socket = connected ? { sendMessage: sendMessage ?? (async () => ({})) } : null;
  return worker;
}

function message(overrides = {}) {
  return {
    id: 'msg-1',
    recipient: '5585999572599',
    body: 'Pedido confirmado!',
    created_at: new Date(NOW - 60_000).toISOString(),
    ...overrides
  };
}

describe('processOutbox', () => {
  it('conectado: claim -> sent com sent_at', async () => {
    const db = fakeDb([message()]);
    const sentTo = [];
    const worker = makeWorker(db, {
      sendMessage: async (jid, content) => { sentTo.push([jid, content.text]); }
    });
    const counters = await worker.processOutbox();
    assert.equal(counters.sent, 1);
    assert.equal(counters.pending, 0);
    assert.deepEqual(sentTo, [['5585999572599@s.whatsapp.net', 'Pedido confirmado!']]);
    assert.equal(db.rows.get('msg-1').status, 'sent');
    assert.equal(db.rows.get('msg-1').attempts, 1);
    assert.ok(db.rows.get('msg-1').sent_at);
  });

  it('desconectado: mantém queued sem queimar tentativa', async () => {
    const db = fakeDb([message()]);
    const worker = makeWorker(db, { connected: false });
    const counters = await worker.processOutbox();
    assert.equal(counters.sent, 0);
    assert.equal(counters.pending, 1);
    assert.equal(db.rows.get('msg-1').status, 'queued');
    assert.equal(db.rows.get('msg-1').attempts, 0);
  });

  it('desconectado há mais de 24h: falha com motivo visível', async () => {
    const db = fakeDb([message({ created_at: new Date(NOW - 25 * 3600_000).toISOString() })]);
    const worker = makeWorker(db, { connected: false });
    const counters = await worker.processOutbox();
    assert.equal(counters.expired, 1);
    assert.equal(db.rows.get('msg-1').status, 'failed');
    assert.match(db.rows.get('msg-1').last_error, /24h/);
  });

  it('falha de envio agenda retry com backoff', async () => {
    const db = fakeDb([message()]);
    const worker = makeWorker(db, {
      sendMessage: async () => { throw new Error('socket caiu'); }
    });
    const counters = await worker.processOutbox();
    assert.equal(counters.retried, 1);
    const row = db.rows.get('msg-1');
    assert.equal(row.status, 'queued');
    assert.equal(row.attempts, 1);
    assert.equal(row.next_attempt_at, new Date(NOW + 60_000).toISOString());
    assert.match(row.last_error, /socket caiu/);
  });

  it('quinta falha marca failed', async () => {
    const db = fakeDb([message({ attempts: 4 })]);
    const worker = makeWorker(db, {
      sendMessage: async () => { throw new Error('não foi'); }
    });
    const counters = await worker.processOutbox();
    assert.equal(counters.failed, 1);
    assert.equal(db.rows.get('msg-1').status, 'failed');
    assert.equal(db.rows.get('msg-1').attempts, 5);
  });

  it('destinatário inválido falha sem tentar enviar', async () => {
    const db = fakeDb([message({ recipient: 'abc' })]);
    let tried = false;
    const worker = makeWorker(db, { sendMessage: async () => { tried = true; } });
    const counters = await worker.processOutbox();
    assert.equal(counters.failed, 1);
    assert.equal(tried, false);
    assert.match(db.rows.get('msg-1').last_error, /Destinatário inválido/);
  });

  it('claim perdido para outro processo não duplica', async () => {
    const db = fakeDb([message()]);
    db.claimOutbox = async () => null;
    let tried = false;
    const worker = makeWorker(db, { sendMessage: async () => { tried = true; } });
    const counters = await worker.processOutbox();
    assert.equal(counters.skipped, 1);
    assert.equal(counters.sent, 0);
    assert.equal(tried, false);
  });
});
