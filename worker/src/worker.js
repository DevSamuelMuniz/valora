import {
  classifyDisconnect,
  isOutboxExpired,
  MAX_RECONNECT_ATTEMPTS,
  MAX_SEND_ATTEMPTS,
  nextRetryAtMs,
  OUTBOX_TTL_MS,
  QR_TTL_MS,
  reconnectDelayMs
} from './backoff.js';
import { decryptSessionState, encryptSessionState } from './crypto.js';
import { normalizeRecipient, phoneFromJid, recipientJid } from './phone.js';

/**
 * Worker do WhatsApp automático da Valora (loja única).
 *
 * Por que um processo separado: o site roda na Vercel (serverless, sem
 * processo persistente) e o Baileys precisa de um socket vivo. Este worker
 * pequeno roda no Render, acorda por HTTP chamado pela Vercel e mantém:
 * - a sessão pareada cifrada no Supabase (nunca em disco);
 * - a fila (outbox) no Supabase, com claim atômico, retry e TTL de 24h.
 *
 * É conexão NÃO oficial (aparelho conectado do WhatsApp Web): só conecta
 * com aceite explícito de risco, sem blast/marketing — só as mensagens
 * transacionais que o site enfileirar. Uma única instância: duas brigariam
 * pela mesma sessão (440 connectionReplaced).
 */

const PROCESS_INTERVAL_MS = 30_000;
const BATCH_LIMIT = 10;
const SEND_TIMEOUT_MS = 45_000;
const SEND_GAP_MS = 500;
const STALE_SENDING_MS = 10 * 60_000;
const ENSURE_THROTTLE_MS = 2 * 60_000;
const WAKE_RESTART_THROTTLE_MS = 5 * 60_000;
const MAX_RESTART_REQUIRED = 3;

const silentLogger = {
  level: 'silent',
  trace: () => undefined,
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  fatal: () => undefined,
  child: () => silentLogger
};

export class WorkerError extends Error {
  constructor(message, status = 400, code = 'worker_error') {
    super(message);
    this.name = 'WorkerError';
    this.status = status;
    this.code = code;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function isPaired(auth) {
  return Boolean(auth?.creds?.registered || auth?.creds?.me?.id);
}

export class WhatsAppWorker {
  constructor({
    config,
    db,
    logger = console,
    loadBaileys = () => import('@whiskeysockets/baileys'),
    qrToDataUrl = async (qr) => {
      const qrcode = (await import('qrcode')).default;
      return qrcode.toDataURL(qr, { margin: 1, width: 320 });
    },
    now = () => Date.now(),
    sendGapMs = SEND_GAP_MS
  }) {
    this.config = config;
    this.db = db;
    this.logger = logger;
    this.loadBaileysImpl = loadBaileys;
    this.qrToDataUrlImpl = qrToDataUrl;
    this.now = now;
    this.sendGapMs = sendGapMs;

    this.baileys = null;
    this.socket = null;
    this.auth = null;
    this.status = 'disconnected'; // disconnected|connecting|awaiting_qr|connected|error
    this.connected = false;
    this.connecting = false;
    this.phoneNumber = null;
    this.qrRaw = null;
    this.qrDataUrl = null;
    this.qrExpiresAt = null;
    this.lastError = null;

    this.stopping = false; // disconnect manual / shutdown: não reconectar
    this.blocked = false; // 403/411/440: só reconecta manualmente
    this.gaveUp = false; // backoff esgotado: wake pode tentar, com throttle
    this.reconnectAttempts = 0;
    this.restartRequiredCount = 0;
    this.reconnectTimer = null;
    this.qrTimer = null;
    this.intervalTimer = null;
    this.generation = 0; // invalida persistências de sessão antiga
    this.saveChain = Promise.resolve();
    this.startingPromise = null;
    this.processingPromise = null;
    this.lastEnsureAttemptAt = 0;
    this.lastWakeRestartAt = 0;
  }

  assertConfigured() {
    if (!this.config.configured || !this.db) {
      throw new WorkerError(
        `Worker não configurado. Faltando: ${this.config.missing.join(', ') || 'configuração do Supabase'}.`,
        503,
        'worker_not_configured'
      );
    }
  }

  /* ---------------- ciclo de vida ---------------- */

  async boot() {
    this.intervalTimer = setInterval(() => {
      void this.tick().catch((error) => this.logWarn('tick', error));
    }, PROCESS_INTERVAL_MS);
    this.intervalTimer.unref?.();

    if (!this.config.configured || !this.db) {
      this.logger.warn(
        `[valora-whatsapp] boot sem configuração completa (faltando: ${this.config.missing.join(', ')}); /health responde, o resto retorna 503.`
      );
      return;
    }
    // Render acordou (deploy ou wake): se já havia sessão pareada, restaura
    // e drena a fila sem esperar o próximo /wake.
    await this.ensureSession({ force: true }).catch((error) => this.logWarn('boot', error));
    await this.processOutbox().catch((error) => this.logWarn('boot outbox', error));
  }

  async tick() {
    if (!this.config.configured || !this.db) return;
    await this.ensureSession().catch((error) => this.logWarn('ensureSession', error));
    await this.processOutbox();
  }

  async shutdown() {
    this.stopping = true;
    this.clearTimers();
    await this.saveChain.catch(() => undefined);
    const socket = this.socket;
    this.socket = null;
    this.connected = false;
    this.connecting = false;
    try { socket?.end?.(undefined); } catch { /* já encerrado */ }
  }

  clearTimers() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.qrTimer) clearTimeout(this.qrTimer);
    if (this.intervalTimer) clearInterval(this.intervalTimer);
    this.reconnectTimer = null;
    this.qrTimer = null;
    this.intervalTimer = null;
  }

