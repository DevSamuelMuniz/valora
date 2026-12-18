import { json, session, mutation, errorJson, ApiError, hash, store, CSRF_COOKIE } from './_utils.js';

/** Apaga avaliações da sessão anônima atual e limpa o cookie CSRF. */
export default async function handler(request) {
  try {
    if (request.method !== 'DELETE') throw new ApiError(405, 'Método não permitido.');
    const sess = session(request);
    mutation(request, sess);
    await store.deleteReviews(await hash(`valora-review:${sess.csrf}`));
    const headers = new Headers();
    headers.append('Set-Cookie', `${CSRF_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`);
    return json({ deleted: true }, 200, headers);
  } catch (error) {
    return errorJson(error);
  }
}
