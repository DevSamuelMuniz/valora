import { json, body, session, mutation, requireAccount, owned, checkoutView, errorJson, ApiError, store, routeParam } from '../../_utils.js';
import { withCookies } from '../../_supabase.js';
import { shippingQuote, onlyDigits } from '../../_shipping.js';

export async function fetch(request, { params = {} } = {}) {
  try {
    mutation(request, session(request));
    const user = await requireAccount(request);
    const row = await owned(routeParam(request, params, 'id', 'checkouts'), user.id);
    if (row.status !== 'draft') throw new ApiError(409, 'Este pedido já foi registrado e a entrega não pode mais ser alterada.');
    const data = await body(request);
    const cep = onlyDigits(data.cep);
    const city = typeof data.city === 'string' ? data.city.slice(0, 80) : '';
    const state = typeof data.state === 'string' ? data.state.slice(0, 2).toUpperCase() : '';
    if (!/^\d{8}$/.test(cep)) throw new ApiError(422, 'Informe o CEP de entrega para calcular o frete.');
    const items = Array.isArray(row.cart_json) ? row.cart_json : [];
    // Preço sempre recalculado no servidor: motoboy pela zona, transportadora por nova cotação.
    const quote = await shippingQuote({
      cep, city, state,
      subtotalCents: row.subtotal || 0,
      itemCount: items.reduce((n, i) => n + (i.quantity || 1), 0)
    });
    const option = quote.options.find((o) => o.id === data.shippingId);
    if (!option) throw new ApiError(422, 'Selecione uma entrega válida para esta cidade/CEP.');
    const patch = {
      shipping_id: option.id, shipping: option.price,
      shipping_method: option.method, shipping_label: option.label,
      shipping_city: city || option.city || '', shipping_state: state || option.state || '',
      shipping_cep: cep, shipping_eta: option.eta || option.days || ''
    };
    let updated;
    try {
      updated = await store.updateCheckout(user.id, row.id, patch);
    } catch {
      // Migração de frete ainda não rodada: salva o essencial sem quebrar o checkout.
      updated = await store.updateCheckout(user.id, row.id, {
        shipping_id: patch.shipping_id, shipping: patch.shipping
      });
      if (updated) Object.assign(updated, patch);
    }
    return json(checkoutView(updated || { ...row, ...patch }), 200, withCookies({}, user.cookies));
  } catch (error) {
    return errorJson(error);
  }
}
