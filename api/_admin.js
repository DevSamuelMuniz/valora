/**
 * Painel admin da Valora — somente servidor.
 *
 * Acesso: sessão Supabase (cookies HttpOnly), e-mail confirmado e
 * profiles.role='admin' no Postgres. ADMIN_EMAILS é só bootstrap/
 * recuperação: promove a conta apenas enquanto ainda não existe nenhum
 * admin persistido; depois disso, remover um admin no painel não é
 * desfeito pela allowlist. Nenhuma senha separada: o admin entra em /entrar.
 *
 * Consolidado em /api/me?section=admin (rewrite /api/admin) para não
 * estourar o limite de 12 funções do plano Hobby da Vercel.
 */
import { json, body, session, mutation, errorJson, ApiError, UUID } from './_utils.js';
import { currentIdentity, withCookies, dbRequest, siteUrl } from './_supabase.js';
import { normalizeWhatsapp, notifyOrderProgress, whatsappSettings, workerCall, workerConfig } from './_whatsapp.js';
import { uploadProductImage } from './_product-image.js';
import { catalogOrFallback, productView } from './_catalog.js';
import { normalizeShipping, DEFAULT_SHIPPING } from './_shipping.js';
import { allowedNextStatuses, normalizeOrderStatus, orderProgress, orderStatusPatch, validateOrderTransition } from './_order-status.js';

const DEFAULT_ADMINS = ['atendimento.valorabeauty@gmail.com', 'devsamuelmuniz@gmail.com', 'devsamuelmuniz@hotmail.com'];
const ROLES = ['admin', 'customer'];
const ORDER_STATUSES = ['draft', 'pending', 'accepted', 'preparing', 'ready_for_delivery', 'out_for_delivery', 'delivered', 'cancelled', 'paid', 'demo_completed', 'shipped'];
const REVIEW_STATUSES = ['pending', 'approved', 'rejected'];

export function adminEmails() {
  const configured = (process.env.ADMIN_EMAILS || '')
    .split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
  return configured.length ? configured : DEFAULT_ADMINS;
}

export function isBootstrapAdmin(user) {
  return Boolean(user?.email && user.emailConfirmed &&
    adminEmails().includes(user.email.trim().toLowerCase()));
}

/** Compatibilidade síncrona (testes/allowlist); a decisão real é resolveRole. */
export function isAdmin(user) {
  return Boolean(user?.emailConfirmed && (user.role === 'admin' || isBootstrapAdmin(user)));
}

function missingRoleColumn(error) {
  const detail = JSON.stringify(error?.detail || '');
  return detail.includes('role') && (detail.includes('42703') || detail.includes('PGRST204') || detail.includes('column'));
}

/**
 * Role persistente em profiles.role. Antes da migração, cai para a
 * allowlist para não trancar o painel. Com a coluna presente, a allowlist
 * só promove se ainda não houver nenhum admin (bootstrap/recuperação).
 */
export async function resolveRole(user) {
  if (!user?.emailConfirmed) return 'customer';
  try {
    const rows = await dbRequest(`profiles?id=eq.${encodeURIComponent(user.id)}&select=id,email,role&limit=1`);
    if (rows?.[0]?.role === 'admin') return 'admin';
    if (!isBootstrapAdmin(user)) return 'customer';
    const admins = await dbRequest('profiles?role=eq.admin&select=id&limit=1');
    if (admins?.length) return 'customer';
    await dbRequest(`profiles?id=eq.${encodeURIComponent(user.id)}`, {
      method: 'PATCH', body: { role: 'admin', updated_at: new Date().toISOString() }, prefer: 'return=minimal'
    });
    return 'admin';
  } catch (error) {
    if (missingRoleColumn(error)) return isBootstrapAdmin(user) ? 'admin' : 'customer';
    throw error;
  }
}

async function requireAdmin(request) {
  const { user, cookies } = await currentIdentity(request);
  if (!user) throw new ApiError(401, 'Entre na sua conta para acessar o painel.');
  const role = await resolveRole(user);
  if (role !== 'admin') throw new ApiError(403, 'Esta conta não tem acesso ao painel da loja.');
  return { ...user, role, isAdmin: true, cookies };
}

