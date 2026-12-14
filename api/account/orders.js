/**
 * GET /api/account/orders
 * Pedidos/checkouts da conta.
 */

import { json, session, mutation, requireAccount, accountState, checkoutView, SECURITY, ApiError } from '../_utils.js';
import { db } from '../../db.js';

export default async function handler(request) {
  try {
    const sess = await session(request);
    mutation(request, sess);
    const user = await requireAccount(request);
    const { results } = await db.prepare('SELECT * FROM checkouts WHERE account_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 100').bind(user.id, Date.now()).all();
    return json({
      orders: (results || []).map((r) => ({ ...checkoutView(r), createdAt: r.created_at, tracking: null }))
    });
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
