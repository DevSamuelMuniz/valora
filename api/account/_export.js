import { json, requireAccount, accountState, checkoutView, errorJson, store } from '../_utils.js';
import { withCookies } from '../_supabase.js';

export default async function handler(request) {
  try {
    const user = await requireAccount(request);
    const rows = await store.checkouts(user.id);
    return json(
      { user: { email: user.email, name: user.name }, ...(await accountState(user)), orders: rows.map(checkoutView) },
      200,
      withCookies({}, user.cookies)
    );
  } catch (error) {
    return errorJson(error);
  }
}
