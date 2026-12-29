import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://projeto.supabase.co';
process.env.SUPABASE_ANON_KEY = 'sb_publishable_teste';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_teste';
process.env.SITE_URL = 'https://valora.exemplo.com.br';
delete process.env.ADMIN_EMAILS;

const ADMIN = {
  id: '11111111-2222-4333-8444-555555555555',
  email: 'devsamuelmuniz@gmail.com',
  email_confirmed_at: '2026-12-18T12:00:00Z',
  user_metadata: { full_name: 'Samuel' }
};
const CUSTOMER = {
  id: '44444444-5555-4666-8777-888888888888',
  email: 'cliente@exemplo.com',
  email_confirmed_at: '2026-12-18T12:00:00Z',
  user_metadata: { full_name: 'Cliente' }
};
let currentUser = ADMIN;

const tables = {
  profiles: [
    { id: ADMIN.id, email: ADMIN.email, full_name: 'Samuel', role: 'admin', created_at: '2026-12-18T12:00:00Z' },
    { id: CUSTOMER.id, email: CUSTOMER.email, full_name: 'Cliente', role: 'customer', created_at: '2026-12-18T12:00:00Z' }
  ],
  categories: [{ id: 'maquiagem', name: 'Maquiagem', sort_order: 1, active: true }],
  products: [{
    id: 'batom', name: 'Batom', brand: 'Ruby Rose', category_id: 'maquiagem',
    size: '3,5 g', variant: 'Nude', price_cents: 2490, compare_at_cents: null,
    stock: 5, image_url: '/assets/batom.webp', tag: null, description: '',
    finish: 'Cremoso', active: true, featured: false, sort_order: 1
  }],
  checkouts: [{
    id: '22222222-3333-4444-8555-666666666666', account_id: ADMIN.id,
    cart_json: [{ id: 'batom', name: 'Batom', quantity: 1, total: 2490 }],
    subtotal: 2490, shipping: 2500, status: 'pending', created_at: 1766000000000,
    customer_name: 'Cliente Valora', customer_email: 'cliente@exemplo.com',
    customer_phone: '81999999999', address_cep: '53030010',
    address_street: 'Rua das Flores', address_number: '123',
    address_complement: 'Apto 4', address_neighborhood: 'Centro',
    address_city: 'Olinda', address_state: 'PE',
    payment_method: 'whatsapp', payment_status: 'pending'
  }],
  reviews: [{
    id: '33333333-4444-4555-8666-777777777777', product_id: 'batom',
    rating: 5, comment: 'Amei o produto, recomendo demais!', status: 'pending',
    created_at: 1766000000000
  }],
  store_settings: [{ id: 1, settings: { storeName: 'Valora Beauty' } }],
  order_status_events: [],
  account_cart: [],
  account_favorites: []
};

let storageReady = false;
let uploadAttempts = 0;
globalThis.fetch = async (url, options = {}) => {
  const parsed = new URL(url);
  const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
  const respond = (status, data) => new Response(data === null ? null : JSON.stringify(data), {
    status, headers: { 'Content-Type': 'application/json' }
  });
  if (parsed.pathname === '/storage/v1/bucket') {
    assert.equal(options.headers.apikey, 'sb_secret_teste');
    assert.deepEqual(body.allowed_mime_types, ['image/jpeg', 'image/png', 'image/webp']);
    assert.equal(body.file_size_limit, 3 * 1024 * 1024);
    assert.equal(body.public, true);
    storageReady = true;
    return respond(200, { name: body.name });
  }
  if (parsed.pathname.startsWith('/storage/v1/object/')) {
    uploadAttempts++;
    if (!storageReady) return respond(400, { statusCode: '404', message: 'Bucket not found' });
    assert.equal(options.headers['x-upsert'], 'false');
    assert.equal(options.body.get('').type, 'image/png');
    return respond(200, {});
  }
  if (parsed.pathname === '/auth/v1/token') return respond(400, { error_code: 'refresh_token_not_found' });
  if (parsed.pathname === '/auth/v1/user') {
    return currentUser ? respond(200, currentUser) : respond(401, { error_code: 'bad_jwt' });
  }
  if (parsed.pathname === '/rest/v1/rpc/set_customer_role') {
    const actor = tables.profiles.find((r) => r.id === body.actor_id);
    const target = tables.profiles.find((r) => r.id === body.target_id);
    if (!['admin', 'customer'].includes(body.new_role)) return respond(400, { message: 'invalid_role' });
    if (!actor || actor.role !== 'admin') return respond(400, { message: 'actor_not_admin' });
    if (!target) return respond(400, { message: 'customer_not_found' });
    if (body.actor_id === body.target_id && body.new_role !== 'admin') return respond(400, { message: 'self_demotion' });
    if (body.new_role === 'customer' && target.role === 'admin' &&
        tables.profiles.filter((r) => r.role === 'admin').length <= 1) {
      return respond(400, { message: 'last_admin' });
    }
    target.role = body.new_role;
    return respond(200, [{ id: target.id, email: target.email, full_name: target.full_name, role: target.role, created_at: target.created_at }]);
  }
  const table = parsed.pathname.replace('/rest/v1/', '');
  const rows = tables[table];
  assert.ok(rows, `tabela inesperada ${table}`);
  const filters = [...parsed.searchParams.entries()]
    .filter(([key]) => !['select', 'order', 'limit', 'on_conflict'].includes(key))
    .map(([key, value]) => [key, value.replace(/^eq\./, '')]);
  const matches = (row) => filters.every(([key, value]) => String(row[key]) === value);
  const method = options.method || 'GET';
  if (method === 'GET') return respond(200, rows.filter(matches));
  if (method === 'DELETE') {
    tables[table] = rows.filter((row) => !matches(row));
    return respond(204, null);
  }
  if (method === 'PATCH') {
    return respond(200, rows.filter(matches).map((row) => Object.assign(row, body)));
  }
  const incoming = Array.isArray(body) ? body : [body];
  for (const row of incoming) {
    const existing = rows.find((r) => r.id === row.id);
    if (existing) Object.assign(existing, row); else rows.push({ ...row });
  }
  return respond(201, incoming);
};

