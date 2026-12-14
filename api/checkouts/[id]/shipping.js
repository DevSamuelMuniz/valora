/**
 * PATCH /api/checkouts/:id/shipping
 * Define a opção de entrega do checkout.
 */

import { json, body, session, mutation, requireAccount, owned, checkoutView, shippingOptions, SECURITY, ApiError } from '../../_utils.js';
import { db } from '../../../db.js';

export default async function handler(request, { params = {} }) {
  try {
    const sess = await session(request);
    mutation(request, sess);
    const user = await requireAccount(request);
    sess.owner = user.id;
    const row = await owned(db, params.id, sess.owner);
    if (row.status !== 'draft') throw new ApiError(409, 'Esta demonstração já foi concluída.');
    const data = await body(request);
    const shipping = shippingOptions.find((s) => s.id === data.shippingId);
    if (!shipping) throw new ApiError(422, 'Selecione uma entrega válida.');
    await db.prepare("UPDATE checkouts SET shipping_id = ?, shipping = ? WHERE id = ? AND owner_hash = ? AND status = 'draft'").bind(shipping.id, shipping.price, row.id, sess.owner).run();
    return json(checkoutView(await owned(db, row.id, sess.owner)));
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
