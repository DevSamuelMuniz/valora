-- Valora Beauty: pós-venda com etapas reais do pedido.
-- Rode no SQL Editor do Supabase (ou `supabase db push`) para gravar os
-- carimbos de tempo e o histórico de cada etapa. Sem esta migração o
-- código ainda avança o status (uma etapa por vez), mas sem horários.
--
-- Etapas: pending -> accepted -> preparing -> ready_for_delivery
--         -> out_for_delivery -> delivered (cancelled quando aplicável).
-- "ready_for_delivery" = loja chamou o entregador (Uber/motoboy manual);
-- "out_for_delivery" = entregador pegou o pedido. Sem integração Uber.

alter table public.checkouts add column if not exists accepted_at bigint;
alter table public.checkouts add column if not exists preparing_at bigint;
alter table public.checkouts add column if not exists ready_at bigint;
alter table public.checkouts add column if not exists picked_up_at bigint;
alter table public.checkouts add column if not exists delivered_at bigint;
alter table public.checkouts add column if not exists cancelled_at bigint;
alter table public.checkouts add column if not exists status_updated_at bigint;

create table if not exists public.order_status_events (
  id uuid primary key default gen_random_uuid(),
  checkout_id uuid not null references public.checkouts (id) on delete cascade,
  from_status text not null,
  to_status text not null,
  actor_id uuid,
  source text not null default 'admin',
  created_at timestamptz not null default now()
);

create index if not exists order_status_events_checkout_idx
  on public.order_status_events (checkout_id, created_at);

-- Só a service role (API) acessa; cliente vê o progresso pela API,
-- sempre limitado aos pedidos da própria conta.
alter table public.order_status_events enable row level security;
