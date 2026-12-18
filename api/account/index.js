import { json, session, mutation, requireAccount, errorJson, ApiError, store } from '../_utils.js';
import { withCookies, clearSessionCookies, authRequest, currentIdentity } from '../_supabase.js';

/** Apaga os dados da loja (perfil, sacola, favoritos, pedidos) e encerra a sessão. */
export default async function handler(request) {
  try {
    if (request.method !== 'DELETE') throw new ApiError(405, 'Método não permitido.');
    mutation(request, session(request));
    const user = await requireAccount(request);
    await store.deleteAccountData(user.id);
    const { accessToken } = await currentIdentity(request);
    if (accessToken) await authRequest('/logout?scope=local', { method: 'POST', accessToken }).catch(() => null);
    return json({ deleted: true }, 200, withCookies({}, clearSessionCookies()));
  } catch (error) {
    return errorJson(error);
  }
}
