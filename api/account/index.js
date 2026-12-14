/**
 * DELETE /api/account
 * Apaga dados da conta (checkouts, importações, favoritos, sacola, conta).
 */

import { json, session, mutation, requireAccount, SECURITY, ApiError } from '../_utils.js';
import { db } from '../../db.js';

export default async function handler(request) {
  if (request.method !== 'DELETE') {
    return json({ error: 'Método não permitido.' }, 405);
  }
  try {
    const sess = await session(request);
    mutation(request, sess);
    const user = await requireAccount(request);
    await db.batch([
      db.prepare('DELETE FROM checkouts WHERE account_id = ?').bind(user.id),
      db.prepare('DELETE FROM account_imports WHERE account_id = ?').bind(user.id),
      db.prepare('DELETE FROM account_favorites WHERE account_id = ?').bind(user.id),
      db.prepare('DELETE FROM account_cart WHERE account_id = ?').bind(user.id),
      db.prepare('DELETE FROM accounts WHERE id = ?').bind(user.id)
    ]);
    return json({ deleted: true });
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
