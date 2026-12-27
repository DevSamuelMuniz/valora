import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeWhatsapp, orderCode, trackingUrl,
  ownerOrderMessage, customerOrderMessage, customerProgressMessage
} from '../api/_whatsapp.js';

const row = {
  id: '123e4567-e89b-12d3-a456-426614174000',
  status: 'pending',
  cart_json: [{ id: 'batom', name: 'Batom Matte', variant: 'Vermelho', quantity: 2, unitPrice: 2490, total: 4980 }],
  subtotal: 4980, shipping: 1500,
  shipping_label: 'Motoboy hoje', shipping_eta: 'Hoje, em até 4h',
  payment_method: 'pix', payment_status: 'PENDING',
  customer_name: 'Maria Silva', customer_email: 'maria@email.com',
  customer_phone: '(81) 98888-7777',
  address_street: 'Rua A', address_number: '10', address_complement: '',
  address_neighborhood: 'Centro', address_city: 'Recife', address_state: 'PE',
  address_cep: '50000000', tracking_token: '123e4567-e89b-12d3-a456-426614174001'
};
const site = 'https://valorabeauty.vercel.app';

test('telefone normaliza com DDI e rejeita inválido', () => {
  assert.equal(normalizeWhatsapp('(85) 99957-2599'), '5585999572599');
  assert.equal(normalizeWhatsapp('5585999572599'), '5585999572599');
  assert.equal(normalizeWhatsapp('123'), null);
  assert.equal(normalizeWhatsapp(''), null);
});

test('comanda da dona traz itens, valores, cliente e link da cliente', () => {
  const text = ownerOrderMessage(row, site);
  assert.match(text, /Novo pedido na Valora — VLR-123E45/);
  assert.match(text, /2x Batom Matte \(Vermelho\) — R\$ 49,80/);
  assert.match(text, /\*Total: R\$ 64,80\*/);
  assert.match(text, /Pagamento:\* Pix/);
  assert.match(text, /Maria Silva/);
  assert.match(text, /wa\.me\/5581988887777/);
  assert.match(text, /\/acompanhar\/123e4567/);
});

test('confirmação da cliente traz código, total, acompanhamento e loja', () => {
  const text = customerOrderMessage(row, site, '5585999572599');
  assert.match(text, /Oi, Maria! Recebemos seu pedido \*VLR-123E45\*/);
  assert.match(text, /\*Total: R\$ 64,80\*/);
  assert.match(text, /Acompanhe onde seu pedido está: https:\/\/valorabeauty\.vercel\.app\/acompanhar\//);
  assert.match(text, /Falar com a loja: https:\/\/wa\.me\/5585999572599/);
});

test('progresso reflete a etapa real, inclusive cancelamento', () => {
  const ready = customerProgressMessage({ ...row, status: 'ready_for_delivery' }, site, '5585999572599');
  assert.match(ready, /Pronto para entrega/);
  assert.match(ready, /entregador chamado/);
  const cancelled = customerProgressMessage({ ...row, status: 'cancelled' }, site, '5585999572599');
  assert.match(cancelled, /Cancelado/);
});

test('sem token não inventa link de acompanhamento', () => {
  assert.equal(trackingUrl(site, { ...row, tracking_token: null }), null);
  assert.equal(orderCode(row.id), 'VLR-123E45');
});
