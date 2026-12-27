/**
 * WhatsApp automático da Valora — mesma lógica provada no Mangora,
 * adaptada à loja única e ao serverless da Vercel.
 *
 * A Vercel não mantém processo persistente, então quem segura o socket
 * Baileys é um worker pequeno no Render (pasta worker/), acordado por
 * HTTP a cada enfileiramento. Aqui ficam só: mensagens, outbox no
 * Supabase (dedupe + retry no worker) e o despertar do worker.
 * Falha de WhatsApp nunca derruba compra nem avanço de etapa: tudo
 * aqui é best-effort e protegido por try/catch de quem chama.
 */
import { dbRequest } from './_supabase.js';
import { orderProgress } from './_order-status.js';

export const DEFAULT_STORE_WHATSAPP = '5585999572599';

export function workerConfig(env = process.env) {
  return {
    url: (env.VALORA_WHATSAPP_WORKER_URL || '').replace(/\/+$/, ''),
    secret: env.VALORA_WHATSAPP_WORKER_SECRET || ''
  };
}

/** Telefone -> dígitos com DDI 55, ou null se inválido. */
export function normalizeWhatsapp(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 || digits.length === 13) {
    return digits.startsWith('55') ? digits : null;
  }
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return null;
}

export function money(cents) {
  return `R$ ${(Number(cents || 0) / 100).toFixed(2).replace('.', ',')}`;
}

/** Código curto e legível do pedido para a cliente citar. */
export function orderCode(id) {
  return `VLR-${String(id || '').replace(/-/g, '').slice(0, 6).toUpperCase()}`;
}

export function trackingUrl(site, row) {
  if (!row?.tracking_token) return null;
  return `${String(site || '').replace(/\/+$/, '')}/acompanhar/${row.tracking_token}`;
}

function itemsLines(row) {
  const items = Array.isArray(row.cart_json) ? row.cart_json : [];
  return items.map((item) =>
    `• ${item.quantity}x ${item.name}${item.variant && item.variant !== 'Única' ? ` (${item.variant})` : ''} — ${money(item.total ?? item.unitPrice * item.quantity)}`);
}

function paymentLabel(row) {
  if (row.payment_method === 'pix') return 'Pix';
  if (row.payment_method === 'card') return 'Cartão';
  if (row.payment_method === 'whatsapp') return 'Combinar no WhatsApp';
  return 'A confirmar';
}

function deliveryLines(row) {
  const lines = [];
  if (row.shipping_label) lines.push(`🚚 *Entrega:* ${row.shipping_label}${row.shipping_eta ? ` (${row.shipping_eta})` : ''}`);
  if (row.address_street) {
    lines.push(`📍 ${row.address_street}, ${row.address_number}${row.address_complement ? ` · ${row.address_complement}` : ''} — ${row.address_neighborhood}, ${row.address_city}/${row.address_state}, CEP ${row.address_cep}`);
  }
  return lines;
}

function totalsLines(row) {
  return [
    `Subtotal: ${money(row.subtotal)}`,
    `Frete: ${money(row.shipping || 0)}`,
    `*Total: ${money((row.subtotal || 0) + (row.shipping || 0))}*`
  ];
}

/** Comanda completa para a dona, no número conectado da loja. */
export function ownerOrderMessage(row, site) {
  const customerPhone = normalizeWhatsapp(row.customer_phone);
  const lines = [
    `🛍️ *Novo pedido na Valora — ${orderCode(row.id)}*`,
    '',
    '🧾 *Itens*',
    ...itemsLines(row),
    '',
    '💰 *Valores*',
    ...totalsLines(row),
    `💳 *Pagamento:* ${paymentLabel(row)}${row.payment_status ? ` (${row.payment_status})` : ''}`,
    '',
    '👤 *Cliente*',
    `${row.customer_name || 'Sem nome'}${row.customer_email ? ` · ${row.customer_email}` : ''}`,
    ...deliveryLines(row)
  ];
  if (customerPhone) lines.push('', `💬 Chamar a cliente: https://wa.me/${customerPhone}`);
  const track = trackingUrl(site, row);
  if (track) lines.push(`🔎 Acompanhamento: ${track}`);
  return lines.join('\n');
}

/** Confirmação para a cliente, no telefone do checkout. */
export function customerOrderMessage(row, site, storePhone) {
  const first = String(row.customer_name || '').trim().split(/\s+/)[0];
  const lines = [
    `💄 *Valora Beauty*`,
    '',
    `Oi${first ? `, ${first}` : ''}! Recebemos seu pedido *${orderCode(row.id)}* 💖`,
    '',
    '🧾 *Seu pedido*',
    ...itemsLines(row),
    '',
    ...totalsLines(row),
    `💳 *Pagamento:* ${paymentLabel(row)}`,
    ...deliveryLines(row)
  ];
  const track = trackingUrl(site, row);
  if (track) lines.push('', `📦 Acompanhe onde seu pedido está: ${track}`);
  const store = normalizeWhatsapp(storePhone);
  if (store) lines.push(`💬 Falar com a loja: https://wa.me/${store}`);
  lines.push('', 'Te avisamos por aqui a cada etapa. Obrigada pela compra! ✨');
  return lines.join('\n');
}

