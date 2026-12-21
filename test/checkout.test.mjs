import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://projeto.supabase.co';
process.env.SUPABASE_ANON_KEY = 'sb_publishable_teste';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_teste';
process.env.SITE_URL = 'https://valora.exemplo.com.br';
delete process.env.MELHOR_ENVIO_TOKEN;
delete process.env.ASAAS_API_KEY;
process.env.VALORA_WHATSAPP = '5581999999999';

const USER = {
  id: '11111111-2222-4333-8444-555555555555',
  email: 'cliente@exemplo.com',
  email_confirmed_at: '2026-12-18T12:00:00Z',
  user_metadata: { full_name: 'Cliente Valora' }
};
const CHECKOUT_ID = '2746151f-8447-48a0-a43f-8b523634061d';
const CSRF = '99999999-8888-4777-8666-555555555555';
const now = Date.now();
const tables = {
  profiles: [],
  store_settings: [],
  checkouts: [{
    id: CHECKOUT_ID,
    account_id: USER.id,
    owner_hash: USER.id,
    request_key: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    cart_json: [{ id: 'batom', name: 'Batom', quantity: 1, unitPrice: 2490, total: 2490 }],
    subtotal: 2490,
    shipping: 0,
    shipping_id: null,
    status: 'draft',
    created_at: now,
    expires_at: now + 30 * 86400000
  }, {
    id: '3746151f-8447-48a0-a43f-8b523634061e',
    account_id: USER.id,
    owner_hash: USER.id,
    request_key: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
    cart_json: [{ id: 'batom', name: 'Batom', quantity: 1, unitPrice: 2490, total: 2490 }],
    subtotal: 2490, shipping: 2500, shipping_id: 'motoboy',
    status: 'draft', created_at: now, expires_at: now + 30 * 86400000
  }]
};
const DETAILS = {
  customer: { name: 'Ana Souza', email: 'Ana@Exemplo.com', phone: '(81) 99999-9999', cpfCnpj:'12345678909' },
  address: {
    cep: '53030-010', street: 'Rua das Flores', number: '123', complement: 'Apto 4',
    neighborhood: 'Centro', city: 'Olinda', state: 'pe'
  }
};

function jsonResponse(status, body) {
  return new Response(body === null ? '' : JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' }
  });
}

globalThis.fetch = async (url, options = {}) => {
  const parsed = new URL(url);
  const body = options.body ? JSON.parse(options.body) : null;
  if (parsed.pathname.startsWith('/auth/v1/')) return jsonResponse(200, USER);
  const table = parsed.pathname.replace('/rest/v1/', '');
  const rows = tables[table];
  assert.ok(rows, `tabela inesperada ${table}`);
  const filters = [...parsed.searchParams.entries()]
    .filter(([key]) => !['select', 'order', 'limit', 'on_conflict'].includes(key))
    .map(([key, value]) => [key, value]);
  const matches = (row) => filters.every(([key, value]) => {
    if (value.startsWith('gt.')) return Number(row[key]) > Number(value.slice(3));
    return String(row[key]) === value.replace(/^eq\./, '');
  });
  const method = options.method || 'GET';
  if (method === 'GET') return jsonResponse(200, rows.filter(matches));
  if (method === 'PATCH') return jsonResponse(200, rows.filter(matches).map((row) => Object.assign(row, body)));
  if (method === 'POST') {
    const incoming = Array.isArray(body) ? body : [body];
    for (const row of incoming) {
      const existing = rows.find((r) => r.id && r.id === row.id);
      if (existing) Object.assign(existing, row); else rows.push({ ...row });
    }
    return jsonResponse(201, incoming);
  }
  return jsonResponse(204, null);
};

const checkoutHandler = (await import('../api/checkouts/[id].js')).fetch;
const shippingHandler = (await import('../api/checkouts/[id]/shipping.js')).fetch;
const paymentHandler = (await import('../api/checkouts/[id]/payment.js')).fetch;

