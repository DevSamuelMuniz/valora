/**
 * GET /api/session
 * Cria ou recupera a sessão de compra (cookie __Host-valora).
 */

import { json, body, session, setSessionCookie, SECURITY, ApiError } from './_utils.js';
import { db } from '../db.js';

export default async function handler(request) {
  try {
    let sess;
    try {
      sess = await session(request);
    } catch (e) {
      if (e.status !== 401) throw e;
    }

    if (sess) {
      return json({ csrf: sess.csrf, expiresAt: sess.expires_at, demo: true });
    }

    const token = crypto.randomUUID();
    const csrf = crypto.randomUUID();
    const expires = Date.now() + SESSION_SECONDS * 1000;

    await db.batch([
      db.prepare('DELETE FROM sessions WHERE id_hash IN (SELECT id_hash FROM sessions WHERE expires_at <= ? LIMIT 100)').bind(Date.now()),
      db.prepare('DELETE FROM checkouts WHERE id IN (SELECT id FROM checkouts WHERE expires_at <= ? LIMIT 100)').bind(Date.now()),
      db.prepare("DELETE FROM reviews WHERE id IN (SELECT id FROM reviews WHERE status = 'pending' AND created_at <= ? LIMIT 100)").bind(Date.now() - 30 * 86400000),
      db.prepare('INSERT INTO sessions (id_hash, csrf, expires_at) VALUES (?, ?, ?)').bind(await hash(token), csrf, expires)
    ]);

    const headers = new Headers({ ...SECURITY, 'Content-Type': 'application/json; charset=utf-8' });
    headers.set('Set-Cookie', `__Host-valora=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}`);
    return json({ csrf, expiresAt: expires, demo: true }, 200, Object.fromEntries(headers));
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
