/**
 * Pós-venda Valora — máquina de estados real do pedido.
 *
 * A loja confirma cada etapa manualmente no Admin (não há integração
 * automática com Uber/motoboy): "pronto para entrega" só existe depois
 * que a loja chama o entregador, e "em rota" só depois que ele pega
 * o pedido. Transições pulando etapas são recusadas no servidor para
 * a cliente nunca ver informação falsa.
 */

export const ORDER_STAGES = [
  { status: 'accepted', label: 'Pedido aceito', at: 'accepted_at',
    message: 'Pedido aceito pela loja. Logo ele entra em preparo.' },
  { status: 'preparing', label: 'Em preparo', at: 'preparing_at',
    message: 'Seu pedido está em preparo. A loja chama o entregador quando estiver pronto.' },
  { status: 'ready_for_delivery', label: 'Pronto para entrega', at: 'ready_at',
    message: 'Pedido pronto e entregador chamado. Aguardando a coleta.' },
  { status: 'out_for_delivery', label: 'Em rota de entrega', at: 'picked_up_at',
    message: 'O entregador pegou seu pedido e está a caminho.' },
  { status: 'delivered', label: 'Entregue', at: 'delivered_at',
    message: 'Pedido entregue. Obrigada pela compra!' }
];

const LEGACY = {
  paid: 'accepted',
  demo_completed: 'accepted',
  shipped: 'out_for_delivery'
};

export function normalizeOrderStatus(status) {
  return LEGACY[status] || status || 'pending';
}

const NEXT = {
  draft: ['cancelled'],
  pending: ['accepted', 'cancelled'],
  accepted: ['preparing', 'cancelled'],
  preparing: ['ready_for_delivery', 'cancelled'],
  // Entregador não apareceu: volta ao preparo em vez de fingir rota.
  ready_for_delivery: ['out_for_delivery', 'preparing', 'cancelled'],
  out_for_delivery: ['delivered'],
  delivered: [],
  cancelled: []
};

export function allowedNextStatuses(status) {
  return [...(NEXT[normalizeOrderStatus(status)] || [])];
}

const PAID_PAYMENT_STATUSES = new Set([
  'paid', 'confirmed', 'received', 'PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED', 'CHECKOUT_PAID'
]);

/**
 * Valida a transição pedida pelo Admin. Retorna { from, to } normalizados
 * ou lança { status, message } compatível com ApiError.
 */
export function validateOrderTransition(row, requested) {
  const from = normalizeOrderStatus(row?.status);
  const to = normalizeOrderStatus(requested);
  const fail = (message) => { throw Object.assign(new Error(message), { status: 409 }); };
  if (!Object.hasOwn(NEXT, from)) fail('Status atual do pedido não permite alteração.');
  if (to === from) return { from, to, noop: true };
  if (!NEXT[from].includes(to)) {
    const label = ORDER_STAGES.find((s) => s.status === to)?.label || to;
    fail(`Não dá para ir direto para “${label}”. Avance uma etapa por vez, na ordem real do pedido.`);
  }
  // Pedido pago online só é aceito depois da confirmação do pagamento;
  // WhatsApp a loja confirma manualmente (pagamento combinado com a cliente).
  if (to === 'accepted' && row?.payment_provider === 'asaas' &&
      !PAID_PAYMENT_STATUSES.has(String(row?.payment_status || ''))) {
    fail('Pagamento online ainda não confirmado. Aguarde a confirmação para aceitar o pedido.');
  }
  return { from, to, noop: false };
}

const TIMESTAMP_COLUMN = Object.fromEntries(ORDER_STAGES.map((s) => [s.status, s.at]));

/** Colunas de carimbo de tempo da etapa (quando a migração já rodou). */
export function orderStatusPatch(to, now = Date.now()) {
  const patch = { status: to, status_updated_at: now };
  const column = TIMESTAMP_COLUMN[to];
  if (column) patch[column] = now;
  if (to === 'cancelled') patch.cancelled_at = now;
  return patch;
}

/** Visão de progresso para a cliente (progress bar pós-venda). */
export function orderProgress(row = {}) {
  const status = normalizeOrderStatus(row.status);
  const currentIndex = ORDER_STAGES.findIndex((s) => s.status === status);
  const steps = ORDER_STAGES.map((stage, index) => ({
    status: stage.status,
    label: stage.label,
    state: currentIndex < 0 ? 'upcoming'
      : index < currentIndex ? 'done'
      : index === currentIndex ? (status === 'delivered' ? 'done' : 'current')
      : 'upcoming',
    at: row[stage.at] ? Number(row[stage.at]) : null
  }));
  const messages = {
    draft: 'Checkout em aberto. Finalize a compra para a loja receber seu pedido.',
    pending: 'Pedido recebido. Aguardando a loja confirmar o pagamento e aceitar.',
    cancelled: 'Este pedido foi cancelado. Fale com a loja no WhatsApp se precisar de ajuda.'
  };
  return {
    status,
    label: ORDER_STAGES[currentIndex]?.label ||
      ({ draft: 'Checkout em aberto', pending: 'Aguardando confirmação', cancelled: 'Cancelado' }[status] || 'Acompanhamento'),
    message: ORDER_STAGES[currentIndex]?.message || messages[status] || 'Acompanhe seu pedido por aqui.',
    percent: currentIndex < 0 ? 0 : Math.round(((currentIndex + (status === 'delivered' ? 1 : 0.5)) / ORDER_STAGES.length) * 100),
    steps,
    updatedAt: row.status_updated_at ? Number(row.status_updated_at) : null
  };
}
