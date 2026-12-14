/**
 * GET /api/account/export
 * Exporta dados da conta (sacola, favoritos, pedidos).
 */

import { json, session, mutation, requireAccount, accountState, checkoutView, SECURITY, ApiError } from '../_utils.js';
import { db } from '../../db.js';

export default async function handler(request) {
  try {
    const sess = await session(request);
    mutation(request, sess);
    const user = await requireAccount(request);
    const { results } = await db.prepare('SELECT * FROM checkouts WHERE account_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 100').bind(user.id, Date.now()).all();
    return json({ ...(await accountState(user)), orders: (results || []).map(checkoutView) });
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
