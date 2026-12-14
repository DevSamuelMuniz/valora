/**
 * GET /api/me
 * Identidade do usuário (autenticação via ChatGPT/OAI headers).
 */

import { json, identity, requireAccount, accountState, SECURITY, ApiError } from './_utils.js';

export default async function handler(request) {
  try {
    const user = await identity(request);
    if (!user) return json({ authenticated: false });
    await requireAccount(request);
    return json({ authenticated: true, user: { id: user.id, email: user.email }, ...(await accountState(user)) });
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}
