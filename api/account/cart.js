/**
 * PATCH /api/account/cart
 * Atualiza item da sacola da conta.
 */

import { json, body, session, mutation, requireAccount, accountState, findProduct, SECURITY, ApiError } from '../_utils.js';
import { db } from '../../db.js';

export default async function handler(request) {
  try {
    const sess = await session(request);
    mutation(request, sess);
    const user = await requireAccount(request);
    const data = await body(request);
    if (!findProduct(data.id) || !Number.isInteger(data.quantity) || data.quantity < 0 || data.quantity > 10) {
      throw new ApiError(422, 'Produto ou quantidade inválidos.');
    }
    if (data.quantity === 0) {
      await db.prepare('DELETE FROM account_cart WHERE account_id = ? AND product_id = ?').bind(user.id, data.id).run();
    } else {
      await db.prepare('INSERT INTO account_cart (account_id, product_id, quantity) VALUES (?, ?, ?) ON CONFLICT(account_id, product_id) DO UPDATE SET quantity = excluded.quantity').bind(user.id, data.id, data.quantity).run();
    }
    return json(await accountState(user));
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
