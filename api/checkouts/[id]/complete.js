import {
  json, body, session, mutation, requireAccount, owned, checkoutView,
  errorJson, ApiError, store, routeParam,
  normalizeOrderDetails, orderDetailsPatch, ORDER_RETENTION_MS
} from '../../_utils.js';
import { withCookies, siteUrl } from '../../_supabase.js';
import { notifyNewOrder } from '../../_whatsapp.js';

/**
 * Registra o pedido (cliente + endereço completo) como "pending",
 * aguardando confirmação da loja. O fluxo principal da loja é
 * /payment (Pix/cartão via Asaas ou WhatsApp); este endpoint mantém a
 * finalização genérica do pedido.
 */
export async function fetch(request, { params = {} } = {}) {
  try {
    mutation(request, session(request));
    const user = await requireAccount(request);
    const row = await owned(routeParam(request, params, 'id', 'checkouts'), user.id);
    const data = await body(request);
    if (data.acknowledged !== true) throw new ApiError(422, 'Confirme seus dados para finalizar o pedido.');
    if (!row.shipping_id) throw new ApiError(422, 'Selecione uma opção de entrega.');
    if (row.status !== 'draft') throw new ApiError(409, 'Este pedido já foi registrado. Acompanhe em Meus pedidos.');
    const details = normalizeOrderDetails(data);
    const updated = await store.updateCheckout(user.id, row.id, {
      ...orderDetailsPatch(details),
      status: 'pending',
      tracking_token: crypto.randomUUID(),
      payment_status: 'pending',
      finalized_at: Date.now(),
      expires_at: Date.now() + ORDER_RETENTION_MS
    });
    if (!updated) throw new ApiError(409, 'Este pedido já foi registrado. Acompanhe em Meus pedidos.');
    await notifyNewOrder(updated, siteUrl(request));
    return json(checkoutView(updated), 200, withCookies({}, user.cookies));
  } catch (error) {
    return errorJson(error);
  }
}
