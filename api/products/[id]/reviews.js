import { json, body, session, mutation, findProduct, errorJson, ApiError, hash, store } from '../../_utils.js';

export default async function handler(request, { params = {} } = {}) {
  try {
    const id = params.id;
    if (!findProduct(id)) throw new ApiError(404, 'Produto não encontrado.');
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
