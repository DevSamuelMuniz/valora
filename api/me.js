import { json, errorJson, accountState, store, legacyAccountId } from './_utils.js';
import { currentIdentity, withCookies, supabaseConfig } from './_supabase.js';

export default async function handler(request) {
  try {
    if (!supabaseConfig().configured) return json({ authenticated: false, authConfigured: false });
    const { user, cookies } = await currentIdentity(request);
    if (!user) return json({ authenticated: false, authConfigured: true }, 200, withCookies({}, cookies));
    await store.upsertProfile(user, await legacyAccountId(request));
    return json(
      { authenticated: true, authConfigured: true, user, ...(await accountState(user)) },
      200,
      withCookies({}, cookies)
    );
  } catch (error) {
    return errorJson(error);
  }
}
