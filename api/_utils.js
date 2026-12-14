/**
 * api/_utils.js
 * Utilitários compartilhados pelas funções serverless da API (não é exposta como endpoint).
 * Replica o comportamento do Worker original usando o banco em memória (db.js).
 */

import { db, hash, UUID, SESSION_SECONDS } from '../db.js';
import { products, findProduct, priceCart, shippingOptions } from '../public/catalog.js';

const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src 'none'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'",
  'Strict-Transport-Security': 'max-age=31536000',
  'Cache-Control': 'no-store'
};

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...SECURITY, 'Content-Type': 'application/json; charset=utf-8', ...extra }
  });
}

export async function body(request) {
  const ct = request.headers.get('content-type') || '';
  if (!ct.startsWith('application/json')) throw new ApiError(415, 'Formato de solicitação inválido.');
  let text = '';
  try {
    text = await request.text();
  } catch {
    throw new ApiError(400, 'Solicitação inválida.');
  }
  try {
    const value = JSON.parse(text);
    if (!value || Array.isArray(value) || typeof value !== 'object') throw Error();
    return value;
  } catch {
    throw new ApiError(400, 'Solicitação inválida.');
  }
}

export async function session(request) {
  const cookie = request.headers.get('Cookie')?.split(';').map((s) => s.trim()).find((s) => s.startsWith('__Host-valora='))?.split('=')[1];
  if (!cookie || !UUID.test(cookie)) throw new ApiError(401, 'Sua sessão expirou. Atualize a página para continuar.');
  const owner = await hash(cookie);
  const row = await db.prepare('SELECT * FROM sessions WHERE id_hash = ? AND expires_at > ?').bind(owner, Date.now()).first();
  if (!row) throw new ApiError(401, 'Sua sessão expirou. Atualize a página para continuar.');
  return { ...row, owner };
}

export function mutation(request, sess) {
  const origin = request.headers.get('Origin');
  if (origin !== new URL(request.url).origin || request.headers.get('X-CSRF-Token') !== sess.csrf) {
    throw new ApiError(403, 'Não foi possível validar esta solicitação. Atualize a página.');
  }
}

export async function identity(request) {
  const id = request.headers.get('oai-authenticated-user-id');
  if (!id) return null;
  return { id: await hash('valora-account:' + id), email: request.headers.get('oai-authenticated-user-email') || '' };
}

export async function requireAccount(request) {
  const user = await identity(request);
  if (!user) throw new ApiError(401, 'Entre na sua conta para continuar.');
  await db.prepare('INSERT OR IGNORE INTO accounts (id, created_at) VALUES (?, ?)').bind(user.id, Date.now()).run();
  return user;
}

export async function accountState(user) {
  const [cartRows, favRows] = await Promise.all([
    db.prepare('SELECT product_id AS id, quantity FROM account_cart WHERE account_id = ? ORDER BY product_id').bind(user.id).all(),
    db.prepare('SELECT product_id AS id FROM account_favorites WHERE account_id = ? ORDER BY product_id').bind(user.id).all()
  ]);
  return {
    cart: cartRows.results || [],
    favorites: (favRows.results || []).map((p) => p.id)
  };
}

export async function owned(dbInstance, id, owner) {
  if (!UUID.test(id)) throw new ApiError(404, 'Pedido não encontrado.');
  const row = await dbInstance.prepare('SELECT * FROM checkouts WHERE id = ? AND account_id = ? AND expires_at > ?').bind(id, owner, Date.now()).first();
  if (!row) throw new ApiError(404, 'Pedido não encontrado ou prazo da demonstração encerrado.');
  return row;
}

export function checkoutView(row) {
  const cart = JSON.parse(row.cart_json || '[]');
  return {
    id: row.id,
    items: cart,
    shippingId: row.shipping_id,
    subtotal: row.subtotal,
    shipping: row.shipping,
    total: row.subtotal + row.shipping,
    status: row.status,
    expiresAt: row.expires_at,
    demo: true
  };
}

export function setSessionCookie(resHeaders, token, maxAge = SESSION_SECONDS) {
  resHeaders.set('Set-Cookie', `__Host-valora=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`);
}

export function clearSessionCookie(resHeaders) {
  resHeaders.set('Set-Cookie', '__Host-valora=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0');
}

export { products, findProduct, priceCart, shippingOptions, SECURITY, ApiError };
