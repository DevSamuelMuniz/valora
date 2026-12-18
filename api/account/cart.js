import { json, body, session, mutation, requireAccount, accountState, findProduct, errorJson, ApiError, store } from '../_utils.js';
import { withCookies } from '../_supabase.js';

export default async function handler(request) {
  try {
    mutation(request, session(request));
    const user = await requireAccount(request);
    const data = await body(request);
    if (!findProduct(data.id) || !Number.isInteger(data.quantity) || data.quantity < 0 || data.quantity > 10) {
      throw new ApiError(422, 'Produto ou quantidade inválidos.');
    }
    await store.setCartItem(user.id, data.id, data.quantity);
    return json(await accountState(user), 200, withCookies({}, user.cookies));
  } catch (error) {
    return errorJson(error);
  }
}
