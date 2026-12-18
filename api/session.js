import { json, errorJson, csrfCookieValue, CSRF_COOKIE, SESSION_SECONDS } from './_utils.js';

/** Sessão anônima de compra: cookie CSRF double-submit, sem estado no servidor. */
export default async function handler(request) {
  try {
    const existing = csrfCookieValue(request);
    const csrf = existing || crypto.randomUUID();
    const headers = new Headers();
    if (!existing) {
      headers.append('Set-Cookie', `${CSRF_COOKIE}=${csrf}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}`);
    }
    return json({ csrf, expiresAt: Date.now() + SESSION_SECONDS * 1000, demo: true }, 200, headers);
  } catch (error) {
    return errorJson(error);
  }
}