  logWarn(context, error) {
    const message = error instanceof Error ? error.message : 'erro desconhecido';
    this.logger.warn(`[valora-whatsapp] ${context}: ${message}`);
  }

  /* ---------------- sessão / socket ---------------- */

  async loadBaileys() {
    if (!this.baileys) this.baileys = await this.loadBaileysImpl();
    return this.baileys;
  }

  /**
   * Restaura a sessão pareada do banco quando não há socket vivo.
   * Nunca gera QR sozinho: sem pareamento, só o POST /connect conecta.
   */
  async ensureSession({ force = false, fromWake = false } = {}) {
    this.assertConfigured();
    if (this.socket || this.connected || this.connecting || this.startingPromise) return;
    if (this.stopping || this.blocked) return;
    const nowMs = this.now();
    let restartingAfterGiveUp = false;
    if (this.gaveUp) {
      // Backoff esgotado: um /wake pode tentar de novo, no máximo a cada 5min.
      if (!fromWake || nowMs - this.lastWakeRestartAt < WAKE_RESTART_THROTTLE_MS) return;
      this.lastWakeRestartAt = nowMs;
      this.gaveUp = false;
      this.reconnectAttempts = 0;
      restartingAfterGiveUp = true;
    } else if (!force && nowMs - this.lastEnsureAttemptAt < ENSURE_THROTTLE_MS) {
      return;
    }
    this.lastEnsureAttemptAt = nowMs;

    const row = await this.db.getConnection();
    if (row?.status === 'error' && !restartingAfterGiveUp) {
      // Erro terminal (403/411/440), backoff esgotado ou sessão ilegível de
      // um processo anterior: restart do Render não vira reconexão
      // automática. Só o POST /connect manual tenta de novo.
      this.blocked = true;
      this.status = 'error';
      this.lastError = row.last_error ?? this.lastError;
      this.phoneNumber = row.phone_number ?? this.phoneNumber;
      return;
    }
    if (!row?.auth_state_encrypted || !row?.risk_accepted_at) {
      await this.reconcileStaleStatus(row);
      return;
    }
    const auth = await this.decryptAuth(row.auth_state_encrypted);
    if (!auth) return; // erro já registrado em status/last_error
    if (!isPaired(auth)) {
      await this.reconcileStaleStatus(row);
      return;
    }
    await this.startSocket(auth);
  }

