import { json, session, mutation, requireAccount, errorJson, ApiError, store } from '../_utils.js';
import { withCookies, clearSessionCookies, authRequest, currentIdentity } from '../_supabase.js';
import { fetch as cart } from './_cart.js';
import { fetch as exportAccount } from './_export.js';
import { fetch as favorites } from './_favorites.js';
import { fetch as orders } from './_orders.js';
import { fetch as sync } from './_sync.js';

const sections = { cart, export: exportAccount, favorites, orders, sync };

/**
 * Função única de conta (limite de 12 funções do plano Hobby).
 * As rotas /api/account/<section> são reescritas para ?section=<section>
 * no vercel.json; sem section, apaga os dados da loja e encerra a sessão.
 */
export async function fetch(request) {
  const section = new URL(request.url).searchParams.get('section');
  if (section) {
    const target = sections[section];
    if (!target) return errorJson(new ApiError(404, 'Recurso não encontrado.'));
    return target(request);
  }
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
