/**
 * Utilitários compartilhados pelas funções serverless da API.
 *
 * Identidade: Supabase Auth (cookies HttpOnly, ver _supabase.js).
 * Dados da conta/pedidos: Postgres do Supabase via PostgREST (service role).
 * Sessão de compra anônima: cookie CSRF double-submit, sem estado no servidor.
 */

import { products, findProduct, priceCart, shippingOptions } from '../public/catalog.js';
import { currentIdentity, parseCookies, store, AuthConfigError } from './_supabase.js';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SESSION_SECONDS = 86400;

const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src 'none'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'",
  'Strict-Transport-Security': 'max-age=31536000',
  'Cache-Control': 'no-store'
};

export class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

export function json(data, status = 200, extra = {}) {
  const headers = new Headers({ ...SECURITY, 'Content-Type': 'application/json; charset=utf-8' });
  const extraHeaders = extra instanceof Headers ? extra : new Headers(extra);
  for (const [name, value] of extraHeaders.entries()) {
    if (name.toLowerCase() !== 'set-cookie') headers.set(name, value);
  }
  const setCookies = typeof extraHeaders.getSetCookie === 'function'
    ? extraHeaders.getSetCookie()
    : [extraHeaders.get('set-cookie')].filter(Boolean);
  for (const value of setCookies) headers.append('Set-Cookie', value);
  return new Response(JSON.stringify(data), { status, headers });
}

export function errorJson(error) {
  const status = error?.status || 500;
  const message = error instanceof ApiError || error instanceof AuthConfigError
    ? error.message
    : 'Não foi possível concluir agora. Tente novamente.';
  const payload = { error: message };
  if (error?.code) payload.code = error.code;
  return json(payload, status);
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
  if (text.length > 64 * 1024) throw new ApiError(413, 'Solicitação muito grande.');
  try {
    const value = JSON.parse(text);
    if (!value || Array.isArray(value) || typeof value !== 'object') throw Error();
    return value;
  } catch {
    throw new ApiError(400, 'Solicitação inválida.');
  }
}

export async function hash(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* Sessão anônima (CSRF double-submit) */

export const CSRF_COOKIE = '__Host-valora-csrf';

export function csrfCookieValue(request) {
  const value = parseCookies(request)[CSRF_COOKIE];
  return value && UUID.test(value) ? value : null;
}

export function session(request) {
  const csrf = csrfCookieValue(request);
  if (!csrf) throw new ApiError(401, 'Sua sessão expirou. Atualize a página para continuar.');
  return { csrf, owner: null };
}

export function mutation(request, sess) {
  const origin = request.headers.get('Origin');
  if (origin !== new URL(request.url).origin || request.headers.get('X-CSRF-Token') !== sess.csrf) {
    throw new ApiError(403, 'Não foi possível validar esta solicitação. Atualize a página.');
  }
}

export function requireSameOrigin(request) {
  if (request.headers.get('Origin') !== new URL(request.url).origin) {
    throw new ApiError(403, 'Não foi possível validar esta solicitação. Atualize a página.');
  }
}

/* Conta (Supabase Auth + Postgres) */

export async function legacyAccountId(request) {
  const id = request.headers.get('oai-authenticated-user-id');
  return id ? hash(`valora-account:${id}`) : null;
}

export async function identity(request) {
  const { user } = await currentIdentity(request);
  return user;
}

export async function requireAccount(request) {
  const { user, cookies } = await currentIdentity(request);
  if (!user) throw new ApiError(401, 'Entre na sua conta para continuar.');
  await store.upsertProfile(user, await legacyAccountId(request));
  return { ...user, cookies };
}

export async function accountState(user) {
  const [cart, favorites] = await Promise.all([store.cart(user.id), store.favorites(user.id)]);
  return { cart, favorites };
}

/**
 * Segmento dinâmico da rota (ex.: /api/checkouts/<id>/shipping).
 * Na Vercel, funções em api/ no estilo web-standard recebem só o Request:
 * { params } é convenção do Next.js e NÃO é injetado aqui — depender dele
 * fazia o dono logado receber 404 no próprio checkout (18/12/2026).
 * Lê da URL; params/query ficam como fallback (testes/outros runtimes).
 */
export function routeParam(request, params, name, afterSegment) {
  if (params?.[name]) return params[name];
  const url = new URL(request.url);
  const segments = url.pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  const index = segments.indexOf(afterSegment);
  if (index >= 0 && segments[index + 1]) return segments[index + 1];
  return url.searchParams.get(name) || undefined;
}

export async function owned(id, accountId) {
  if (!UUID.test(id || '')) throw new ApiError(404, 'Pedido não encontrado.');
  const row = await store.checkoutById(accountId, id);
  if (!row) throw new ApiError(404, 'Pedido não encontrado ou prazo da demonstração encerrado.');
  return row;
}

export function checkoutView(row) {
  const items = Array.isArray(row.cart_json) ? row.cart_json : JSON.parse(row.cart_json || '[]');
  return {
    id: row.id,
    items,
    shippingId: row.shipping_id,
    shippingMethod: row.shipping_method || null,
    shippingLabel: row.shipping_label || null,
    shippingCity: row.shipping_city || '',
    shippingState: row.shipping_state || '',
    shippingCep: row.shipping_cep || '',
    shippingEta: row.shipping_eta || '',
    subtotal: row.subtotal,
    shipping: row.shipping || 0,
    total: row.subtotal + (row.shipping || 0),
    status: row.status,
    expiresAt: Number(row.expires_at),
    demo: true
  };
}

export { products, findProduct, priceCart, shippingOptions, SECURITY, store };
