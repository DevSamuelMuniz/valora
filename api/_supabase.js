/**
 * Supabase Auth + Postgres (PostgREST) — somente servidor.
 *
 * A chave secreta/service-role nunca vai para o navegador. O navegador fala
 * apenas com /api/*; os tokens do Supabase ficam em cookies HttpOnly.
 */

const ACCESS_COOKIE = '__Host-valora-access';
const REFRESH_COOKIE = '__Host-valora-refresh';
const REFRESH_MAX_AGE = 60 * 60 * 24 * 30; // 30 dias

export class AuthConfigError extends Error {
  constructor(message = 'A autenticação ainda não foi configurada neste ambiente.') {
    super(message);
    this.status = 503;
    this.code = 'auth_not_configured';
  }
}

export function supabaseConfig() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
  return { url, anonKey, serviceKey, configured: Boolean(url && anonKey), dbConfigured: Boolean(url && serviceKey) };
}

export function siteUrl(request) {
  const configured = (process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/+$/, '');
  if (configured) return configured;
  // Na Vercel, VERCEL_PROJECT_PRODUCTION_URL é o domínio de produção do projeto.
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return new URL(request.url).origin;
}

export function keyHeaders(key) {
  const headers = { apikey: key };
  // Chaves legadas (JWT) também vão como Bearer; as novas sb_* vão só no apikey.
  if (!key.startsWith('sb_')) headers.Authorization = `Bearer ${key}`;
  return headers;
}

async function supabaseFetch(path, { method = 'GET', key, accessToken, body, headers = {} } = {}) {
  const { url } = supabaseConfig();
  const finalHeaders = { ...keyHeaders(key), ...headers };
  if (accessToken) finalHeaders.Authorization = `Bearer ${accessToken}`;
  if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';
  const response = await fetch(`${url}${path}`, {
    method,
    headers: finalHeaders,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = { message: text }; }
  }
  return { ok: response.ok, status: response.status, data };
}

export function authErrorMessage(data, fallback) {
  const code = String(data?.error_code || data?.code || '');
  if (code === 'invalid_credentials') return 'E-mail ou senha incorretos.';
  if (code === 'email_not_confirmed') return 'Confirme seu e-mail pelo link que enviamos antes de entrar.';
  if (code === 'user_already_exists' || code === 'email_exists') return 'Este e-mail já tem conta. Entre ou recupere sua senha.';
  if (code === 'weak_password') return 'Escolha uma senha mais forte, com pelo menos 8 caracteres.';
  if (code === 'same_password') return 'A nova senha precisa ser diferente da atual.';
  if (code === 'otp_expired') return 'Este link expirou ou já foi usado. Solicite um novo link.';
  if (code.startsWith('over_') && code.endsWith('rate_limit')) return 'Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente de novo.';
  if (code === 'email_address_not_authorized') return 'O envio de e-mail ainda não está liberado para este endereço. Fale com a loja.';
  if (code === 'email_address_invalid' || code === 'validation_failed') return 'Informe um e-mail válido.';
  const raw = String(data?.msg || data?.message || data?.error_description || data?.error || '').toLowerCase();
  if (raw.includes('invalid login credentials')) return 'E-mail ou senha incorretos.';
  if (raw.includes('email not confirmed')) return 'Confirme seu e-mail pelo link que enviamos antes de entrar.';
  if (raw.includes('user already registered') || raw.includes('already been registered')) {
    return 'Este e-mail já tem conta. Entre ou recupere sua senha.';
  }
  if (raw.includes('password should be at least')) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (raw.includes('unable to validate email') || raw.includes('invalid email')) return 'Informe um e-mail válido.';
  if (raw.includes('rate limit') || raw.includes('too many')) return 'Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente de novo.';
  if (raw.includes('expired') || raw.includes('invalid') && raw.includes('token')) {
    return 'Este link expirou ou já foi usado. Solicite um novo link.';
  }
  return fallback;
}

function requireAuthConfig() {
  const config = supabaseConfig();
  if (!config.configured) throw new AuthConfigError();
  return config;
}

export async function authRequest(path, options = {}) {
  const { anonKey } = requireAuthConfig();
  return supabaseFetch(`/auth/v1${path}`, { key: anonKey, ...options });
}

/* ------------------------------------------------------------------ */
/* Cookies de sessão                                                   */
/* ------------------------------------------------------------------ */

export function parseCookies(request) {
  const out = {};
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0) out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

