import { json, body, session, mutation, requireAccount, owned, checkoutView, errorJson, ApiError, store } from '../../_utils.js';
import { withCookies } from '../../_supabase.js';

export default async function handler(request, { params = {} } = {}) {
  try {
    mutation(request, session(request));
    const user = await requireAccount(request);
    const row = await owned(params.id, user.id);
    const data = await body(request);
    if (data.demo !== true || data.acknowledged !== true) throw new ApiError(422, 'Confirme que este pedido é uma demonstração.');
    if (!row.shipping_id) throw new ApiError(422, 'Selecione uma opção de entrega.');
    const updated = await store.updateCheckout(user.id, row.id, { status: 'demo_completed' });
    return json(checkoutView(updated || row), 200, withCookies({}, user.cookies));
  } catch (error) {
    return errorJson(error);
  }
}
