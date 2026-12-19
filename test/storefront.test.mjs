import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('UI pública é de loja real: sem prévia/demonstração/ilustrativo/sem cobrança', async () => {
  for (const file of ['public/index.html', 'public/app.js', 'public/admin.js']) {
    const text = await read(file);
    assert.doesNotMatch(
      text,
      /prévia|demonstraç|demonstrativ|ilustrativ|sem cobrança|nenhuma cobrança|dados fictícios|simulação/i,
      `${file} ainda tem texto de prévia`
    );
  }
});

test('checkout envia cliente e endereço completo para Pix/cartão e WhatsApp', async () => {
  const app = await read('public/app.js');
  assert.match(app, /orderDetails=\(\)=>\(\{customer:/);
  assert.match(app, /address:\{cep:field\('addressCep'\)/);
  assert.match(app, /method:'whatsapp',\.\.\.orderDetails\(\)/);
  assert.match(app, /data:\{method,\.\.\.orderDetails\(\)\}/);
});

test('Admin mostra cliente, endereço completo e pagamento do pedido', async () => {
  const admin = await read('public/admin.js');
  assert.match(admin, /o\.customerName/);
  assert.match(admin, /o\.customerPhone/);
  assert.match(admin, /o\.address\.street/);
  assert.match(admin, /o\.address\.neighborhood/);
  assert.match(admin, /o\.paymentMethod/);
  assert.match(admin, /pending: 'Aguardando confirmação'/);
});

test('migration nova grava cliente/endereço no pedido', async () => {
  const sql = await read('supabase/migrations/20261219010000_valora_order_customer.sql');
  for (const column of [
    'customer_name', 'customer_email', 'customer_phone',
    'address_cep', 'address_street', 'address_number', 'address_complement',
    'address_neighborhood', 'address_city', 'address_state', 'finalized_at'
  ]) {
    assert.match(sql, new RegExp(`add column if not exists ${column} `), column);
  }
});
