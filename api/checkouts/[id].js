/**
 * GET /api/checkouts/:id
 * Detalhes de um checkout.
 */

import { json, session, mutation, requireAccount, owned, checkoutView, SECURITY, ApiError } from '../_utils.js';
import { db } from '../../db.js';

export default async function handler(request, { params = {} }) {
  try {
    const sess = await session(request);
    mutation(request, sess);
    const user = await requireAccount(request);
    sess.owner = user.id;
    const row = await owned(db, params.id, sess.owner);
    return json(checkoutView(row));
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
