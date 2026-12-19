import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://projeto.supabase.co';
process.env.SUPABASE_ANON_KEY = 'sb_publishable_teste';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_teste';
process.env.SITE_URL = 'https://valora.exemplo.com.br';

const USER = {
  id: '11111111-2222-4333-8444-555555555555',
  email: 'cliente@exemplo.com',
  email_confirmed_at: '2026-12-18T12:00:00Z',
  user_metadata: { full_name: 'Cliente Valora' }
};
const SESSION = { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, user: USER };

const calls = [];
let authResponder = () => ({ status: 200, body: SESSION });
const tables = { profiles: [], account_cart: [], account_favorites: [], account_imports: [], checkouts: [], reviews: [], categories: [], products: [], store_settings: [] };

function jsonResponse(status, body) {
  return new Response(body === null ? '' : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

globalThis.fetch = async (url, options = {}) => {
  const parsed = new URL(url);
  const body = options.body ? JSON.parse(options.body) : null;
  calls.push({ url: String(url), method: options.method || 'GET', headers: options.headers, body });

  if (parsed.pathname.startsWith('/auth/v1/')) {
    const { status, body: responseBody } = authResponder(parsed.pathname, body, options);
    return jsonResponse(status, responseBody);
  }

  // PostgREST simulado, suficiente para as operações da loja.
  const table = parsed.pathname.replace('/rest/v1/', '');
  const rows = tables[table];
  assert.ok(rows, `tabela inesperada ${table}`);
  const filters = [...parsed.searchParams.entries()]
    .filter(([key]) => !['select', 'order', 'limit', 'on_conflict'].includes(key))
    .map(([key, value]) => [key, value.replace(/^eq\./, '').replace(/^gt\./, '')]);
  const matches = (row) => filters.every(([key, value]) => String(row[key]) === value || Number(row[key]) > Number(value));
  const method = options.method || 'GET';
  if (method === 'GET') return jsonResponse(200, rows.filter(matches));
  if (method === 'DELETE') {
    tables[table] = rows.filter((row) => !matches(row));
    return jsonResponse(204, null);
  }
  if (method === 'PATCH') {
    const updated = rows.filter(matches).map((row) => Object.assign(row, body));
    return jsonResponse(200, updated);
  }
  // POST (insert/upsert)
  const incoming = Array.isArray(body) ? body : [body];
  for (const row of incoming) {
    const keyOf = (r) => [r.id, r.account_id, r.product_id, r.import_id].filter(Boolean).join(':');
    const existing = rows.find((r) => keyOf(r) === keyOf(row));
    if (existing) Object.assign(existing, row);
    else rows.push({ ...row });
  }
  return jsonResponse(201, incoming);
};

const authHandler = (await import('../api/auth/[action].js')).fetch;
const meHandler = (await import('../api/me.js')).fetch;
const syncHandler = (await import('../api/account/_sync.js')).fetch;
const _meForSession = (await import('../api/me.js')).fetch;
const sessionHandler = (req) => _meForSession(new Request(req.url.replace('/api/session','/api/me?section=session'), req));

function request(path, { method = 'POST', data, cookies = '' } = {}) {
  return new Request(`https://valora.exemplo.com.br${path}`, {
    method,
    headers: {
      Origin: 'https://valora.exemplo.com.br',
      'Content-Type': 'application/json',
      ...(cookies ? { Cookie: cookies } : {})
    },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
}

function setCookies(response) {
  return response.headers.getSetCookie ? response.headers.getSetCookie() : [response.headers.get('set-cookie')];
}

test('cadastro pede confirmação e não cria sessão antes do link', async () => {
  authResponder = (path) => {
    assert.match(path, /^\/auth\/v1\/signup/);
    return { status: 200, body: { id: USER.id, email: USER.email, identities: [{}] } };
  };
  const response = await authHandler(
    request('/api/auth/signup', { data: { name: 'Cliente Valora', email: USER.email, password: 'senha-segura' } }),
    { params: { action: 'signup' } }
  );
  const data = await response.json();
  assert.equal(response.status, 201);
  assert.equal(data.needsConfirmation, true);
  assert.equal(setCookies(response).filter(Boolean).length, 0);
  const call = calls.at(-1);
  assert.match(call.url, /redirect_to=https%3A%2F%2Fvalora\.exemplo\.com\.br%2Fconfirmar-conta/);
  assert.equal(call.body.data.full_name, 'Cliente Valora');
  assert.equal(call.headers.apikey, 'sb_publishable_teste');
  assert.equal(call.headers.Authorization, undefined);
});

test('confirmação por token_hash entra e grava cookies HttpOnly', async () => {
  authResponder = (path, body) => {
    assert.equal(path, '/auth/v1/verify');
    assert.deepEqual(body, { token_hash: 'hash-unico', type: 'email' });
    return { status: 200, body: SESSION };
  };
  const response = await authHandler(
    request('/api/auth/verify', { data: { tokenHash: 'hash-unico', type: 'email' } }),
    { params: { action: 'verify' } }
  );
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.authenticated, true);
  assert.equal(data.user.name, 'Cliente Valora');
  const cookies = setCookies(response).join('\n');
  assert.match(cookies, /__Host-valora-access=access-1/);
  assert.match(cookies, /__Host-valora-refresh=refresh-1/);
  assert.match(cookies, /HttpOnly/);
  assert.equal(tables.profiles.length, 1);
});

test('link expirado ou reutilizado mostra erro claro', async () => {
  authResponder = () => ({ status: 403, body: { error_code: 'otp_expired', msg: 'Token has expired' } });
  const response = await authHandler(
    request('/api/auth/verify', { data: { tokenHash: 'velho', type: 'email' } }),
    { params: { action: 'verify' } }
  );
  const data = await response.json();
  assert.equal(response.status, 400);
  assert.equal(data.code, 'link_expired');
  assert.match(data.error, /expirou ou já foi usado/);
});

test('login inválido e e-mail não confirmado têm mensagens próprias', async () => {
  authResponder = () => ({ status: 400, body: { error_code: 'invalid_credentials' } });
  let response = await authHandler(
    request('/api/auth/login', { data: { email: USER.email, password: 'errada' } }),
    { params: { action: 'login' } }
  );
  assert.equal(response.status, 401);
  assert.equal((await response.json()).code, 'invalid_credentials');

  authResponder = () => ({ status: 400, body: { error_code: 'email_not_confirmed' } });
  response = await authHandler(
    request('/api/auth/login', { data: { email: USER.email, password: 'senha-segura' } }),
    { params: { action: 'login' } }
  );
  assert.equal((await response.json()).code, 'email_not_confirmed');
});

test('sessão persiste: access expirado renova pelo refresh em /api/me', async () => {
  authResponder = (path, body) => {
    if (path === '/auth/v1/user') return { status: 401, body: { error_code: 'bad_jwt' } };
    if (path === '/auth/v1/token') {
      assert.deepEqual(body, { refresh_token: 'refresh-1' });
      return { status: 200, body: { ...SESSION, access_token: 'access-2', refresh_token: 'refresh-2' } };
    }
    throw new Error(path);
  };
  const response = await meHandler(request('/api/me', {
    method: 'GET',
    cookies: '__Host-valora-access=access-1; __Host-valora-refresh=refresh-1'
  }));
  const data = await response.json();
  assert.equal(data.authenticated, true);
  const cookies = setCookies(response).join('\n');
  assert.match(cookies, /__Host-valora-access=access-2/);
  assert.match(cookies, /__Host-valora-refresh=refresh-2/);
});

test('recuperação e redefinição de senha', async () => {
  authResponder = (path) => {
    assert.match(path, /^\/auth\/v1\/recover/);
    return { status: 200, body: {} };
  };
  let response = await authHandler(
    request('/api/auth/recover', { data: { email: USER.email } }),
    { params: { action: 'recover' } }
  );
  assert.equal(response.status, 200);
  assert.match(calls.at(-1).url, /redefinir-senha/);

  authResponder = (path, body, options) => {
    if (path === '/auth/v1/user' && (options.method || 'GET') === 'GET') return { status: 200, body: USER };
    if (path === '/auth/v1/user' && options.method === 'PUT') {
      assert.deepEqual(body, { password: 'nova-senha-segura' });
      return { status: 200, body: USER };
    }
    throw new Error(path);
  };
  response = await authHandler(
    request('/api/auth/reset-password', {
      data: { password: 'nova-senha-segura' },
      cookies: '__Host-valora-access=access-1; __Host-valora-refresh=refresh-1'
    }),
    { params: { action: 'reset-password' } }
  );
  assert.equal(response.status, 200);
  assert.match((await response.json()).message, /Senha atualizada/);
});

test('logout revoga sessão local e limpa cookies', async () => {
  authResponder = (path) => {
    if (path === '/auth/v1/user') return { status: 200, body: USER };
    if (path === '/auth/v1/logout') return { status: 204, body: null };
    throw new Error(path);
  };
  const response = await authHandler(
    request('/api/auth/logout', { data: {}, cookies: '__Host-valora-access=access-1; __Host-valora-refresh=refresh-1' }),
    { params: { action: 'logout' } }
  );
  assert.equal(response.status, 200);
  assert.match(calls.at(-1).url, /scope=local/);
  assert.match(setCookies(response).join('\n'), /Max-Age=0/);
});

test('sacola e favoritos de visitante migram para a conta sem duplicar', async () => {
  const sessionResponse = await sessionHandler(request('/api/session', { method: 'GET' }));
  const { csrf } = await sessionResponse.json();
  authResponder = (path) => {
    if (path === '/auth/v1/user') return { status: 200, body: USER };
    throw new Error(path);
  };
  const { products } = await import('../public/catalog.js');
  const product = products[0];
  const syncRequest = () => new Request('https://valora.exemplo.com.br/api/account/sync', {
    method: 'POST',
    headers: {
      Origin: 'https://valora.exemplo.com.br',
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrf,
      Cookie: `__Host-valora-csrf=${csrf}; __Host-valora-access=access-1`
    },
    body: JSON.stringify({
      importId: '99999999-8888-4777-8666-555555555555',
      cart: [{ id: product.id, quantity: 2 }],
      favorites: [product.id]
    })
  });
  const first = await syncHandler(syncRequest());
  assert.equal(first.status, 200);
  const second = await syncHandler(syncRequest());
  const state = await second.json();
  assert.deepEqual(state.cart, [{ id: product.id, quantity: 2 }]);
  assert.deepEqual(state.favorites, [product.id]);
});
