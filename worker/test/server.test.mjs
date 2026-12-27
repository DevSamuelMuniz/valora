import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { parseConfig } from '../src/config.js';
import { createWorkerServer } from '../src/server.js';
import { WhatsAppWorker } from '../src/worker.js';

const SECRET = 'segredo-de-teste';
const config = parseConfig({
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-de-teste',
  VALORA_WHATSAPP_WORKER_SECRET: SECRET,
  VALORA_WHATSAPP_ENCRYPTION_KEY: 'a'.repeat(64)
});

const silent = { log: () => undefined, warn: () => undefined };

function fakeDb() {
  return {
    connection: { id: 1, status: 'disconnected', phone_number: null, risk_accepted_at: null },
    async getConnection() { return this.connection; },
    async upsertConnection(patch) { Object.assign(this.connection, patch); return this.connection; },
    async counts() { return { pending: 2, failed: 1 }; }
  };
}

describe('HTTP do worker', () => {
  let server;
  let base;

  before(async () => {
    const worker = new WhatsAppWorker({ config, db: fakeDb(), logger: silent });
    server = createWorkerServer({ worker, config, logger: silent });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => server.close());

  it('GET /health responde ok sem segredo', async () => {
    const response = await fetch(`${base}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
  });

  it('rotas protegidas retornam 401 sem segredo ou com segredo errado', async () => {
    assert.equal((await fetch(`${base}/status`)).status, 401);
    const wrong = await fetch(`${base}/status`, {
      headers: { 'x-valora-worker-secret': 'errado' }
    });
    assert.equal(wrong.status, 401);
    const wake = await fetch(`${base}/wake`, { method: 'POST' });
    assert.equal(wake.status, 401);
  });

  it('GET /status com segredo devolve o contrato', async () => {
    const response = await fetch(`${base}/status`, {
      headers: { 'x-valora-worker-secret': SECRET }
    });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.status, 'disconnected');
    assert.equal(payload.phoneNumber, null);
    assert.equal(payload.qrDataUrl, null);
    assert.equal(payload.lastError, null);
    assert.equal(payload.pending, 2);
    assert.equal(payload.failed, 1);
  });

  it('POST /connect sem aceite de risco retorna 400', async () => {
    const response = await fetch(`${base}/connect`, {
      method: 'POST',
      headers: { 'x-valora-worker-secret': SECRET, 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'risk_acceptance_required');
  });

  it('rota desconhecida 404 e método errado 405', async () => {
    const notFound = await fetch(`${base}/nada`, {
      headers: { 'x-valora-worker-secret': SECRET }
    });
    assert.equal(notFound.status, 404);
    const wrongMethod = await fetch(`${base}/wake`, {
      headers: { 'x-valora-worker-secret': SECRET }
    });
    assert.equal(wrongMethod.status, 405);
  });
});