function cookie(name, value, maxAge) {
  return `${name}=${encodeURIComponent(value)}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

export function sessionCookies(session) {
  const cookies = [];
  if (session?.access_token) cookies.push(cookie(ACCESS_COOKIE, session.access_token, session.expires_in || 3600));
  if (session?.refresh_token) cookies.push(cookie(REFRESH_COOKIE, session.refresh_token, REFRESH_MAX_AGE));
  return cookies;
}

export function clearSessionCookies() {
  return [cookie(ACCESS_COOKIE, '', 0), cookie(REFRESH_COOKIE, '', 0)];
}

/** Anexa cookies (array) a um objeto de headers extra do json(). */
export function withCookies(extra, cookies) {
  if (!cookies?.length) return extra;
  // Headers aceita múltiplos Set-Cookie via append; json() espalha objetos,
  // então devolvemos um Headers pronto para ser mesclado pelo chamador.
  const headers = new Headers(extra);
  for (const value of cookies) headers.append('Set-Cookie', value);
  return headers;
}

export function userView(user) {
  if (!user?.id) return null;
  return {
    id: user.id,
    email: user.email || '',
    name: user.user_metadata?.full_name || user.user_metadata?.name || '',
    emailConfirmed: Boolean(user.email_confirmed_at || user.confirmed_at)
  };
}

async function fetchUser(accessToken) {
  const result = await authRequest('/user', { accessToken });
  return result.ok ? result.data : null;
}

async function refreshSession(refreshToken) {
  const result = await authRequest('/token?grant_type=refresh_token', {
    method: 'POST',
    body: { refresh_token: refreshToken }
  });
  return result.ok && result.data?.access_token ? result.data : null;
}

/**
 * Identidade atual a partir dos cookies HttpOnly.
 * Retorna { user, cookies } — cookies traz a sessão renovada quando o
 * access token expirou e o refresh funcionou (sessão persistente).
 */
export async function currentIdentity(request) {
  if (!supabaseConfig().configured) return { user: null, cookies: [] };
  const cookies = parseCookies(request);
  const accessToken = cookies[ACCESS_COOKIE];
  if (accessToken) {
    const user = await fetchUser(accessToken);
    if (user) return { user: userView(user), rawUser: user, accessToken, cookies: [] };
  }
  const refreshToken = cookies[REFRESH_COOKIE];
  if (refreshToken) {
    const session = await refreshSession(refreshToken);
    if (session) {
      const user = session.user || (await fetchUser(session.access_token));
      if (user) {
        return { user: userView(user), rawUser: user, accessToken: session.access_token, cookies: sessionCookies(session) };
      }
    }
    return { user: null, cookies: clearSessionCookies() };
  }
  return { user: null, cookies: [] };
}

/* ------------------------------------------------------------------ */
/* Postgres via PostgREST (service role, somente servidor)             */
/* ------------------------------------------------------------------ */

export async function dbRequest(path, { method = 'GET', body, prefer } = {}) {
  const { serviceKey, dbConfigured } = supabaseConfig();
  if (!dbConfigured) {
    throw new AuthConfigError('O banco de dados da conta ainda não foi configurado neste ambiente.');
  }
  const headers = {};
  if (prefer) headers.Prefer = prefer;
  const result = await supabaseFetch(`/rest/v1/${path}`, { method, key: serviceKey, body, headers });
  if (!result.ok) {
    const error = new Error('Não foi possível acessar os dados da conta agora.');
    error.status = 502;
    error.detail = result.data;
    throw error;
  }
  return result.data;
}

const enc = encodeURIComponent;

export const store = {
  async upsertProfile(user, legacyAccountId) {
    const row = { id: user.id, email: user.email || null, full_name: user.name || null };
    if (legacyAccountId) row.legacy_account_id = legacyAccountId;
    await dbRequest('profiles?on_conflict=id', {
      method: 'POST',
      body: row,
      prefer: 'resolution=merge-duplicates,return=minimal'
    });
  },

  async cart(accountId) {
    const rows = await dbRequest(`account_cart?account_id=eq.${enc(accountId)}&select=product_id,quantity&order=product_id.asc`);
    return (rows || []).map((row) => ({ id: row.product_id, quantity: row.quantity }));
  },

  async favorites(accountId) {
    const rows = await dbRequest(`account_favorites?account_id=eq.${enc(accountId)}&select=product_id&order=product_id.asc`);
    return (rows || []).map((row) => row.product_id);
  },

  async setCartItem(accountId, productId, quantity) {
    if (quantity === 0) {
      await dbRequest(`account_cart?account_id=eq.${enc(accountId)}&product_id=eq.${enc(productId)}`, { method: 'DELETE' });
    } else {
      await dbRequest('account_cart?on_conflict=account_id,product_id', {
        method: 'POST',
        body: { account_id: accountId, product_id: productId, quantity },
        prefer: 'resolution=merge-duplicates,return=minimal'
      });
    }
  },

  async setFavorite(accountId, productId, saved) {
    if (saved) {
      await dbRequest('account_favorites?on_conflict=account_id,product_id', {
        method: 'POST',
        body: { account_id: accountId, product_id: productId },
        prefer: 'resolution=ignore-duplicates,return=minimal'
      });
    } else {
      await dbRequest(`account_favorites?account_id=eq.${enc(accountId)}&product_id=eq.${enc(productId)}`, { method: 'DELETE' });
    }
  },

  async importSeen(accountId, importId) {
    const rows = await dbRequest(`account_imports?account_id=eq.${enc(accountId)}&import_id=eq.${enc(importId)}&select=import_id&limit=1`);
    return Boolean(rows?.length);
  },

  async markImport(accountId, importId) {
    await dbRequest('account_imports?on_conflict=account_id,import_id', {
      method: 'POST',
      body: { account_id: accountId, import_id: importId },
      prefer: 'resolution=ignore-duplicates,return=minimal'
    });
  },

  async checkouts(accountId, limit = 100) {
    const now = Date.now();
    return dbRequest(
      `checkouts?account_id=eq.${enc(accountId)}&expires_at=gt.${now}&select=*&order=created_at.desc&limit=${limit}`
    ) || [];
  },

  async checkoutById(accountId, id) {
    const now = Date.now();
    const rows = await dbRequest(
      `checkouts?id=eq.${enc(id)}&account_id=eq.${enc(accountId)}&expires_at=gt.${now}&select=*&limit=1`
    );
    return rows?.[0] || null;
  },

  async checkoutByRequestKey(accountId, requestKey) {
    const rows = await dbRequest(
      `checkouts?account_id=eq.${enc(accountId)}&request_key=eq.${enc(requestKey)}&select=*&limit=1`
    );
    return rows?.[0] || null;
  },

  async countCheckouts(accountId) {
    const rows = await dbRequest(`checkouts?account_id=eq.${enc(accountId)}&select=id`);
    return rows?.length || 0;
  },

  async insertCheckout(row) {
    const rows = await dbRequest('checkouts', {
      method: 'POST',
      body: row,
      prefer: 'return=representation'
    });
    return rows?.[0] || row;
  },

  async updateCheckout(accountId, id, patch) {
    try {
      const rows = await dbRequest(
        `checkouts?id=eq.${enc(id)}&account_id=eq.${enc(accountId)}&status=eq.draft`,
        { method: 'PATCH', body: patch, prefer: 'return=representation' }
      );
      return rows?.[0] || null;
    } catch (error) {
      // Migração do WhatsApp ainda não rodada: grava sem o token de
      // acompanhamento em vez de quebrar a compra.
      if (!('tracking_token' in patch) ||
          !JSON.stringify(error?.detail || '').match(/tracking_token/)) throw error;
      const { tracking_token, ...rest } = patch;
      const rows = await dbRequest(
        `checkouts?id=eq.${enc(id)}&account_id=eq.${enc(accountId)}&status=eq.draft`,
        { method: 'PATCH', body: rest, prefer: 'return=representation' }
      );
      return rows?.[0] || null;
    }
  },

  async markCheckoutPaid(id, patch) {
    // Pagamento confirmado = pedido aceito (primeira etapa do pós-venda).
    const now = Date.now();
    try {
      const rows = await dbRequest(`checkouts?id=eq.${enc(id)}&status=in.(draft,pending)`,
        { method: 'PATCH', body: { ...patch, status: 'accepted', accepted_at: now, status_updated_at: now }, prefer: 'return=representation' });
      return rows?.[0] || null;
    } catch (error) {
      // Migração do pós-venda ainda não rodada: mantém o status legado.
      if (!JSON.stringify(error?.detail || '').match(/accepted_at|status_updated_at/)) throw error;
      const rows = await dbRequest(`checkouts?id=eq.${enc(id)}&status=in.(draft,pending)`,
        { method: 'PATCH', body: { ...patch, status: 'paid' }, prefer: 'return=representation' });
      return rows?.[0] || null;
    }
  },

  async deleteAccountData(accountId) {
    // Cascata do Postgres apaga sacola/favoritos/importações/pedidos do perfil.
    await dbRequest(`profiles?id=eq.${enc(accountId)}`, { method: 'DELETE' });
  },

  async reviewExists(ownerHash, productId) {
    const rows = await dbRequest(
      `reviews?owner_hash=eq.${enc(ownerHash)}&product_id=eq.${enc(productId)}&select=id&limit=1`
    );
    return Boolean(rows?.length);
  },

  async insertReview(row) {
    await dbRequest('reviews', { method: 'POST', body: row, prefer: 'return=minimal' });
  },

  async deleteReviews(ownerHash) {
    await dbRequest(`reviews?owner_hash=eq.${enc(ownerHash)}`, { method: 'DELETE' });
  }
};