const enc = encodeURIComponent;
const slugify = (value) => String(value || '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

function text(value, max, label, required = false) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (required && !clean) throw new ApiError(422, `Informe ${label}.`);
  if (clean.length > max) throw new ApiError(422, `${label} está longo demais.`);
  return clean;
}

function intIn(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ApiError(422, `${label} inválido.`);
  }
  return value;
}

function productRow(data, existingId) {
  const name = text(data.name, 120, 'o nome do produto', true);
  const id = existingId || slugify(data.id || name);
  if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(id)) throw new ApiError(422, 'Identificador do produto inválido.');
  const image = text(data.image, 500, 'a foto');
  if (image && !image.startsWith('/assets/') && !/^https:\/\//.test(image)) {
    throw new ApiError(422, 'A foto deve ser um caminho /assets/... ou uma URL https.');
  }
  return {
    id,
    name,
    brand: text(data.brand, 60, 'a marca'),
    category_id: text(data.categoryId, 60, 'a categoria') || null,
    size: text(data.size, 40, 'o tamanho'),
    variant: text(data.variant, 60, 'a variação') || 'Única',
    price_cents: intIn(data.price, 0, 10000000, 'Preço'),
    compare_at_cents: data.compareAt == null ? null : intIn(data.compareAt, 0, 10000000, 'Preço anterior'),
    stock: intIn(data.stock ?? 0, 0, 100000, 'Estoque'),
    image_url: image,
    tag: text(data.tag, 60, 'a chamada') || null,
    description: text(data.description, 2000, 'a descrição'),
    finish: text(data.finish, 60, 'o acabamento') || null,
    active: data.active !== false,
    featured: Boolean(data.featured),
    sort_order: intIn(data.sortOrder ?? 0, 0, 10000, 'Ordem'),
    updated_at: new Date().toISOString()
  };
}

async function dashboard() {
  const [catalog, orders, profiles, reviews] = await Promise.all([
    catalogOrFallback({ includeInactive: true }),
    dbRequest('checkouts?select=id,status,subtotal,shipping,created_at&order=created_at.desc&limit=500').catch(() => []),
    dbRequest('profiles?select=id&limit=1000').catch(() => []),
    dbRequest('reviews?select=id,status&limit=1000').catch(() => [])
  ]);
  const completed = (orders || []).filter((o) => o.status !== 'draft' && o.status !== 'cancelled');
  return {
    source: catalog.source,
    metrics: {
      products: catalog.products.length,
      activeProducts: catalog.products.filter((p) => p.active !== false).length,
      lowStock: catalog.products.filter((p) => p.active !== false && p.stock <= 3).length,
      categories: catalog.categories.length,
      orders: (orders || []).length,
      revenueCents: completed.reduce((sum, o) => sum + (o.subtotal || 0) + (o.shipping || 0), 0),
      customers: (profiles || []).length,
      pendingReviews: (reviews || []).filter((r) => r.status === 'pending').length
    },
    recentOrders: (orders || []).slice(0, 8)
  };
}

async function listAll(currentUser) {
  const [catalog, orders, profiles, reviews, settingsRows] = await Promise.all([
    catalogOrFallback({ includeInactive: true }),
    dbRequest('checkouts?select=*&order=created_at.desc&limit=200').catch(() => []),
    dbRequest('profiles?select=id,email,full_name,role,created_at&order=created_at.desc&limit=500')
      .catch(() => dbRequest('profiles?select=id,email,full_name,created_at&order=created_at.desc&limit=500').catch(() => [])),
    dbRequest('reviews?select=id,product_id,rating,comment,status,created_at&order=created_at.desc&limit=200').catch(() => []),
    dbRequest('store_settings?id=eq.1&select=settings&limit=1').catch(() => [])
  ]);
  const emails = Object.fromEntries((profiles || []).map((p) => [p.id, p.email]));
  return {
    ...(await dashboard()),
    categories: catalog.categories,
    products: catalog.products,
    orders: (orders || []).map((row) => ({
      id: row.id,
      customerName: row.customer_name || '',
      customerEmail: row.customer_email || emails[row.account_id] || '',
      customerPhone: row.customer_phone || '',
      address: row.address_street ? {
        cep: row.address_cep || '', street: row.address_street || '',
        number: row.address_number || '', complement: row.address_complement || '',
        neighborhood: row.address_neighborhood || '', city: row.address_city || '',
        state: row.address_state || ''
      } : null,
      paymentMethod: row.payment_method || '', paymentStatus: row.payment_status || '',
      items: Array.isArray(row.cart_json) ? row.cart_json : [],
      subtotal: row.subtotal, shipping: row.shipping || 0,
      shippingMethod: row.shipping_method || '', shippingLabel: row.shipping_label || '',
      shippingCity: row.shipping_city || '', shippingState: row.shipping_state || '',
      shippingCep: row.shipping_cep || '', shippingEta: row.shipping_eta || '',
      total: row.subtotal + (row.shipping || 0),
      status: normalizeOrderStatus(row.status), rawStatus: row.status,
      progress: orderProgress(row), nextStatuses: allowedNextStatuses(row.status),
      createdAt: Number(row.created_at)
    })),
    customers: (profiles || []).map((profile) => ({
      ...profile,
      role: profile.role === 'admin' ? 'admin' : 'customer',
      isAdmin: profile.role === 'admin',
      isSelf: profile.id === currentUser.id
    })),
    reviews: reviews || [],
    whatsapp: await whatsappAdminView(),
    settings: { ...(settingsRows?.[0]?.settings || {}), shipping: normalizeShipping(settingsRows?.[0]?.settings?.shipping) }
  };
}

