/**
 * Acesso ao Supabase da Valora via PostgREST com a service-role key
 * (somente neste worker; a chave nunca vai para o navegador nem para log).
 * Sem @supabase/supabase-js: são poucas consultas e o worker fica pequeno.
 *
 * Tabelas (migração do lado do site):
 * - public.whatsapp_connection (linha única id=1)
 * - public.whatsapp_outbox (fila de mensagens com dedupe/retry)
 */

export class SupabaseError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'SupabaseError';
    this.status = 502;
    this.upstreamStatus = status;
  }
}

const enc = encodeURIComponent;

export class SupabaseRest {
  constructor({ url, serviceKey, fetchImpl = fetch, timeoutMs = 15_000 }) {
    this.url = url.replace(/\/+$/, '');
    this.serviceKey = serviceKey;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  headers(extra = {}) {
    // Mesmo critério do site: chave legada (JWT) vai também como Bearer;
    // chave nova sb_* vai só no apikey.
    const headers = { apikey: this.serviceKey, ...extra };
    if (!this.serviceKey.startsWith('sb_')) headers.Authorization = `Bearer ${this.serviceKey}`;
    return headers;
  }

  async request(path, { method = 'GET', body, prefer, headers = {}, allow416 = false } = {}) {
    const finalHeaders = this.headers(headers);
    if (prefer) finalHeaders.Prefer = prefer;
    if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';

    let response;
    try {
      response = await this.fetchImpl(`${this.url}/rest/v1/${path}`, {
        method,
        headers: finalHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs)
      });
    } catch (error) {
      throw new SupabaseError(`Supabase inacessível (${error?.name || 'erro de rede'}).`, 0);
    }

    const text = await response.text().catch(() => '');
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = { message: text }; }
    }
    if (!response.ok && !(allow416 && response.status === 416)) {
      const detail = String(data?.message || data?.hint || data?.details || '').slice(0, 300);
      throw new SupabaseError(
        detail ? `Supabase respondeu ${response.status}: ${detail}` : `Supabase respondeu ${response.status}.`,
        response.status
      );
    }
    return { data, headers: response.headers, status: response.status };
  }

  /* ---------------- whatsapp_connection (id=1) ---------------- */

  async getConnection() {
    const { data } = await this.request('whatsapp_connection?id=eq.1&select=*&limit=1');
    return Array.isArray(data) ? (data[0] ?? null) : null;
  }

  /** Upsert parcial da linha única: só os campos do patch são tocados. */
  async upsertConnection(patch) {
    const { data } = await this.request('whatsapp_connection?on_conflict=id', {
      method: 'POST',
      body: { id: 1, ...patch, updated_at: new Date().toISOString() },
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    return Array.isArray(data) ? (data[0] ?? null) : null;
  }

  /* ---------------- whatsapp_outbox ---------------- */

  async countOutbox(statusFilter) {
    // Contagem exata sem baixar a fila: Content-Range traz o total.
    const { headers } = await this.request(
      `whatsapp_outbox?status=${enc(statusFilter)}&select=id`,
      { prefer: 'count=exact', headers: { Range: '0-0' }, allow416: true }
    );
    const range = headers.get('content-range') || '';
    const total = Number.parseInt(range.split('/')[1] || '', 10);
    return Number.isFinite(total) ? total : 0;
  }

  async counts() {
    const [pending, failed] = await Promise.all([
      this.countOutbox('in.(queued,sending)'),
      this.countOutbox('eq.failed')
    ]);
    return { pending, failed };
  }

  /** Mensagens vencidas na fila (>24h) falham com motivo visível. */
  async expireQueued(cutoffIso, reason) {
    const { data } = await this.request(
      `whatsapp_outbox?status=eq.queued&created_at=lt.${enc(cutoffIso)}`,
      {
        method: 'PATCH',
        body: {
          status: 'failed',
          last_error: reason,
          updated_at: new Date().toISOString()
        },
        prefer: 'return=representation'
      }
    );
    return Array.isArray(data) ? data : [];
  }

  /**
   * Claim preso em "sending" (worker morreu no meio do envio) volta para a
   * fila. A tentativa já contada no claim não é devolvida: se o processo
   * cair em loop, a mensagem falha em vez de duplicar para sempre.
   */
  async recoverStaleSending(cutoffIso, nowIso) {
    const { data } = await this.request(
      `whatsapp_outbox?status=eq.sending&updated_at=lt.${enc(cutoffIso)}`,
      {
        method: 'PATCH',
        body: {
          status: 'queued',
          next_attempt_at: nowIso,
          last_error: 'Envio interrompido (worker reiniciou); reagendado.',
          updated_at: nowIso
        },
        prefer: 'return=representation'
      }
    );
    return Array.isArray(data) ? data : [];
  }

  async listDueQueued(nowIso, limit = 10) {
    const params = new URLSearchParams({
      status: 'eq.queued',
      // Timestamp dentro de or() precisa de aspas no PostgREST.
      or: `(next_attempt_at.is.null,next_attempt_at.lte."${nowIso}")`,
      select: 'id,dedupe_key,checkout_id,kind,recipient,body,attempts,created_at',
      order: 'created_at.asc',
      limit: String(limit)
    });
    const { data } = await this.request(`whatsapp_outbox?${params.toString()}`);
    return Array.isArray(data) ? data : [];
  }

  /**
   * Claim atômico queued -> sending: o PATCH condicionado ao status atual
   * garante que só um processo envia; quem perde recebe null.
   */
  async claimOutbox(id, attempts) {
    const { data } = await this.request(
      `whatsapp_outbox?id=eq.${enc(id)}&status=eq.queued`,
      {
        method: 'PATCH',
        body: { status: 'sending', attempts, updated_at: new Date().toISOString() },
        prefer: 'return=representation'
      }
    );
    return Array.isArray(data) ? (data[0] ?? null) : null;
  }

  async updateOutbox(id, patch, fromStatus = 'sending') {
    const { data } = await this.request(
      `whatsapp_outbox?id=eq.${enc(id)}&status=eq.${enc(fromStatus)}`,
      {
        method: 'PATCH',
        body: { ...patch, updated_at: new Date().toISOString() },
        prefer: 'return=representation'
      }
    );
    return Array.isArray(data) ? (data[0] ?? null) : null;
  }
}
