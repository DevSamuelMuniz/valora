/**
 * Painel admin da Valora — somente servidor.
 *
 * Acesso: sessão Supabase (cookies HttpOnly) + e-mail confirmado na
 * allowlist ADMIN_EMAILS (separados por vírgula). Sem a variável, valem os
 * e-mails padrão da loja/Samuel; para trocar, basta definir ADMIN_EMAILS
 * na Vercel. Nenhuma senha separada: o admin entra em /entrar.
 *
 * Consolidado em /api/me?section=admin (rewrite /api/admin) para não
 * estourar o limite de 12 funções do plano Hobby da Vercel.
 */
import { json, body, session, mutation, errorJson, ApiError, UUID } from './_utils.js';
import { currentIdentity, withCookies, dbRequest } from './_supabase.js';
import { catalogOrFallback, productView } from './_catalog.js';

const DEFAULT_ADMINS = ['atendimento.valorabeauty@gmail.com', 'devsamuelmuniz@gmail.com'];
const ORDER_STATUSES = ['draft', 'demo_completed', 'paid', 'preparing', 'shipped', 'delivered', 'cancelled'];
const REVIEW_STATUSES = ['pending', 'approved', 'rejected'];

export function adminEmails() {
  const configured = (process.env.ADMIN_EMAILS || '')
    .split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
  return configured.length ? configured : DEFAULT_ADMINS;
}

export function isAdmin(user) {
  return Boolean(user?.email && user.emailConfirmed &&
    adminEmails().includes(user.email.trim().toLowerCase()));
}

async function requireAdmin(request) {
  const { user, cookies } = await currentIdentity(request);
  if (!user) throw new ApiError(401, 'Entre na sua conta para acessar o painel.');
  if (!isAdmin(user)) throw new ApiError(403, 'Esta conta não tem acesso ao painel da loja.');
  return { ...user, cookies };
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

async function listAll() {
  const [catalog, orders, profiles, reviews, settingsRows] = await Promise.all([
    catalogOrFallback({ includeInactive: true }),
    dbRequest('checkouts?select=*&order=created_at.desc&limit=200').catch(() => []),
    dbRequest('profiles?select=id,email,full_name,created_at&order=created_at.desc&limit=500').catch(() => []),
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
      customerEmail: emails[row.account_id] || '',
      items: Array.isArray(row.cart_json) ? row.cart_json : [],
      subtotal: row.subtotal, shipping: row.shipping || 0,
      total: row.subtotal + (row.shipping || 0),
      status: row.status, createdAt: Number(row.created_at)
    })),
    customers: profiles || [],
    reviews: reviews || [],
    settings: settingsRows?.[0]?.settings || {}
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
      if (resource === 'overview') return reply({ admin: user.email, ...(await listAll()) });
      throw new ApiError(404, 'Recurso não encontrado.');
    }

    mutation(request, session(request));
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
      const rows = await dbRequest(`checkouts?id=eq.${enc(id)}`, {
        method: 'PATCH', body: { status: data.status }, prefer: 'return=representation'
      });
      if (!rows?.length) throw new ApiError(404, 'Pedido não encontrado.');
      return reply({ order: { id, status: data.status } });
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

    if (resource === 'settings' && request.method === 'PUT') {
      const settings = {
        storeName: text(data.storeName, 80, 'o nome da loja') || 'Valora Beauty',
        whatsapp: text(data.whatsapp, 30, 'o WhatsApp'),
        instagram: text(data.instagram, 60, 'o Instagram'),
        announcement: text(data.announcement, 200, 'o aviso da loja'),
        freeShippingFromCents: intIn(data.freeShippingFromCents ?? 0, 0, 10000000, 'Frete grátis a partir de')
      };
      await dbRequest('store_settings?on_conflict=id', {
        method: 'POST',
        body: { id: 1, settings, updated_at: new Date().toISOString() },
        prefer: 'resolution=merge-duplicates,return=minimal'
      });
      return reply({ settings });
    }

    throw new ApiError(404, 'Recurso não encontrado.');
  } catch (error) {
    return errorJson(error);
  }
}
