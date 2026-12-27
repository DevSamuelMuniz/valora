import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

/**
 * HTTP do worker. Todas as rotas, exceto GET /health, exigem o header
 * x-valora-worker-secret igual a VALORA_WHATSAPP_WORKER_SECRET (401 sem).
 * Sem o segredo configurado, o worker falha fechado (503) — nunca aberto.
 *
 * Rotas:
 * - GET  /health     -> { ok: true } (sem segredo; health check do Render)
 * - GET  /status     -> { status, phoneNumber, qrDataUrl, lastError, pending, failed, ... }
 * - POST /connect    -> { acceptRisk: true } inicia o Baileys e devolve o status (com QR se houver)
 * - POST /disconnect -> limpa a sessão e devolve o status
 * - POST /wake       -> processa a outbox e devolve os contadores
 */

const MAX_BODY_BYTES = 16 * 1024;

function secretMatches(provided, expected) {
  if (!provided || !expected) return false;
  // Compara hashes: tempo constante e sem vazar o tamanho do segredo.
  const a = createHash('sha256').update(String(provided)).digest();
  const b = createHash('sha256').update(String(expected)).digest();
  return timingSafeEqual(a, b);
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  response.end(body);
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error('Corpo da requisição grande demais.');
      error.status = 413;
      error.code = 'body_too_large';
      throw error;
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    const error = new Error('JSON inválido no corpo da requisição.');
    error.status = 400;
    error.code = 'invalid_json';
    throw error;
  }
}

export function createWorkerServer({ worker, config, logger = console }) {
  const routes = {
    'GET /status': async () => worker.statusPayload(),
    'POST /connect': async (body) => worker.connect({ acceptRisk: body.acceptRisk }),
    'POST /disconnect': async () => worker.disconnect(),
    'POST /wake': async () => worker.wake()
  };
  const knownPaths = new Set(['/health', '/status', '/connect', '/disconnect', '/wake']);

  return createServer(async (request, response) => {
    const startedAt = Date.now();
    let pathname = '/';
    try {
      pathname = new URL(request.url || '/', 'http://worker.local').pathname;

      if (pathname === '/health' && (request.method === 'GET' || request.method === 'HEAD')) {
        if (request.method === 'HEAD') {
          response.writeHead(200, { 'Cache-Control': 'no-store' });
          response.end();
        } else {
          sendJson(response, 200, { ok: true });
        }
        return;
      }

      if (!knownPaths.has(pathname)) {
        sendJson(response, 404, { error: 'not_found', message: 'Rota não encontrada.' });
        return;
      }
      const handler = routes[`${request.method} ${pathname}`];
      if (!handler) {
        sendJson(response, 405, { error: 'method_not_allowed', message: 'Método não permitido nesta rota.' });
        return;
      }

      if (!config.workerSecret) {
        sendJson(response, 503, {
          error: 'worker_not_configured',
          message: 'VALORA_WHATSAPP_WORKER_SECRET não configurado no worker.'
        });
        return;
      }
      if (!secretMatches(request.headers['x-valora-worker-secret'], config.workerSecret)) {
        sendJson(response, 401, { error: 'unauthorized', message: 'Segredo do worker ausente ou inválido.' });
        return;
      }

      const body = request.method === 'POST' ? await readJsonBody(request) : {};
      const payload = await handler(body);
      sendJson(response, 200, payload);
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 500;
      if (status >= 500 && error?.code !== 'worker_not_configured') {
        logger.warn(`[valora-whatsapp] ${request.method} ${pathname} falhou: ${error?.message || 'erro desconhecido'}`);
      }
      sendJson(response, status, {
        error: error?.code || 'internal_error',
        message: status >= 500 && !error?.code
          ? 'Erro interno do worker.'
          : (error?.message || 'Erro interno do worker.')
      });
    } finally {
      logger.log(
        `[valora-whatsapp] ${request.method} ${pathname} ${response.statusCode} ${Date.now() - startedAt}ms`
      );
    }
  });
}
