import { json, body, session, mutation, requireAccount, checkoutView, errorJson, ApiError, UUID, store } from '../_utils.js';
import { withCookies } from '../_supabase.js';
import { priceCartDynamic } from '../_catalog.js';

export async function fetch(request) {
  try {
    mutation(request, session(request));
    const user = await requireAccount(request);
    const data = await body(request);
    if (!UUID.test(data.requestKey || '')) throw new ApiError(422, 'Identificação da solicitação inválida.');
    let lines;
    try { lines = await priceCartDynamic(data.items); } catch (e) { throw new ApiError(422, e.message); }
    const existing = await store.checkoutByRequestKey(user.id, data.requestKey);
    if (existing) {
      if (JSON.stringify(existing.cart_json) !== JSON.stringify(lines)) {
        throw new ApiError(409, 'Esta solicitação já foi usada com outra sacola.');
      }
      return json(checkoutView(existing), 200, withCookies({}, user.cookies));
    }
    if ((await store.countCheckouts(user.id)) >= 20) {
      throw new ApiError(429, 'Limite de pedidos em aberto desta conta atingido. Fale com a loja no WhatsApp.');
    }
    const created = Date.now();
    const row = await store.insertCheckout({
      id: crypto.randomUUID(),
      account_id: user.id,
      owner_hash: user.id,
      request_key: data.requestKey,
      cart_json: lines,
      subtotal: lines.reduce((n, p) => n + p.total, 0),
      shipping: 0,
      status: 'draft',
      created_at: created,
      expires_at: created + 30 * 86400000
    });
    return json(checkoutView(row), 201, withCookies({}, user.cookies));
  } catch (error) {
    return errorJson(error);
  }
}