/** Mensagem de progresso a cada etapa real do pós-venda. */
export function customerProgressMessage(row, site, storePhone) {
  const progress = orderProgress(row);
  const emoji = {
    accepted: '✅', preparing: '🎀', ready_for_delivery: '📦',
    out_for_delivery: '🛵', delivered: '💖', cancelled: '⚠️'
  }[progress.status] || '📦';
  const lines = [
    `💄 *Valora Beauty — pedido ${orderCode(row.id)}*`,
    '',
    `${emoji} *${progress.label}*`,
    progress.message
  ];
  const track = trackingUrl(site, row);
  if (track) lines.push('', `📦 Acompanhar: ${track}`);
  const store = normalizeWhatsapp(storePhone);
  if (store) lines.push(`💬 Falar com a loja: https://wa.me/${store}`);
  return lines.join('\n');
}

/** Configuração única do WhatsApp da loja (número + interruptores). */
export async function whatsappSettings() {
  try {
    const rows = await dbRequest('whatsapp_connection?id=eq.1&select=*&limit=1');
    const row = rows?.[0] || {};
    return {
      status: row.status || 'disconnected',
      phoneNumber: row.phone_number || null,
      storePhone: normalizeWhatsapp(row.store_phone) ||
        normalizeWhatsapp(process.env.VALORA_WHATSAPP) || DEFAULT_STORE_WHATSAPP,
      ownerMessagesEnabled: row.owner_messages_enabled !== false,
      customerMessagesEnabled: row.customer_messages_enabled !== false,
      riskAcceptedAt: row.risk_accepted_at || null,
      lastConnectedAt: row.last_connected_at || null,
      lastError: row.last_error || null,
      configured: true
    };
  } catch {
    // Migração ainda não rodada: loja segue com o número do ambiente.
    return {
      status: 'disconnected', phoneNumber: null,
      storePhone: normalizeWhatsapp(process.env.VALORA_WHATSAPP) || DEFAULT_STORE_WHATSAPP,
      ownerMessagesEnabled: true, customerMessagesEnabled: true,
      riskAcceptedAt: null, lastConnectedAt: null,
      lastError: 'Rode a migração do WhatsApp no Supabase para conectar.',
      configured: false
    };
  }
}

async function enqueue({ dedupeKey, checkoutId, kind, recipient, body }) {
  if (!recipient || !body) return false;
  await dbRequest('whatsapp_outbox?on_conflict=dedupe_key', {
    method: 'POST',
    body: {
      dedupe_key: dedupeKey, checkout_id: checkoutId || null, kind,
      recipient, body, status: 'queued'
    },
    prefer: 'resolution=ignore-duplicates,return=minimal'
  });
  return true;
}

/** Acorda o worker no Render (ele dorme no plano gratuito). Best-effort. */
export async function wakeWorker(fetchFn = fetch) {
  const { url, secret } = workerConfig();
  if (!url || !secret) return false;
  try {
    await fetchFn(`${url}/wake`, {
      method: 'POST',
      headers: { 'x-valora-worker-secret': secret, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(8000)
    });
    return true;
  } catch {
    return false; // fila fica no Supabase; próxima chamada acorda de novo
  }
}

/**
 * Pedido novo (WhatsApp ou Asaas): comanda para a dona no número
 * conectado e confirmação para a cliente. Nunca lança.
 */
export async function notifyNewOrder(row, site) {
  try {
    if (!row?.id || row.status === 'draft') return;
    const settings = await whatsappSettings();
    let queued = false;
    if (settings.ownerMessagesEnabled) {
      // Dona recebe no número conectado; antes do pareamento, no número
      // da loja configurado (a fila espera a conexão, sem perder).
      const recipient = normalizeWhatsapp(settings.phoneNumber) || settings.storePhone;
      queued = await enqueue({
        dedupeKey: `order:${row.id}:owner`, checkoutId: row.id,
        kind: 'owner_order', recipient, body: ownerOrderMessage(row, site)
      }) || queued;
    }
    if (settings.customerMessagesEnabled) {
      queued = await enqueue({
        dedupeKey: `order:${row.id}:customer`, checkoutId: row.id,
        kind: 'customer_order', recipient: normalizeWhatsapp(row.customer_phone),
        body: customerOrderMessage(row, site, settings.storePhone)
      }) || queued;
    }
    if (queued) await wakeWorker();
  } catch { /* WhatsApp nunca derruba a compra */ }
}

/** Avanço de etapa no admin: progresso para a cliente. Nunca lança. */
export async function notifyOrderProgress(row, site) {
  try {
    if (!row?.id) return;
    const settings = await whatsappSettings();
    if (!settings.customerMessagesEnabled) return;
    const queued = await enqueue({
      dedupeKey: `order:${row.id}:progress:${row.status}`,
      checkoutId: row.id, kind: 'customer_progress',
      recipient: normalizeWhatsapp(row.customer_phone),
      body: customerProgressMessage(row, site, settings.storePhone)
    });
    if (queued) await wakeWorker();
  } catch { /* WhatsApp nunca derruba o avanço de etapa */ }
}

/** Chamada autenticada ao worker, para o admin (status/QR/conectar). */
export async function workerCall(path, { method = 'GET', data, fetchFn = fetch } = {}) {
  const { url, secret } = workerConfig();
  if (!url || !secret) return null;
  const response = await fetchFn(`${url}${path}`, {
    method,
    headers: { 'x-valora-worker-secret': secret, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(25000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(payload.error || 'O serviço de WhatsApp não respondeu agora.'),
      { status: response.status === 401 ? 503 : 502 });
  }
  return payload;
}
