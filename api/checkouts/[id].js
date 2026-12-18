import { json, requireAccount, owned, checkoutView, errorJson, routeParam } from '../_utils.js';
import { withCookies } from '../_supabase.js';

export async function fetch(request, { params = {} } = {}) {
  try {
    const user = await requireAccount(request);
    const row = await owned(routeParam(request, params, 'id', 'checkouts'), user.id);
    return json(checkoutView(row), 200, withCookies({}, user.cookies));
  } catch (error) {
    return errorJson(error);
  }
}
