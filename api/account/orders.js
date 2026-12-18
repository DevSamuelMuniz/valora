import { json, requireAccount, checkoutView, errorJson, store } from '../_utils.js';
import { withCookies } from '../_supabase.js';

export default async function handler(request) {
  try {
    const user = await requireAccount(request);
    const rows = await store.checkouts(user.id);
    return json({
      orders: rows.map((row) => ({ ...checkoutView(row), createdAt: Number(row.created_at), tracking: null }))
    }, 200, withCookies({}, user.cookies));
  } catch (error) {
    return errorJson(error);
  }
}
