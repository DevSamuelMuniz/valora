/**
 * POST /api/products/:id/reviews
 * Enviar avaliação (pendente, moderação).
 */

import { json, body, session, mutation, findProduct, SECURITY, ApiError } from '../../_utils.js';
import { db } from '../../../db.js';

export default async function handler(request, { params = {} }) {
  try {
    const id = params.id;
    if (!findProduct(id)) throw new ApiError(404, 'Produto não encontrado.');
    const sess = await session(request);
    mutation(request, sess);
    const data = await body(request);
    if (!Number.isInteger(data.rating) || data.rating < 1 || data.rating > 5 || typeof data.comment !== 'string' || data.comment.trim().length < 10 || data.comment.length > 1000) {
      throw new ApiError(422, 'Escolha de 1 a 5 estrelas e escreva entre 10 e 1.000 caracteres.');
    }
    const existing = await db.prepare('SELECT id FROM reviews WHERE owner_hash = ? AND product_id = ?').bind(sess.owner, id).first();
    if (existing) throw new ApiError(409, 'Você já enviou uma avaliação para este produto nesta sessão.');
    await db.prepare('INSERT INTO reviews (id, owner_hash, product_id, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(crypto.randomUUID(), sess.owner, id, data.rating, data.comment.trim(), Date.now()).run();
    return json({ message: 'Avaliação recebida para moderação. Ela não foi publicada.', status: 'pending' }, 201);
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