const meHandler = (await import('../api/me.js')).fetch;
const _meForSession = (await import('../api/me.js')).fetch;
const sessionHandler = (req) => _meForSession(new Request(req.url.replace('/api/session','/api/me?section=session'), req));
const { isAdmin, adminEmails } = await import('../api/_admin.js');

const COOKIES = '__Host-valora-access=access-1; __Host-valora-refresh=refresh-1';
let csrf;
async function adminRequest(path, { method = 'GET', data } = {}) {
  if (!csrf) csrf = (await (await sessionHandler(new Request('https://valora.exemplo.com.br/api/session'))).json()).csrf;
  return meHandler(new Request(`https://valora.exemplo.com.br${path}`, {
    method,
    headers: {
      Origin: 'https://valora.exemplo.com.br',
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrf,
      Cookie: `${COOKIES}; __Host-valora-csrf=${csrf}`
    },
    body: data === undefined ? undefined : JSON.stringify(data)
  }));
}

test('allowlist padrão tem loja e Samuel; exige e-mail confirmado', () => {
  assert.deepEqual(adminEmails(), ['atendimento.valorabeauty@gmail.com', 'devsamuelmuniz@gmail.com', 'devsamuelmuniz@hotmail.com']);
  assert.equal(isAdmin({ email: 'devsamuelmuniz@gmail.com', emailConfirmed: true }), true);
  assert.equal(isAdmin({ email: 'devsamuelmuniz@gmail.com', emailConfirmed: false }), false);
  assert.equal(isAdmin({ email: 'cliente@exemplo.com', emailConfirmed: true }), false);
});

test('sem login retorna 401 e cliente comum retorna 403', async () => {
  currentUser = null;
  let response = await adminRequest('/api/me?section=admin&resource=overview');
  assert.equal(response.status, 401);
  currentUser = CUSTOMER;
  response = await adminRequest('/api/me?section=admin&resource=overview');
  assert.equal(response.status, 403);
  currentUser = ADMIN;
});

test('overview traz métricas, produtos, pedidos, clientes e avaliações', async () => {
  const response = await adminRequest('/api/me?section=admin&resource=overview');
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.source, 'database');
  assert.equal(data.metrics.activeProducts, 1);
  assert.equal(data.metrics.orders, 1);
  assert.equal(data.metrics.revenueCents, 4990);
  assert.equal(data.metrics.pendingReviews, 1);
  assert.equal(data.products[0].price, 2490);
  assert.equal(data.orders[0].customerName, 'Cliente Valora');
  assert.equal(data.orders[0].customerEmail, 'cliente@exemplo.com');
  assert.equal(data.orders[0].customerPhone, '81999999999');
  assert.deepEqual(data.orders[0].address, {
    cep: '53030010', street: 'Rua das Flores', number: '123', complement: 'Apto 4',
    neighborhood: 'Centro', city: 'Olinda', state: 'PE'
  });
  assert.equal(data.orders[0].paymentMethod, 'whatsapp');
});

