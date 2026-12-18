import { json, body, session, mutation, requireAccount, owned, checkoutView, shippingOptions, errorJson, ApiError, store } from '../../_utils.js';
import { withCookies } from '../../_supabase.js';

export default async function handler(request, { params = {} } = {}) {
  try {
    mutation(request, session(request));
    const user = await requireAccount(request);
    const row = await owned(params.id, user.id);
    if (row.status !== 'draft') throw new ApiError(409, 'Esta demonstração já foi concluída.');
    const data = await body(request);
    const shipping = shippingOptions.find((s) => s.id === data.shippingId);
    if (!shipping) throw new ApiError(422, 'Selecione uma entrega válida.');
    const updated = await store.updateCheckout(user.id, row.id, { shipping_id: shipping.id, shipping: shipping.price });
    return json(checkoutView(updated || row), 200, withCookies({}, user.cookies));
  } catch (error) {
    return errorJson(error);
  }
}
