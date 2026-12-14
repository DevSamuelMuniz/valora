/**
 * POST /api/checkouts/:id/payment
 * Pagamento não configurado (demo).
 */

import { json, session, mutation, requireAccount, owned, SECURITY, ApiError } from '../../_utils.js';
import { db } from '../../../db.js';

export default async function handler(request, { params = {} }) {
  try {
    const sess = await session(request);
    mutation(request, sess);
    const user = await requireAccount(request);
    sess.owner = user.id;
    await owned(db, params.id, sess.owner);
    throw new ApiError(503, 'O provedor de pagamento ainda não foi configurado. Nenhuma cobrança foi criada.');
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
