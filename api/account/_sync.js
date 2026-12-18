import { json, body, session, mutation, requireAccount, accountState, products, errorJson, ApiError, UUID, store } from '../_utils.js';
import { withCookies } from '../_supabase.js';
import { priceCartDynamic, findCatalogProduct } from '../_catalog.js';

/**
 * Migração do navegador para a conta: sacola e favoritos de visitante são
 * combinados com os da conta (maior quantidade vence, sem duplicar em retry).
 */
export async function fetch(request) {
  try {
    mutation(request, session(request));
    const user = await requireAccount(request);
    const data = await body(request);
    if (!UUID.test(data.importId || '')) throw new ApiError(422, 'Identificação de sincronização inválida.');
    if (!Array.isArray(data.cart) || data.cart.length > 100 ||
        !Array.isArray(data.favorites) || data.favorites.length > 100) {
      throw new ApiError(422, 'Itens inválidos para sincronizar.');
    }
    let lines = [];
    if (data.cart.length) {
      try { lines = await priceCartDynamic(data.cart); } catch (e) { throw new ApiError(422, e.message); }
    }
    const favoriteChecks = await Promise.all(data.favorites.map((id) => findCatalogProduct(id)));
    if (favoriteChecks.some((p) => !p) || new Set(data.favorites).size !== data.favorites.length) {
      throw new ApiError(422, 'Favoritos inválidos.');
    }
    if (!(await store.importSeen(user.id, data.importId))) {
      const current = await accountState(user);
      const currentQty = Object.fromEntries(current.cart.map((item) => [item.id, item.quantity]));
      for (const line of lines) {
        await store.setCartItem(user.id, line.id, Math.max(currentQty[line.id] || 0, line.quantity));
      }
      for (const id of data.favorites) await store.setFavorite(user.id, id, true);
      await store.markImport(user.id, data.importId);
    }
    return json(await accountState(user), 200, withCookies({}, user.cookies));
  } catch (error) {
    return errorJson(error);
  }
}
