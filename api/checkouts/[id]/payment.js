import {
  json, body, session, mutation, requireAccount, owned, checkoutView,
  errorJson, ApiError, store, routeParam,
  normalizeOrderDetails, orderDetailsPatch, ORDER_RETENTION_MS
} from '../../_utils.js';
import { withCookies, siteUrl } from '../../_supabase.js';
import { notifyNewOrder, whatsappSettings } from '../../_whatsapp.js';
import { createCharge, whatsappUrl, asaasConfig } from '../../_asaas.js';

/**
 * Finaliza o pedido gravando cliente + endereço completo no checkout.
 *
 * - WhatsApp: grava, marca o pedido como "pending" (aguardando confirmação
 *   da loja) e devolve o link wa.me com itens/total/dados de entrega.
 * - Pix/cartão (Asaas): grava os dados antes de cobrar; sem ASAAS_API_KEY
 *   retorna 503 amigável e o checkout continua em aberto (draft), com os
 *   dados salvos, para a cliente finalizar pelo WhatsApp ou tentar depois.
 *   Com a cobrança criada, o pedido vira "pending" até o webhook confirmar.
 */
export async function fetch(request, { params = {} } = {}) {
  try {
    mutation(request, session(request));
    const user = await requireAccount(request);
    const row = await owned(routeParam(request, params, 'id', 'checkouts'), user.id);
    const data = await body(request);
    if (!['pix', 'card', 'whatsapp'].includes(data.method)) {
      throw new ApiError(422, 'Escolha Pix, cartão ou WhatsApp.');
    }
    if (!row.shipping_id) throw new ApiError(422, 'Selecione uma opção de entrega.');

    // Pedido já finalizado: WhatsApp é idempotente (devolve o link de novo);
    // Pix/cartão não gera cobrança duplicada.
    if (row.status !== 'draft') {
      if (data.method === 'whatsapp' && row.payment_method === 'whatsapp') {
        const url = whatsappUrl(asaasConfig().whatsapp, checkoutView(row));
        if (url) return json({ method: 'whatsapp', url, order: checkoutView(row) }, 200, withCookies({}, user.cookies));
      }
      throw new ApiError(409, 'Este pedido já foi registrado. Acompanhe em Meus pedidos ou fale com a loja no WhatsApp.');
    }

    const details = normalizeOrderDetails(data);
    if (data.method !== 'whatsapp' && ![11,14].includes(details.customer.cpfCnpj.length)) throw new ApiError(422,'Informe CPF ou CNPJ válido para gerar Pix/cartão.');

    // Grava nome/e-mail/celular/endereço antes de qualquer cobrança:
    // mesmo se o pagamento falhar, a loja fica com os dados do pedido.
    let saved;
    try {
      saved = await store.updateCheckout(user.id, row.id, orderDetailsPatch(details));
    } catch {
      throw new ApiError(503, 'Não foi possível registrar seus dados agora. Tente novamente em instantes.', 'order_save_failed');
    }
    if (!saved) throw new ApiError(409, 'Este pedido já foi registrado. Acompanhe em Meus pedidos.');
    const order = checkoutView(saved);

    if (data.method === 'whatsapp') {
      const settings = await whatsappSettings();
      const url = whatsappUrl(settings.storePhone, order);
      if (!url) throw new ApiError(503, 'O WhatsApp da loja está indisponível agora. Seus dados ficaram salvos; tente novamente em instantes.');
      const finalized = await store.updateCheckout(user.id, row.id, {
        status: 'pending',
        tracking_token: crypto.randomUUID(),
        payment_method: 'whatsapp',
        payment_status: 'pending',
        finalized_at: Date.now(),
        expires_at: Date.now() + ORDER_RETENTION_MS
      });
      if (finalized) await notifyNewOrder(finalized, siteUrl(request));
      return json(
        { method: 'whatsapp', url, order: checkoutView(finalized || { ...saved, status: 'pending', payment_method: 'whatsapp' }) },
        200, withCookies({}, user.cookies)
      );
    }

    if (!asaasConfig().key) {
      throw new ApiError(
        503,
        'O pagamento online ainda não está disponível. Seu pedido ficou salvo com seus dados — finalize pelo WhatsApp ou tente novamente em instantes.',
        'payment_not_configured'
      );
    }

    const charge = await createCharge({ order, customer: details.customer, method: data.method });
    let finalized = null;
    try {
      finalized = await store.updateCheckout(user.id, row.id, {
        status: 'pending',
        tracking_token: crypto.randomUUID(),
        payment_provider: 'asaas',
        payment_id: charge.paymentId,
        payment_method: data.method,
        payment_status: charge.status,
        finalized_at: Date.now(),
        expires_at: Date.now() + ORDER_RETENTION_MS
      });
    } catch { /* cobrança criada: não quebra a cliente; webhook/admin conferem */ }
    if (finalized) await notifyNewOrder(finalized, siteUrl(request));
    return json(
      { method: data.method, ...charge, order: checkoutView(finalized || { ...saved, status: 'pending', payment_method: data.method, payment_status: charge.status }) },
      201, withCookies({}, user.cookies)
    );
  } catch (error) {
    return errorJson(error);
  }
}