  /** Linha dizia "connected" mas o processo reiniciou sem sessão: corrige. */
  async reconcileStaleStatus(row) {
    if (!row) return;
    this.phoneNumber = row.phone_number ?? this.phoneNumber;
    if (row.status === 'error') {
      this.status = 'error';
      this.lastError = row.last_error ?? this.lastError;
      return;
    }
    if (row.status && row.status !== 'disconnected') {
      this.status = 'disconnected';
      await this.db
        .upsertConnection({ status: 'disconnected' })
        .catch((error) => this.logWarn('reconcile', error));
    }
  }

  async decryptAuth(encrypted) {
    const baileys = await this.loadBaileys();
    try {
      return JSON.parse(
        decryptSessionState(encrypted, this.config.encryptionKey),
        baileys.BufferJSON.reviver
      );
    } catch {
      // Chave trocada/errada: não apaga a sessão em silêncio; pede ação.
      const message =
        'Sessão salva não pôde ser lida (chave de criptografia trocada?). Desconecte e pareie novamente.';
      this.blocked = true; // não fica tentando decifrar a cada tick
      this.status = 'error';
      this.lastError = message;
      await this.db
        .upsertConnection({ status: 'error', last_error: message })
        .catch((error) => this.logWarn('decryptAuth', error));
      return null;
    }
  }

  async startSocket(authFromDb = null) {
    if (this.socket || this.startingPromise) return this.startingPromise ?? true;
    const generation = this.generation;
    this.startingPromise = (async () => {
      const baileys = await this.loadBaileys();
      let auth = authFromDb;
      if (!auth) {
        const row = await this.db.getConnection();
        if (row?.auth_state_encrypted) {
          auth = await this.decryptAuth(row.auth_state_encrypted);
          if (!auth) return false;
        } else {
          auth = { creds: baileys.initAuthCreds(), keys: {} };
        }
      }
      if (generation !== this.generation || this.stopping) return false;

      this.auth = auth;
      this.connecting = true;
      this.status = 'connecting';
      this.lastError = null;

      const persist = () => this.persistAuth(generation);
      const keyStore = {
        get: async (type, ids) => {
          const found = {};
          for (const id of ids) {
            let value = this.auth.keys[`${type}:${id}`];
            if (value && type === 'app-state-sync-key') {
              value = baileys.proto.Message.AppStateSyncKeyData.fromObject(value);
            }
            if (value) found[id] = value;
          }
          return found;
        },
        set: async (data) => {
          for (const [type, entries] of Object.entries(data)) {
            for (const [id, value] of Object.entries(entries ?? {})) {
              if (value == null) delete this.auth.keys[`${type}:${id}`];
              else this.auth.keys[`${type}:${id}`] = value;
            }
          }
          await persist();
        },
        listIds: async function* (type) {
          for (const keyName of Object.keys(auth.keys)) {
            if (keyName.startsWith(`${type}:`)) yield keyName.slice(type.length + 1);
          }
        }
      };

      const socket = baileys.default({
        auth: {
          creds: this.auth.creds,
          keys: baileys.makeCacheableSignalKeyStore(keyStore, silentLogger)
        },
        logger: silentLogger,
        printQRInTerminal: false,
        syncFullHistory: false,
        markOnlineOnConnect: false,
        autoConnect: false,
        browser: ['Valora Beauty', 'Chrome', '1.0.0']
      });
      this.socket = socket;

      socket.ev.on('creds.update', () => { void persist(); });
      socket.ev.on('connection.update', (update) => {
        void this.onConnectionUpdate(socket, update).catch((error) =>
          this.logWarn('connection.update', error)
        );
      });

      await this.db
        .upsertConnection({ status: 'connecting', last_error: null })
        .catch((error) => this.logWarn('startSocket status', error));
      try {
        await socket.connect?.();
      } catch {
        // Versões sem autoConnect já conectam na criação; o evento decide.
      }
      return true;
    })();
    try {
      return await this.startingPromise;
    } finally {
      this.startingPromise = null;
    }
  }

