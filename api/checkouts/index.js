/**
 * POST /api/checkouts
 * Cria checkout simulado a partir dos itens da sacola.
 */

import { json, body, session, mutation, requireAccount, findProduct, priceCart, checkoutView, owned, SECURITY, ApiError } from '../_utils.js';
import { db } from '../../db.js';

export default async function handler(request) {
  try {
    const sess = await session(request);
    mutation(request, sess);
    const user = await requireAccount(request);
    sess.owner = user.id;
    const data = await body(request);
    if (!UUID.test(data.requestKey || '')) throw new ApiError(422, 'Identificação da solicitação inválida.');
    let lines;
    try { lines = priceCart(data.items); } catch (e) { throw new ApiError(422, e.message); }
    const existing = await db.prepare('SELECT * FROM checkouts WHERE owner_hash = ? AND request_key = ?').bind(sess.owner, data.requestKey).first();
    if (existing) {
      if (existing.cart_json !== JSON.stringify(lines)) throw new ApiError(409, 'Esta solicitação já foi usada com outra sacola.');
      return json(checkoutView(existing));
    }
    const count = await db.prepare('SELECT COUNT(*) AS n FROM checkouts WHERE owner_hash = ?').bind(sess.owner).first();
    if (count.n >= 20) throw new ApiError(429, 'Limite de simulações desta sessão atingido.');
    const id = crypto.randomUUID();
    const subtotal = lines.reduce((n, p) => n + p.total, 0);
    const created = Date.now();
    const expires = created + 30 * 86400000;
    try {
      await db.prepare('INSERT INTO checkouts (id, owner_hash, request_key, cart_json, subtotal, created_at, expires_at, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(id, sess.owner, data.requestKey, JSON.stringify(lines), subtotal, created, expires, sess.owner).run();
    } catch (e) {
      const concurrent = await db.prepare('SELECT * FROM checkouts WHERE owner_hash = ? AND request_key = ?').bind(sess.owner, data.requestKey).first();
      if (!concurrent) throw e;
      if (concurrent.cart_json !== JSON.stringify(lines)) throw new ApiError(409, 'Esta solicitação já foi usada com outra sacola.');
      return json(checkoutView(concurrent));
    }
    return json(checkoutView(await owned(db, id, sess.owner)), 201);
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
