import { json, body, session, mutation, errorJson, ApiError, hash, store, routeParam } from '../../_utils.js';
import { findCatalogProduct } from '../../_catalog.js';
import { dbRequest } from '../../_supabase.js';

export async function fetch(request, { params = {} } = {}) {
  try {
    const id = routeParam(request, params, 'id', 'products');
    if (!(await findCatalogProduct(id))) throw new ApiError(404, 'Produto não encontrado.');
    if (request.method === 'GET') {
      const rows = await dbRequest(
        `reviews?product_id=eq.${encodeURIComponent(id)}&status=eq.approved&select=rating,comment,created_at&order=created_at.desc&limit=50`
      ).catch(() => []);
      return json({ reviews: rows || [] });
    }
    const sess = session(request);
    mutation(request, sess);
    const data = await body(request);
    if (!Number.isInteger(data.rating) || data.rating < 1 || data.rating > 5 ||
        typeof data.comment !== 'string' || data.comment.trim().length < 10 || data.comment.length > 1000) {
      throw new ApiError(422, 'Escolha de 1 a 5 estrelas e escreva entre 10 e 1.000 caracteres.');
    }
    const ownerHash = await hash(`valora-review:${sess.csrf}`);
    if (await store.reviewExists(ownerHash, id)) {
      throw new ApiError(409, 'Você já enviou uma avaliação para este produto nesta sessão.');
    }
    await store.insertReview({
      id: crypto.randomUUID(),
      owner_hash: ownerHash,
      product_id: id,
      rating: data.rating,
      comment: data.comment.trim(),
      status: 'pending',
      created_at: Date.now()
    });
    return json({ message: 'Avaliação recebida para moderação. Ela não foi publicada.', status: 'pending' }, 201);
  } catch (error) {
    return errorJson(error);
  }
}