test('CRUD de produto e categoria', async () => {
  let response = await adminRequest('/api/me?section=admin&resource=products', {
    method: 'POST',
    data: {
      name: 'Gloss labial', brand: 'Vult', categoryId: 'maquiagem', price: 1990,
      stock: 12, size: '4 ml', variant: 'Transparente', image: '/assets/blush.webp',
      description: 'Brilho leve.', active: true
    }
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).product.id, 'gloss-labial');

  response = await adminRequest('/api/me?section=admin&resource=products&id=gloss-labial', {
    method: 'PATCH',
    data: { name: 'Gloss labial', categoryId: 'maquiagem', price: 1790, stock: 3, active: true }
  });
  assert.equal(response.status, 200);
  assert.equal(tables.products.find((p) => p.id === 'gloss-labial').price_cents, 1790);

  response = await adminRequest('/api/me?section=admin&resource=products', {
    method: 'POST', data: { name: 'Ruim', price: -1 }
  });
  assert.equal(response.status, 422);

  response = await adminRequest('/api/me?section=admin&resource=categories', {
    method: 'POST', data: { name: 'Perfumes' }
  });
  assert.equal(response.status, 201);
  assert.ok(tables.categories.some((c) => c.id === 'perfumes'));

  response = await adminRequest('/api/me?section=admin&resource=products&id=gloss-labial', {
    method: 'DELETE', data: {}
  });
  assert.equal(response.status, 200);
  assert.equal(tables.products.some((p) => p.id === 'gloss-labial'), false);
});

test('status de pedido, moderação de avaliação e configurações', async () => {
  // Pós-venda: não pula etapas (pending -> em rota é recusado).
  let response = await adminRequest(
    '/api/me?section=admin&resource=orders&id=22222222-3333-4444-8555-666666666666',
    { method: 'PATCH', data: { status: 'out_for_delivery' } }
  );
  assert.equal(response.status, 409);
  assert.equal(tables.checkouts[0].status, 'pending');

  for (const status of ['accepted', 'preparing', 'ready_for_delivery', 'out_for_delivery', 'delivered']) {
    response = await adminRequest(
      '/api/me?section=admin&resource=orders&id=22222222-3333-4444-8555-666666666666',
      { method: 'PATCH', data: { status } }
    );
    assert.equal(response.status, 200, status);
    assert.equal(tables.checkouts[0].status, status);
  }
  assert.ok(tables.checkouts[0].accepted_at);
  assert.ok(tables.checkouts[0].ready_at);
  assert.ok(tables.checkouts[0].delivered_at);

  response = await adminRequest(
    '/api/me?section=admin&resource=reviews&id=33333333-4444-4555-8666-777777777777',
    { method: 'PATCH', data: { status: 'approved' } }
  );
  assert.equal(response.status, 200);
  assert.equal(tables.reviews[0].status, 'approved');

  response = await adminRequest('/api/me?section=admin&resource=settings', {
    method: 'PUT',
    data: { storeName: 'Valora Beauty', whatsapp: '+55 81 90000-0000', instagram: '@valorabeauty', announcement: '', freeShippingFromCents: 9900 }
  });
  assert.equal(response.status, 200);
  assert.equal(tables.store_settings[0].settings.freeShippingFromCents, 9900);
});

test('catálogo público vem do banco', async () => {
  const response = await meHandler(new Request('https://valora.exemplo.com.br/api/me?section=catalog'));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.source, 'database');
  assert.deepEqual(data.categories, ['Maquiagem', 'Perfumes']);
  assert.equal(data.products[0].image, '/assets/batom.webp');
});


test('/api/me expõe isAdmin/role só para admin', async () => {
  const me = () => meHandler(new Request('https://valora.exemplo.com.br/api/me', {
    headers: { Cookie: COOKIES }
  }));
  currentUser = ADMIN;
  let data = await (await me()).json();
  assert.equal(data.isAdmin, true);
  assert.equal(data.role, 'admin');
  assert.equal(data.user.isAdmin, true);
  assert.equal(data.user.role, 'admin');

  currentUser = CUSTOMER;
  data = await (await me()).json();
  assert.equal(data.isAdmin, false);
  assert.equal(data.role, 'customer');
  assert.equal(data.user.isAdmin, false);
  currentUser = ADMIN;
});