/** Visão do WhatsApp para o admin: conexão, fila e erros recentes. */
async function whatsappAdminView() {
  const settings = await whatsappSettings();
  const [queued, failed, recent] = await Promise.all([
    dbRequest('whatsapp_outbox?status=eq.queued&select=id&limit=500').catch(() => []),
    dbRequest('whatsapp_outbox?status=eq.failed&select=id&limit=500').catch(() => []),
    dbRequest('whatsapp_outbox?select=kind,recipient,status,attempts,last_error,created_at,sent_at&order=created_at.desc&limit=10').catch(() => [])
  ]);
  return {
    ...settings,
    workerConfigured: Boolean(workerConfig().url && workerConfig().secret),
    queued: (queued || []).length,
    failed: (failed || []).length,
    recent: recent || []
  };
}

export async function adminFetch(request) {
  try {
    const user = await requireAdmin(request);
    const url = new URL(request.url);
    const resource = url.searchParams.get('resource') || 'overview';
    const id = url.searchParams.get('id') || '';
    const reply = (data, status = 200) => json(data, status, withCookies({}, user.cookies));

    if (request.method === 'GET') {
      if (resource === 'overview') return reply({ admin: user.email, adminId: user.id, ...(await listAll(user)) });
      throw new ApiError(404, 'Recurso não encontrado.');
    }

    mutation(request, session(request));
    if (resource === 'product-image' && request.method === 'POST') {
      return reply(await uploadProductImage(request), 201);
    }
    const data = await body(request);

    if (resource === 'products' && request.method === 'POST') {
      const row = productRow(data);
      const rows = await dbRequest('products', { method: 'POST', body: row, prefer: 'return=representation' });
      return reply({ product: productView(rows?.[0] || row) }, 201);
    }
    if (resource === 'products' && request.method === 'PATCH') {
      if (!id) throw new ApiError(422, 'Produto não informado.');
      const row = productRow(data, id);
      const rows = await dbRequest(`products?id=eq.${enc(id)}`, {
        method: 'PATCH', body: row, prefer: 'return=representation'
      });
      if (!rows?.length) throw new ApiError(404, 'Produto não encontrado.');
      return reply({ product: productView(rows[0]) });
    }
    if (resource === 'products' && request.method === 'DELETE') {
      if (!id) throw new ApiError(422, 'Produto não informado.');
      await dbRequest(`products?id=eq.${enc(id)}`, { method: 'DELETE' });
      return reply({ deleted: true });
    }

    if (resource === 'categories' && request.method === 'POST') {
      const name = text(data.name, 60, 'o nome da categoria', true);
      const row = {
        id: slugify(data.id || name), name,
        sort_order: intIn(data.sortOrder ?? 0, 0, 10000, 'Ordem'),
        active: data.active !== false, updated_at: new Date().toISOString()
      };
      if (!row.id) throw new ApiError(422, 'Categoria inválida.');
      const rows = await dbRequest('categories?on_conflict=id', {
        method: 'POST', body: row, prefer: 'resolution=merge-duplicates,return=representation'
      });
      return reply({ category: rows?.[0] || row }, 201);
    }
    if (resource === 'categories' && request.method === 'DELETE') {
      if (!id) throw new ApiError(422, 'Categoria não informada.');
      await dbRequest(`categories?id=eq.${enc(id)}`, { method: 'DELETE' });
      return reply({ deleted: true });
    }

    if (resource === 'orders' && request.method === 'PATCH') {
      if (!UUID.test(id)) throw new ApiError(422, 'Pedido inválido.');
      if (!ORDER_STATUSES.includes(data.status)) throw new ApiError(422, 'Status inválido.');
      const currentRows = await dbRequest(`checkouts?id=eq.${enc(id)}&select=*&limit=1`);
      const current = currentRows?.[0];
      if (!current) throw new ApiError(404, 'Pedido não encontrado.');
      // Máquina de estados: uma etapa por vez, sem inventar entrega.
      let transition;
      try { transition = validateOrderTransition(current, data.status); }
      catch (error) { throw new ApiError(error.status || 409, error.message); }
      if (transition.noop) {
        return reply({ order: { id, status: transition.to, progress: orderProgress(current), nextStatuses: allowedNextStatuses(current.status) } });
      }
      const patch = orderStatusPatch(transition.to);
      // Pedido registrado não expira da conta da cliente.
      if (transition.to !== 'draft') patch.expires_at = Date.now() + 10 * 365 * 86400000;
      let rows;
      try {
        // Concorrência: só avança se o status ainda for o que foi lido.
        rows = await dbRequest(`checkouts?id=eq.${enc(id)}&status=eq.${enc(current.status)}`, {
          method: 'PATCH', body: patch, prefer: 'return=representation'
        });
      } catch (error) {
        // Migração do pós-venda ainda não rodada: grava só o status.
        if (!JSON.stringify(error?.detail || '').match(/accepted_at|preparing_at|ready_at|picked_up_at|delivered_at|cancelled_at|status_updated_at/)) throw error;
        rows = await dbRequest(`checkouts?id=eq.${enc(id)}&status=eq.${enc(current.status)}`, {
          method: 'PATCH', body: { status: transition.to, expires_at: patch.expires_at }, prefer: 'return=representation'
        });
      }
      if (!rows?.length) throw new ApiError(409, 'Este pedido mudou agora há pouco. Atualize a página e confira a etapa atual.');
      let auditRecorded = true;
      try {
        await dbRequest('order_status_events', {
          method: 'POST',
          body: { checkout_id: id, from_status: transition.from, to_status: transition.to, actor_id: user.id, source: 'admin' },
          prefer: 'return=minimal'
        });
      } catch { auditRecorded = false; }
      await notifyOrderProgress(rows[0], siteUrl(request));
      return reply({ order: { id, status: transition.to, progress: orderProgress(rows[0]), nextStatuses: allowedNextStatuses(rows[0].status), auditRecorded } });
    }

    if (resource === 'reviews' && request.method === 'PATCH') {
      if (!UUID.test(id)) throw new ApiError(422, 'Avaliação inválida.');
      if (!REVIEW_STATUSES.includes(data.status)) throw new ApiError(422, 'Status inválido.');
      const rows = await dbRequest(`reviews?id=eq.${enc(id)}`, {
        method: 'PATCH', body: { status: data.status }, prefer: 'return=representation'
      });
      if (!rows?.length) throw new ApiError(404, 'Avaliação não encontrada.');
      return reply({ review: { id, status: data.status } });
    }
    if (resource === 'reviews' && request.method === 'DELETE') {
      if (!UUID.test(id)) throw new ApiError(422, 'Avaliação inválida.');
      await dbRequest(`reviews?id=eq.${enc(id)}`, { method: 'DELETE' });
      return reply({ deleted: true });
    }

    if (resource === 'customers' && request.method === 'PATCH') {
      if (!UUID.test(id)) throw new ApiError(422, 'Cliente inválido.');
      if (!ROLES.includes(data.role)) throw new ApiError(422, 'Role inválida.');
      if (id === user.id && data.role !== 'admin') {
        throw new ApiError(409, 'Você não pode remover o seu próprio acesso de administrador.');
      }
      let rows;
      try {
        rows = await dbRequest('rpc/set_customer_role', {
          method: 'POST',
          body: { actor_id: user.id, target_id: id, new_role: data.role }
        });
      } catch (error) {
        const detail = JSON.stringify(error?.detail || '');
        if (detail.includes('last_admin')) throw new ApiError(409, 'Não é possível remover o último administrador da loja.');
        if (detail.includes('self_demotion')) throw new ApiError(409, 'Você não pode remover o seu próprio acesso de administrador.');
        if (detail.includes('actor_not_admin')) throw new ApiError(403, 'Esta conta não tem acesso ao painel da loja.');
        if (detail.includes('customer_not_found')) throw new ApiError(404, 'Cliente não encontrado.');
        if (detail.includes('invalid_role')) throw new ApiError(422, 'Role inválida.');
        if (detail.includes('set_customer_role') || detail.includes('PGRST202')) {
          throw new ApiError(503, 'Rode a migração de roles no Supabase para gerenciar administradores.');
        }
        throw error;
      }
      const customer = Array.isArray(rows) ? rows[0] : rows;
      if (!customer) throw new ApiError(404, 'Cliente não encontrado.');
      return reply({ customer: { ...customer, isAdmin: customer.role === 'admin', isSelf: customer.id === user.id } });
    }

    if (resource === 'settings' && request.method === 'PUT') {
      const shipping = normalizeShipping(data.shipping || { freeShippingFromCents: data.freeShippingFromCents ?? 0 });
      if (data.shipping?.zones && (!Array.isArray(data.shipping.zones) || data.shipping.zones.length > 50)) {
        throw new ApiError(422, 'Zonas de motoboy inválidas.');
      }
      const settings = {
        storeName: text(data.storeName, 80, 'o nome da loja') || 'Valora Beauty',
        whatsapp: (await whatsappSettings()).storePhone,
        instagram: text(data.instagram, 60, 'o Instagram'),
        announcement: text(data.announcement, 200, 'o aviso da loja'),
        freeShippingFromCents: shipping.freeShippingFromCents,
        shipping
      };
      await dbRequest('store_settings?on_conflict=id', {
        method: 'POST',
        body: { id: 1, settings, updated_at: new Date().toISOString() },
        prefer: 'resolution=merge-duplicates,return=minimal'
      });
      return reply({ settings });
    }

    if (resource === 'whatsapp' && request.method === 'POST') {
      const action = data.action;
      if (action === 'settings') {
        const storePhone = normalizeWhatsapp(data.storePhone);
        if (!storePhone) throw new ApiError(422, 'Informe o WhatsApp da loja com DDD.');
        try {
          await dbRequest('whatsapp_connection?on_conflict=id', {
            method: 'POST',
            body: {
              id: 1, store_phone: storePhone,
              owner_messages_enabled: data.ownerMessagesEnabled !== false,
              customer_messages_enabled: data.customerMessagesEnabled !== false,
              updated_at: new Date().toISOString()
            },
            prefer: 'resolution=merge-duplicates,return=minimal'
          });
        } catch {
          throw new ApiError(503, 'Rode a migração do WhatsApp no Supabase para salvar esta configuração.');
        }
        return reply({ whatsapp: await whatsappAdminView() });
      }
      if (!['status', 'connect', 'disconnect'].includes(action)) {
        throw new ApiError(422, 'Ação de WhatsApp inválida.');
      }
      if (action === 'connect' && data.acceptRisk !== true) {
        throw new ApiError(422, 'Para conectar é preciso aceitar o aviso: a conexão é não oficial e o WhatsApp pode bloquear o número.');
      }
      let worker;
      try {
        worker = action === 'status'
          ? await workerCall('/status')
          : await workerCall(`/${action}`, { method: 'POST', data: { acceptRisk: data.acceptRisk === true } });
      } catch (error) {
        throw new ApiError(error.status || 502, error.message);
      }
      if (!worker) {
        throw new ApiError(503, 'Serviço de WhatsApp ainda não configurado: falta publicar o worker no Render e definir VALORA_WHATSAPP_WORKER_URL e VALORA_WHATSAPP_WORKER_SECRET na Vercel.');
      }
      return reply({ whatsapp: { ...(await whatsappAdminView()), ...worker } });
    }

    throw new ApiError(404, 'Recurso não encontrado.');
  } catch (error) {
    return errorJson(error);
  }
}
