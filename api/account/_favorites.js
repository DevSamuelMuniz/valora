import { json, body, session, mutation, requireAccount, accountState, errorJson, ApiError, store } from '../_utils.js';
import { withCookies } from '../_supabase.js';
import { findCatalogProduct } from '../_catalog.js';

export async function fetch(request) {
  try {
    mutation(request, session(request));
    const user = await requireAccount(request);
    const data = await body(request);
    if (!(await findCatalogProduct(data.id)) || typeof data.saved !== 'boolean') throw new ApiError(422, 'Favorito inválido.');
    await store.setFavorite(user.id, data.id, data.saved);
    return json(await accountState(user), 200, withCookies({}, user.cookies));
  } catch (error) {
    return errorJson(error);
  }
}