  /** Persiste o auth state cifrado, serializado e à prova de sessão antiga. */
  persistAuth(generation = this.generation) {
    this.saveChain = this.saveChain
      .then(async () => {
        if (generation !== this.generation || !this.auth) return;
        const baileys = await this.loadBaileys();
        const encrypted = encryptSessionState(
          JSON.stringify(this.auth, baileys.BufferJSON.replacer),
          this.config.encryptionKey
        );
        if (generation !== this.generation) return;
        await this.db.upsertConnection({ auth_state_encrypted: encrypted });
      })
      .catch((error) => {
        // Socket segue vivo; a próxima atualização tenta salvar de novo.
        this.logWarn('persistAuth', error);
        if (this.connected || this.connecting) {
          this.lastError = 'Falha ao salvar a sessão no banco; se o worker reiniciar, pode precisar parear de novo.';
        }
      });
    return this.saveChain;
  }

  async onConnectionUpdate(socket, update) {
    if (socket !== this.socket) return; // evento de socket já substituído

    if (update.qr) {
      this.connecting = true;
      this.status = 'awaiting_qr';
      this.qrRaw = update.qr;
      if (!this.qrExpiresAt) {
        // Prazo total de pareamento ~3min a partir do primeiro QR; QRs
        // rotacionados não estendem o prazo (nada de girar QR para sempre).
        this.qrExpiresAt = this.now() + QR_TTL_MS;
        if (this.qrTimer) clearTimeout(this.qrTimer);
        this.qrTimer = setTimeout(() => { void this.expireQr(socket); }, QR_TTL_MS);
        this.qrTimer.unref?.();
      }
      try {
        const dataUrl = await this.qrToDataUrlImpl(update.qr);
        if (socket === this.socket && this.qrRaw === update.qr) this.qrDataUrl = dataUrl;
      } catch (error) {
        this.logWarn('qrToDataUrl', error);
      }
      await this.db
        .upsertConnection({ status: 'awaiting_qr', last_error: null })
        .catch((error) => this.logWarn('qr status', error));
      return;
    }

    if (update.connection === 'open') {
      this.connected = true;
      this.connecting = false;
      this.status = 'connected';
      this.clearQr();
      this.reconnectAttempts = 0;
      this.restartRequiredCount = 0;
      this.blocked = false;
      this.gaveUp = false;
      this.lastError = null;
      this.phoneNumber =
        phoneFromJid(socket.user?.id) ?? phoneFromJid(this.auth?.creds?.me?.id) ?? this.phoneNumber;
      await this.persistAuth();
      await this.db
        .upsertConnection({
          status: 'connected',
          phone_number: this.phoneNumber,
          last_connected_at: new Date(this.now()).toISOString(),
          last_error: null
        })
        .catch((error) => this.logWarn('open status', error));
      void this.processOutbox().catch((error) => this.logWarn('open outbox', error));
      return;
    }

    if (update.connection === 'connecting') {
      this.connecting = true;
      if (this.status !== 'awaiting_qr') this.status = 'connecting';
      return;
    }

    if (update.connection !== 'close') return;

    const statusCode =
      update.lastDisconnect?.error?.output?.statusCode ??
      update.lastDisconnect?.error?.statusCode;
    this.connected = false;
    this.connecting = false;
    this.socket = null;
    this.clearQr();

    if (this.stopping) {
      this.status = 'disconnected';
      return;
    }

    const kind = classifyDisconnect(statusCode);

    if (kind === 'logged_out') {
      // Aparelho removido no WhatsApp: apaga a sessão e pede repareamento.
      this.generation += 1;
      this.auth = null;
      this.phoneNumber = null;
      this.status = 'disconnected';
      this.lastError = 'Aparelho desconectado no WhatsApp. Pareie novamente para reativar.';
      await this.db
        .upsertConnection({
          status: 'disconnected',
          phone_number: null,
          auth_state_encrypted: null,
          last_error: this.lastError
        })
        .catch((error) => this.logWarn('logged_out', error));
      return;
    }

    if (kind === 'stop') {
      this.blocked = true;
      this.status = 'error';
      this.lastError =
        'O WhatsApp recusou ou substituiu esta conexão. Confira o número e reconecte manualmente.';
      await this.db
        .upsertConnection({ status: 'error', last_error: this.lastError })
        .catch((error) => this.logWarn('stop', error));
      return;
    }

    if (kind === 'restart') {
      // 515: normal logo após parear; reconecta já, com teto anti-loop.
      this.restartRequiredCount += 1;
      if (this.restartRequiredCount <= MAX_RESTART_REQUIRED) {
        this.status = 'connecting';
        this.scheduleReconnect(0);
        return;
      }
    }

    if (!isPaired(this.auth)) {
      // Caiu durante o pareamento (QR vencido/timeout): não gira QR sozinho.
      this.status = 'disconnected';
      this.lastError = 'O QR code expirou ou o pareamento caiu. Toque em conectar para gerar um novo QR.';
      await this.db
        .upsertConnection({ status: 'disconnected', last_error: this.lastError })
        .catch((error) => this.logWarn('pairing close', error));
      return;
    }

    this.reconnectAttempts += 1;
    if (this.reconnectAttempts > MAX_RECONNECT_ATTEMPTS) {
      this.gaveUp = true;
      this.status = 'error';
      this.lastError = 'A conexão caiu várias vezes seguidas e foi pausada para não insistir. Reconecte manualmente.';
      await this.db
        .upsertConnection({ status: 'error', last_error: this.lastError })
        .catch((error) => this.logWarn('gaveUp', error));
      return;
    }
    this.status = 'connecting';
    this.lastError = 'Conexão caiu; tentando reconectar automaticamente.';
    await this.db
      .upsertConnection({ status: 'connecting', last_error: this.lastError })
      .catch((error) => this.logWarn('reconnect status', error));
    this.scheduleReconnect(reconnectDelayMs(this.reconnectAttempts - 1));
  }

