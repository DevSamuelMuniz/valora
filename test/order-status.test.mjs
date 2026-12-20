import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allowedNextStatuses, normalizeOrderStatus, orderProgress,
  orderStatusPatch, validateOrderTransition
} from '../api/_order-status.js';

test('pós-venda avança uma etapa real por vez', () => {
  assert.deepEqual(allowedNextStatuses('pending'), ['accepted', 'cancelled']);
  assert.deepEqual(allowedNextStatuses('preparing'), ['ready_for_delivery', 'cancelled']);
  assert.deepEqual(allowedNextStatuses('ready_for_delivery'),
    ['out_for_delivery', 'preparing', 'cancelled']);
  assert.deepEqual(allowedNextStatuses('out_for_delivery'), ['delivered']);
  assert.deepEqual(allowedNextStatuses('delivered'), []);
  assert.throws(() => validateOrderTransition({ status: 'preparing' }, 'delivered'),
    /uma etapa por vez/);
  assert.throws(() => validateOrderTransition({ status: 'accepted' }, 'out_for_delivery'),
    /uma etapa por vez/);
  assert.equal(validateOrderTransition({ status: 'preparing' }, 'ready_for_delivery').to,
    'ready_for_delivery');
});

test('pedido online só é aceito com pagamento confirmado; WhatsApp é manual', () => {
  assert.throws(() => validateOrderTransition(
    { status: 'pending', payment_provider: 'asaas', payment_status: 'PENDING' }, 'accepted'),
    /ainda não confirmado/);
  assert.equal(validateOrderTransition(
    { status: 'pending', payment_provider: 'asaas', payment_status: 'PAYMENT_CONFIRMED' },
    'accepted').to, 'accepted');
  assert.equal(validateOrderTransition(
    { status: 'pending', payment_method: 'whatsapp', payment_status: 'pending' },
    'accepted').to, 'accepted');
});

test('status legados viram etapas do pós-venda', () => {
  assert.equal(normalizeOrderStatus('paid'), 'accepted');
  assert.equal(normalizeOrderStatus('shipped'), 'out_for_delivery');
  assert.deepEqual(allowedNextStatuses('paid'), ['preparing', 'cancelled']);
});

test('progress bar reflete etapa, mensagem e horários reais', () => {
  const pending = orderProgress({ status: 'pending' });
  assert.equal(pending.percent, 0);
  assert.match(pending.message, /Aguardando a loja confirmar/);
  assert.ok(pending.steps.every((s) => s.state === 'upcoming'));

  const ready = orderProgress({
    status: 'ready_for_delivery', accepted_at: 1000, preparing_at: 2000, ready_at: 3000
  });
  assert.equal(ready.label, 'Pronto para entrega');
  assert.match(ready.message, /entregador chamado/);
  assert.deepEqual(ready.steps.map((s) => s.state),
    ['done', 'done', 'current', 'upcoming', 'upcoming']);
  assert.equal(ready.steps[2].at, 3000);

  const delivered = orderProgress({ status: 'delivered', delivered_at: 9000 });
  assert.equal(delivered.percent, 100);
  assert.ok(delivered.steps.every((s) => s.state === 'done'));
});

test('patch carimba a etapa e o cancelamento', () => {
  assert.deepEqual(orderStatusPatch('out_for_delivery', 123),
    { status: 'out_for_delivery', status_updated_at: 123, picked_up_at: 123 });
  assert.equal(orderStatusPatch('cancelled', 456).cancelled_at, 456);
});
