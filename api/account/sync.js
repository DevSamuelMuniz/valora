/**
 * GET /api/account/sync (POST)
 * Sincroniza sacola e favoritos do navegador com a conta.
 */

import { json, body, session, mutation, requireAccount, accountState, findProduct, priceCart, products, SECURITY, ApiError } from '../_utils.js';
import { db } from '../../db.js';

export default async function handler(request) {
  try {
    const sess = await session(request);
    mutation(request, sess);
    const user = await requireAccount(request);
    const data = await body(request);
    if (!UUID.test(data.importId || '')) throw new ApiError(422, 'Identificação de sincronização inválida.');
    if (!Array.isArray(data.cart) || data.cart.length > products.length || !Array.isArray(data.favorites) || data.favorites.length > products.length) {
      throw new ApiError(422, 'Itens inválidos para sincronizar.');
    }
    let lines = [];
    if (data.cart.length) {
      try { lines = priceCart(data.cart); } catch (e) { throw new ApiError(422, e.message); }
    }
    if (data.favorites.some((id) => !findProduct(id)) || new Set(data.favorites).size !== data.favorites.length) {
      throw new ApiError(422, 'Favoritos inválidos.');
    }
    const missing = 'NOT EXISTS (SELECT 1 FROM account_imports WHERE account_id = ? AND import_id = ?)';
    const queries = lines.map((p) =>
      db.prepare(`INSERT INTO account_cart (account_id, product_id, quantity) SELECT ?, ?, ? WHERE ${missing} ON CONFLICT(account_id, product_id) DO UPDATE SET quantity = MAX(account_cart.quantity, excluded.quantity)`).bind(user.id, p.id, p.quantity, user.id, data.importId)
    );
    queries.push(...data.favorites.map((id) => db.prepare(`INSERT OR IGNORE INTO account_favorites (account_id, product_id) SELECT ?, ? WHERE ${missing}`).bind(user.id, id, user.id, data.importId)));
    queries.push(db.prepare('INSERT OR IGNORE INTO account_imports (account_id, import_id, created_at) VALUES (?, ?, ?)').bind(user.id, data.importId, Date.now()));
    await db.batch(queries);
    return json(await accountState(user));
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