  scheduleReconnect(delayMs) {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.stopping || this.blocked) return;
      void this.startSocket(this.auth).catch((error) => this.logWarn('reconnect', error));
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  clearQr() {
    this.qrRaw = null;
    this.qrDataUrl = null;
    this.qrExpiresAt = null;
    if (this.qrTimer) clearTimeout(this.qrTimer);
    this.qrTimer = null;
  }

  async expireQr(socket) {
    if (socket !== this.socket || this.connected || this.stopping) return;
    this.socket = null;
    this.connecting = false;
    this.status = 'disconnected';
    this.clearQr();
    this.lastError = 'O QR code expirou. Toque em conectar para gerar um novo QR.';
    try { socket.end?.(undefined); } catch { /* já encerrado */ }
    await this.db
      .upsertConnection({ status: 'disconnected', last_error: this.lastError })
      .catch((error) => this.logWarn('expireQr', error));
  }

  /* ---------------- API do worker ---------------- */

  async connect({ acceptRisk } = {}) {
    this.assertConfigured();
    if (acceptRisk !== true) {
      throw new WorkerError(
        'É preciso aceitar o risco da conexão não oficial (acceptRisk: true) para conectar.',
        400,
        'risk_acceptance_required'
      );
    }
    this.stopping = false;
    this.blocked = false;
    this.gaveUp = false;
    this.reconnectAttempts = 0;
    this.restartRequiredCount = 0;

    const row = await this.db.getConnection();
    if (!row?.risk_accepted_at) {
      await this.db.upsertConnection({
        risk_accepted_at: new Date(this.now()).toISOString()
      });
    }
    if (this.connected && this.socket) return this.statusPayload();
    if (this.reconnectTimer) {
      // Reconexão manual não espera o backoff: tenta agora.
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      await this.startSocket(this.auth);
    } else if (!this.socket && !this.startingPromise) {
      await this.startSocket();
    }
    await this.waitForQrOrOpen(8_000);
    return this.statusPayload();
  }

