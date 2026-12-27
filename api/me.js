import { json, errorJson, accountState, store, legacyAccountId } from './_utils.js';
import { currentIdentity, withCookies, supabaseConfig, dbRequest } from './_supabase.js';
import { checkoutView } from './_utils.js';
import { whatsappSettings, orderCode } from './_whatsapp.js';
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
  if (section === 'tracking') {
    // Acompanhamento público pelo token do pedido (link enviado no
    // WhatsApp): sem login, sem expor endereço/e-mail/telefone.
    try {
      const token = new URL(request.url).searchParams.get('token') || '';
      if (!/^[0-9a-f-]{36}$/i.test(token)) return json({ error: 'Pedido não encontrado.' }, 404);
      const rows = await dbRequest(
        `checkouts?tracking_token=eq.${encodeURIComponent(token)}&select=*&limit=1`);
      const row = rows?.[0];
      if (!row || row.status === 'draft') return json({ error: 'Pedido não encontrado.' }, 404);
      const view = checkoutView(row);
      const settings = await whatsappSettings();
      return json({
        code: orderCode(row.id),
        firstName: String(row.customer_name || '').trim().split(/\s+/)[0] || '',
        items: view.items, subtotal: view.subtotal, shipping: view.shipping,
        total: view.total, shippingLabel: view.shippingLabel,
        shippingEta: view.shippingEta, paymentMethod: view.paymentMethod,
        status: view.status, progress: view.progress,
        storeWhatsapp: settings.storePhone
      });
    } catch {
      // Migração ainda não rodada ou banco fora: link inválido para a cliente.
      return json({ error: 'Pedido não encontrado.' }, 404);
    }
  }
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