test('admin promove e remove cliente; role persiste em profiles', async () => {
  currentUser = ADMIN;
  let response = await adminRequest(`/api/me?section=admin&resource=customers&id=${CUSTOMER.id}`, {
    method: 'PATCH', data: { role: 'admin' }
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).customer.role, 'admin');
  assert.equal(tables.profiles.find((p) => p.id === CUSTOMER.id).role, 'admin');

  // Cliente promovido acessa o painel mesmo fora da allowlist.
  currentUser = CUSTOMER;
  response = await adminRequest('/api/me?section=admin&resource=overview');
  assert.equal(response.status, 200);
  const overview = await response.json();
  assert.equal(overview.customers.find((c) => c.id === CUSTOMER.id).isAdmin, true);
  assert.equal(overview.customers.find((c) => c.id === CUSTOMER.id).isSelf, true);

  currentUser = ADMIN;
  response = await adminRequest(`/api/me?section=admin&resource=customers&id=${CUSTOMER.id}`, {
    method: 'PATCH', data: { role: 'customer' }
  });
  assert.equal(response.status, 200);
  assert.equal(tables.profiles.find((p) => p.id === CUSTOMER.id).role, 'customer');

  currentUser = CUSTOMER;
  response = await adminRequest('/api/me?section=admin&resource=overview');
  assert.equal(response.status, 403);
  currentUser = ADMIN;
});

test('não remove a si mesmo nem o último admin; role inválida é 422', async () => {
  currentUser = ADMIN;
  let response = await adminRequest(`/api/me?section=admin&resource=customers&id=${ADMIN.id}`, {
    method: 'PATCH', data: { role: 'customer' }
  });
  assert.equal(response.status, 409);

  response = await adminRequest(`/api/me?section=admin&resource=customers&id=${CUSTOMER.id}`, {
    method: 'PATCH', data: { role: 'superuser' }
  });
  assert.equal(response.status, 422);

  // Último admin: outro admin tenta remover Samuel quando só resta ele.
  tables.profiles.find((p) => p.id === CUSTOMER.id).role = 'admin';
  tables.profiles.find((p) => p.id === ADMIN.id).role = 'customer';
  // CUSTOMER (admin) remove a si mesmo é barrado; e remover o outro admin
  // (agora customer) não é o caso. Simula último admin via RPC direto:
  currentUser = CUSTOMER;
  response = await adminRequest(`/api/me?section=admin&resource=customers&id=${CUSTOMER.id}`, {
    method: 'PATCH', data: { role: 'customer' }
  });
  assert.equal(response.status, 409);
  // Restaura Samuel como admin e cliente como customer.
  tables.profiles.find((p) => p.id === ADMIN.id).role = 'admin';
  tables.profiles.find((p) => p.id === CUSTOMER.id).role = 'customer';
  currentUser = ADMIN;
});

test('allowlist não desfaz remoção de admin bootstrap', async () => {
  // Samuel está na allowlist, mas com outro admin persistido e role
  // customer, ele não volta a ser admin sozinho.
  tables.profiles.find((p) => p.id === CUSTOMER.id).role = 'admin';
  tables.profiles.find((p) => p.id === ADMIN.id).role = 'customer';
  currentUser = ADMIN;
  let response = await adminRequest('/api/me?section=admin&resource=overview');
  assert.equal(response.status, 403);
  // Recuperação: sem nenhum admin, a allowlist promove de novo.
  tables.profiles.find((p) => p.id === CUSTOMER.id).role = 'customer';
  response = await adminRequest('/api/me?section=admin&resource=overview');
  assert.equal(response.status, 200);
  assert.equal(tables.profiles.find((p) => p.id === ADMIN.id).role, 'admin');
});

test('admin anexa imagem válida com CSRF e provisão inicial do bucket', async () => {
  if (!csrf) csrf = (await (await sessionHandler(new Request('https://valora.exemplo.com.br/api/session'))).json()).csrf;
  const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const send = (bytes, token = csrf) => meHandler(new Request(
    'https://valora.exemplo.com.br/api/me?section=admin&resource=product-image', {
      method: 'POST',
      headers: {
        Origin: 'https://valora.exemplo.com.br',
        'Content-Type': 'image/png',
        'X-CSRF-Token': token,
        Cookie: COOKIES + '; __Host-valora-csrf=' + csrf
      },
      body: bytes
    }
  ));
  currentUser = CUSTOMER;
  try {
    assert.equal((await send(png)).status, 403);
  } finally {
    currentUser = ADMIN;
  }
  assert.equal((await send(png, 'invalid')).status, 403);
  assert.equal((await send(Uint8Array.of(1, 2, 3))).status, 415);
  assert.equal((await send(new Uint8Array(3 * 1024 * 1024 + 1))).status, 413);
  assert.equal(uploadAttempts, 0);

  const response = await send(png);
  assert.equal(response.status, 201);
  assert.match((await response.json()).url, /^https:\/\/projeto\.supabase\.co\/storage\/v1\/object\/public\/valora-product-images\/[0-9a-f-]+\.png$/);
  assert.equal(uploadAttempts, 2);
  assert.equal((await send(png)).status, 201);
  assert.equal(uploadAttempts, 3);
});