  async waitForQrOrOpen(timeoutMs) {
    const deadline = this.now() + timeoutMs;
    while (this.now() < deadline) {
      if (this.connected || this.qrDataUrl || this.status === 'error') return;
      if (!this.socket && !this.startingPromise && !this.reconnectTimer) return;
      await sleep(200);
    }
  }

  async disconnect() {
    this.assertConfigured();
    this.generation += 1;
    this.stopping = true;
    this.blocked = false;
    this.gaveUp = false;
    this.reconnectAttempts = 0;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.clearQr();
    this.connected = false;
    this.connecting = false;
    this.status = 'disconnected';
    this.phoneNumber = null;
    this.lastError = null;

    const socket = this.socket;
    this.socket = null;
    if (socket) {
      // Logout despareia o aparelho; se travar/falhar, encerra o socket e
      // a sessão local/banco é apagada de qualquer forma.
      try {
        await withTimeout(Promise.resolve(socket.logout?.()), 5_000, 'logout timeout');
      } catch { /* segue para limpar a sessão */ }
      try { socket.end?.(undefined); } catch { /* já encerrado */ }
    }
    await this.saveChain.catch(() => undefined);
    this.auth = null;
    await this.db.upsertConnection({
      status: 'disconnected',
      phone_number: null,
      auth_state_encrypted: null,
      last_error: null
    });
    return this.statusPayload();
  }

  async statusPayload() {
    this.assertConfigured();
    const [row, counts] = await Promise.all([this.db.getConnection(), this.db.counts()]);
    const qrActive = Boolean(this.qrDataUrl && this.qrExpiresAt && this.qrExpiresAt > this.now());
    let status = this.status;
    if (this.connected && this.socket) status = 'connected';
    else if (qrActive) status = 'awaiting_qr';
    else if (this.connecting || this.socket || this.reconnectTimer || this.startingPromise) {
      status = this.status === 'awaiting_qr' ? 'awaiting_qr' : 'connecting';
    } else if (status === 'connected' || status === 'connecting' || status === 'awaiting_qr') {
      status = row?.status === 'error' ? 'error' : 'disconnected';
    }
    return {
      status,
      connected: status === 'connected',
      phoneNumber: this.phoneNumber ?? row?.phone_number ?? null,
      qrDataUrl: qrActive ? this.qrDataUrl : null,
      qrExpiresAt: qrActive ? new Date(this.qrExpiresAt).toISOString() : null,
      lastError: this.lastError ?? row?.last_error ?? null,
      pending: counts.pending,
      failed: counts.failed,
      riskAcceptedAt: row?.risk_accepted_at ?? null,
      lastConnectedAt: row?.last_connected_at ?? null,
      storePhone: row?.store_phone ?? null,
      ownerMessagesEnabled: row?.owner_messages_enabled ?? null,
      customerMessagesEnabled: row?.customer_messages_enabled ?? null
    };
  }

  async wake() {
    this.assertConfigured();
    await this.ensureSession({ fromWake: true }).catch((error) =>
      this.logWarn('wake ensureSession', error)
    );
    const counters = await this.processOutbox();
    return { ok: true, connected: this.connected, status: this.status, ...counters };
  }

  /* ---------------- outbox ---------------- */

  async processOutbox() {
    this.assertConfigured();
    if (this.processingPromise) {
      const counts = await this.db.counts().catch(() => ({ pending: null, failed: null }));
      return {
        sent: 0, retried: 0, failed: 0, expired: 0, recovered: 0, skipped: 1,
        pending: counts.pending
      };
    }
    this.processingPromise = this.runOutbox();
    try {
      return await this.processingPromise;
    } finally {
      this.processingPromise = null;
    }
  }

