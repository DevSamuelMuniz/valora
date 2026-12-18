import test from 'node:test';
import assert from 'node:assert/strict';
process.env.MELHOR_ENVIO_TOKEN = '';
const { normalizeShipping, motoboyOption, quoteMelhorEnvio, DEFAULT_SHIPPING } =
  await import('../api/_shipping.js');

test('motoboy: preço fixo por cidade, sem acento/caixa', () => {
  const s = normalizeShipping(null);
  const o = motoboyOption(s, { city: 'olinda', state: 'PE' });
  assert.equal(o.price, 2500);
  assert.equal(o.method, 'motoboy');
  assert.equal(motoboyOption(s, { city: 'São Paulo', state: 'SP' }), null);
});

test('motoboy: desativado e frete grátis acima do valor', () => {
  const off = normalizeShipping({ motoboyEnabled: false, zones: DEFAULT_SHIPPING.zones });
  assert.equal(motoboyOption(off, { city: 'Olinda', state: 'PE' }), null);
  const free = normalizeShipping({ freeShippingFromCents: 10000, zones: DEFAULT_SHIPPING.zones });
  assert.equal(motoboyOption(free, { city: 'Recife', state: 'PE', subtotalCents: 10000 }).price, 0);
  assert.equal(motoboyOption(free, { city: 'Recife', state: 'PE', subtotalCents: 9999 }).price, 2000);
});

test('Melhor Envio sem token: não inventa cotação', async () => {
  const q = await quoteMelhorEnvio(normalizeShipping(null), { cep: '53030010' });
  assert.equal(q.configured, false);
  assert.deepEqual(q.options, []);
});

test('Melhor Envio com token: cota e mapeia opções', async () => {
  process.env.MELHOR_ENVIO_TOKEN = 'token-teste';
  process.env.MELHOR_ENVIO_ORIGIN_CEP = '54430230';
  let seen;
  const fakeFetch = async (url, init) => {
    seen = { url, init };
    return { ok: true, json: async () => ([
      { id: 2, name: 'SEDEX', price: '11.10', delivery_time: 3, company: { name: 'Correios' } },
      { id: 9, name: 'Coleta', error: 'Transportadora não atende este trecho.', company: { name: 'Loggi' } }
    ]) };
  };
  const q = await quoteMelhorEnvio(normalizeShipping(null),
    { cep: '53030010', subtotalCents: 10000, itemCount: 1 }, fakeFetch);
  assert.equal(q.configured, true);
  assert.equal(q.options.length, 1);
  assert.equal(q.options[0].price, 1110);
  assert.equal(q.options[0].id, 'melhor-envio:2');
  assert.match(seen.url, /shipment\/calculate/);
  assert.equal(JSON.parse(seen.init.body).from.postal_code, '54430230');
  process.env.MELHOR_ENVIO_TOKEN = '';
});
