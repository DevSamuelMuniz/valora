/**
 * POST /api/checkouts/:id/complete
 * Conclui a demonstração do checkout (sem pagamento real).
 */

import { json, body, session, mutation, requireAccount, owned, checkoutView, SECURITY, ApiError } from '../../_utils.js';
import { db } from '../../../db.js';

export default async function handler(request, { params = {} }) {
  try {
    const sess = await session(request);
    mutation(request, sess);
    const user = await requireAccount(request);
    sess.owner = user.id;
    const row = await owned(db, params.id, sess.owner);
    const data = await body(request);
    if (data.demo !== true || data.acknowledged !== true) throw new ApiError(422, 'Confirme que este pedido é uma demonstração.');
    if (!row.shipping_id) throw new ApiError(422, 'Selecione uma opção de entrega.');
    await db.prepare("UPDATE checkouts SET status = 'demo_completed' WHERE id = ? AND owner_hash = ? AND status = 'draft'").bind(row.id, sess.owner).run();
    return json(checkoutView(await owned(db, row.id, sess.owner)));
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
