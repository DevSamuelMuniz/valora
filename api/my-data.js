/**
 * DELETE /api/my-data
 * Apaga dados da sessão atual (checkouts, avaliações, sessão) e limpa cookie.
 */

import { json, body, session, mutation, clearSessionCookie, SECURITY, ApiError } from './_utils.js';
import { db } from '../db.js';

export default async function handler(request) {
  if (request.method !== 'DELETE') {
    return json({ error: 'Método não permitido.' }, 405);
  }
  try {
    const sess = await session(request);
    mutation(request, sess);
    await db.batch([
      db.prepare('DELETE FROM checkouts WHERE owner_hash = ?').bind(sess.owner),
      db.prepare('DELETE FROM reviews WHERE owner_hash = ?').bind(sess.owner),
      db.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(sess.owner)
    ]);
    const headers = new Headers({ ...SECURITY, 'Content-Type': 'application/json; charset=utf-8' });
    clearSessionCookie(headers);
    return json({ deleted: true }, 200, Object.fromEntries(headers));
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
