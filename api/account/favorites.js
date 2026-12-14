/**
 * PATCH /api/account/favorites
 * Adiciona/remove produto dos favoritos da conta.
 */

import { json, body, session, mutation, requireAccount, accountState, findProduct, SECURITY, ApiError } from '../_utils.js';
import { db } from '../../db.js';

export default async function handler(request) {
  try {
    const sess = await session(request);
    mutation(request, sess);
    const user = await requireAccount(request);
    const data = await body(request);
    if (!findProduct(data.id) || typeof data.saved !== 'boolean') throw new ApiError(422, 'Favorito inválido.');
    if (data.saved) {
      await db.prepare('INSERT OR IGNORE INTO account_favorites (account_id, product_id) VALUES (?, ?)').bind(user.id, data.id).run();
    } else {
      await db.prepare('DELETE FROM account_favorites WHERE account_id = ? AND product_id = ?').bind(user.id, data.id).run();
    }
    return json(await accountState(user));
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
