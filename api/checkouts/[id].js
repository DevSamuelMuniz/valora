import { json, requireAccount, owned, checkoutView, errorJson } from '../_utils.js';
import { withCookies } from '../_supabase.js';

export default async function handler(request, { params = {} } = {}) {
  try {
    const user = await requireAccount(request);
    const row = await owned(params.id, user.id);
    return json(checkoutView(row), 200, withCookies({}, user.cookies));
  } catch (error) {
    return errorJson(error);
  }
}