function request(path, { method = 'GET', data } = {}) {
  return new Request(`https://valora.exemplo.com.br${path}`, {
    method,
    headers: {
      Origin: 'https://valora.exemplo.com.br',
      'Content-Type': 'application/json',
      'X-CSRF-Token': CSRF,
      Cookie: `__Host-valora-access=token-teste; __Host-valora-csrf=${CSRF}`
    },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
}

// Regressão 18/12/2026: na Vercel (estilo web-standard, sem Next.js) o
// handler recebe só o Request — { params } não é injetado. O id precisa
// vir da URL, senão o dono logado recebe 404 no próprio checkout.
test('dono abre o próprio checkout sem params injetados (como na Vercel)', async () => {
  const response = await checkoutHandler(request(`/api/checkouts/${CHECKOUT_ID}`));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.id, CHECKOUT_ID);
  assert.equal(data.status, 'draft');
});

test('frete do checkout sem params: Olinda motoboy R$ 25, sem Melhor Envio inventado', async () => {
  const response = await shippingHandler(request(`/api/checkouts/${CHECKOUT_ID}/shipping`, {
    method: 'PATCH',
    data: { shippingId: 'motoboy', cep: '53030010', city: 'Olinda', state: 'PE' }
  }));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.shippingId, 'motoboy');
  assert.equal(data.shipping, 2500);
  assert.equal(data.shippingLabel, 'Motoboy hoje');
  assert.equal(data.total, 2490 + 2500);
});

test('checkout de outra conta continua 404', async () => {
  tables.checkouts[0].account_id = '22222222-3333-4444-8555-666666666666';
  try {
    const response = await checkoutHandler(request(`/api/checkouts/${CHECKOUT_ID}`));
    assert.equal(response.status, 404);
  } finally {
    tables.checkouts[0].account_id = USER.id;
  }
});

test('Pix sem chave do Asaas: 503 amigável, dados gravados e checkout continua aberto', async () => {
  const response = await paymentHandler(request(`/api/checkouts/${CHECKOUT_ID}/payment`, {
    method: 'POST', data: { method: 'pix', ...DETAILS }
  }));
  const data = await response.json();
  assert.equal(response.status, 503);
  assert.equal(data.code, 'payment_not_configured');
  assert.match(data.error, /WhatsApp/);
  const row = tables.checkouts[0];
  assert.equal(row.status, 'draft');
  assert.equal(row.customer_name, 'Ana Souza');
  assert.equal(row.customer_email, 'ana@exemplo.com');
  assert.equal(row.customer_phone, '81999999999');
  assert.equal(row.address_cep, '53030010');
  assert.equal(row.address_street, 'Rua das Flores');
  assert.equal(row.address_number, '123');
  assert.equal(row.address_neighborhood, 'Centro');
  assert.equal(row.address_city, 'Olinda');
  assert.equal(row.address_state, 'PE');
});

test('WhatsApp finaliza gravando o pedido como pending', async () => {
  const response = await paymentHandler(request(`/api/checkouts/${CHECKOUT_ID}/payment`, {
    method: 'POST', data: { method: 'whatsapp', ...DETAILS }
  }));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.ok(data.url.startsWith('https://wa.me/5581999999999?text='));
  assert.match(decodeURIComponent(data.url), /Rua das Flores, 123/);
  assert.equal(data.order.status, 'pending');
  assert.equal(data.order.customer.name, 'Ana Souza');
  assert.equal(data.order.address.city, 'Olinda');
  const row = tables.checkouts[0];
  assert.equal(row.status, 'pending');
  assert.equal(row.payment_method, 'whatsapp');
  assert.ok(row.finalized_at > 0);
  assert.ok(row.expires_at > Date.now() + 365 * 86400000);
});

test('pedido finalizado: WhatsApp idempotente e Pix não duplica cobrança', async () => {
  const again = await paymentHandler(request(`/api/checkouts/${CHECKOUT_ID}/payment`, {
    method: 'POST', data: { method: 'whatsapp', ...DETAILS }
  }));
  assert.equal(again.status, 200);
  const pix = await paymentHandler(request(`/api/checkouts/${CHECKOUT_ID}/payment`, {
    method: 'POST', data: { method: 'pix', ...DETAILS }
  }));
  assert.equal(pix.status, 409);
});

test('endereço incompleto não finaliza nem grava pedido', async () => {
  const id = tables.checkouts[1].id;
  const response = await paymentHandler(request(`/api/checkouts/${id}/payment`, {
    method: 'POST',
    data: { method: 'whatsapp', customer: DETAILS.customer, address: { ...DETAILS.address, neighborhood: '' } }
  }));
  const data = await response.json();
  assert.equal(response.status, 422);
  assert.match(data.error, /endereço completo/);
  assert.equal(tables.checkouts[1].status, 'draft');
  assert.equal(tables.checkouts[1].customer_name, undefined);
});