  async runOutbox() {
    const counters = { sent: 0, retried: 0, failed: 0, expired: 0, recovered: 0, skipped: 0 };
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();

    const recovered = await this.db.recoverStaleSending(
      new Date(nowMs - STALE_SENDING_MS).toISOString(),
      nowIso
    );
    counters.recovered = recovered.length;

    const expired = await this.db.expireQueued(
      new Date(nowMs - OUTBOX_TTL_MS).toISOString(),
      'Mensagem aguardou mais de 24h na fila (WhatsApp desconectado ou indisponível); não enviada.'
    );
    counters.expired = expired.length;

    if (!this.connected || !this.socket) {
      // Desconectado: mantém queued sem queimar tentativa (TTL acima cuida
      // do limite de 24h). O motivo fica visível em /status.
      const counts = await this.db.counts().catch(() => ({ pending: null }));
      return { ...counters, pending: counts.pending };
    }

    const due = await this.db.listDueQueued(nowIso, BATCH_LIMIT);
    for (const [index, message] of due.entries()) {
      if (!this.connected || !this.socket) break;
      if (index > 0 && this.sendGapMs > 0) await sleep(this.sendGapMs);
      await this.deliver(message, counters);
    }

    const counts = await this.db.counts().catch(() => ({ pending: null }));
    return { ...counters, pending: counts.pending };
  }

  async deliver(message, counters) {
    const attempts = (message.attempts || 0) + 1;
    const claimed = await this.db.claimOutbox(message.id, attempts);
    if (!claimed) {
      counters.skipped += 1; // outro processo pegou primeiro
      return;
    }

    const recipient = normalizeRecipient(message.recipient);
    const body = typeof message.body === 'string' ? message.body : '';
    if (!recipient || !body.trim()) {
      await this.db.updateOutbox(message.id, {
        status: 'failed',
        last_error: !recipient
          ? 'Destinatário inválido (esperado número com DDI, só dígitos).'
          : 'Mensagem vazia.'
      }).catch((error) => this.logWarn('deliver invalid', error));
      counters.failed += 1;
      return;
    }
    if (isOutboxExpired(message.created_at, this.now())) {
      await this.db.updateOutbox(message.id, {
        status: 'failed',
        last_error: 'Mensagem aguardou mais de 24h na fila; não enviada.'
      }).catch((error) => this.logWarn('deliver expired', error));
      counters.expired += 1;
      return;
    }

    try {
      await withTimeout(
        this.socket.sendMessage(recipientJid(recipient), { text: body }),
        SEND_TIMEOUT_MS,
        'Tempo esgotado ao enviar pelo WhatsApp.'
      );
    } catch (error) {
      const detail = (error instanceof Error ? error.message : 'Erro ao enviar.').slice(0, 500);
      if (!this.connected) {
        // A conexão caiu durante o envio: devolve para a fila sem queimar
        // a tentativa, para retomar quando reconectar (TTL de 24h vale).
        await this.db.updateOutbox(message.id, {
          status: 'queued',
          attempts: attempts - 1,
          next_attempt_at: new Date(this.now() + 60_000).toISOString(),
          last_error: 'Conexão caiu durante o envio; aguardando reconectar.'
        }).catch((updateError) => this.logWarn('deliver requeue', updateError));
        counters.retried += 1;
        return;
      }
      const nextRetryMs = nextRetryAtMs(attempts, this.now());
      if (nextRetryMs === null) {
        await this.db.updateOutbox(message.id, {
          status: 'failed',
          last_error: `Não enviada após ${MAX_SEND_ATTEMPTS} tentativas: ${detail}`
        }).catch((updateError) => this.logWarn('deliver failed', updateError));
        counters.failed += 1;
      } else {
        await this.db.updateOutbox(message.id, {
          status: 'queued',
          next_attempt_at: new Date(nextRetryMs).toISOString(),
          last_error: detail
        }).catch((updateError) => this.logWarn('deliver retry', updateError));
        counters.retried += 1;
      }
      return;
    }

    counters.sent += 1;
    await this.db.updateOutbox(message.id, {
      status: 'sent',
      sent_at: new Date(this.now()).toISOString(),
      last_error: null
    }).catch((error) => {
      // Enviou, mas não marcou: o claim preso será recuperado e pode
      // reenviar (entrega at-least-once). Log para investigar.
      this.logWarn('deliver mark sent', error);
    });
  }
}
