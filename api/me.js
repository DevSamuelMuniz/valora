import { json, errorJson, accountState, store, legacyAccountId } from './_utils.js';
import { currentIdentity, withCookies, supabaseConfig } from './_supabase.js';
import { adminFetch, resolveRole } from './_admin.js';
import { catalogOrFallback } from './_catalog.js';
import { sessionFetch } from './_session.js';
import { myDataFetch } from './_mydata.js';

/**
 * /api/me — identidade da conta.
 * ?section=admin   -> painel admin (rewrite /api/admin)
 * ?section=catalog -> catálogo público do banco (rewrite /api/catalog)
 * Consolidado para não estourar o limite de 12 funções do Hobby.
 */
export async function fetch(request) {
  const section = new URL(request.url).searchParams.get('section');
  if (section === 'admin') return adminFetch(request);
  if (section === 'session') return sessionFetch(request);
  if (section === 'my-data') return myDataFetch(request);
  if (section === 'catalog') {
    try {
      const catalog = await catalogOrFallback();
      return json({
        source: catalog.source,
        categories: catalog.categories.map((c) => c.name),
        products: catalog.products
      });
    } catch (error) {
      return errorJson(error);
    }
  }
  try {
    if (!supabaseConfig().configured) return json({ authenticated: false, authConfigured: false });
    const { user, cookies } = await currentIdentity(request);
    if (!user) return json({ authenticated: false, authConfigured: true }, 200, withCookies({}, cookies));
    await store.upsertProfile(user, await legacyAccountId(request));
    const role = await resolveRole(user);
    const admin = role === 'admin';
    return json(
      { authenticated: true, authConfigured: true, user: { ...user, isAdmin: admin, role }, isAdmin: admin, role, ...(await accountState(user)) },
      200,
      withCookies({}, cookies)
    );
  } catch (error) {
    return errorJson(error);
  }
}
