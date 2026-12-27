-- Valora Beauty: WhatsApp automático (mesma lógica do Mangora).
-- Rode no SQL Editor do Supabase. Inclui também o pós-venda
-- (20261220000000) caso ele ainda não tenha rodado: tudo idempotente.
--
-- Arquitetura: a Vercel (serverless) só enfileira mensagens em
-- whatsapp_outbox; quem mantém o socket Baileys é o worker no Render
-- (pasta worker/), que consome a fila com dedupe/retry e guarda a
-- sessão cifrada em whatsapp_connection. Sem esta migração a loja
-- continua vendendo normalmente, só sem as mensagens automáticas.

-- Pós-venda (carimbos + histórico), se ainda não rodou.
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
alter table public.order_status_events enable row level security;

-- Link público de acompanhamento da cliente (token aleatório por pedido).
alter table public.checkouts add column if not exists tracking_token text;
create unique index if not exists checkouts_tracking_token_idx
  on public.checkouts (tracking_token) where tracking_token is not null;

-- Conexão única da loja (número, sessão cifrada, interruptores).
create table if not exists public.whatsapp_connection (
  id int primary key check (id = 1),
  status text not null default 'disconnected',
  phone_number text,
  store_phone text,
  auth_state_encrypted text,
  risk_accepted_at timestamptz,
  owner_messages_enabled boolean not null default true,
  customer_messages_enabled boolean not null default true,
  last_connected_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
insert into public.whatsapp_connection (id, store_phone)
values (1, '5585999572599')
on conflict (id) do nothing;
alter table public.whatsapp_connection enable row level security;

-- Fila de mensagens (outbox): dedupe por chave, retry com backoff no worker.
create table if not exists public.whatsapp_outbox (
  id uuid primary key default gen_random_uuid(),
  dedupe_key text not null unique,
  checkout_id uuid references public.checkouts (id) on delete set null,
  kind text not null,
  recipient text not null,
  body text not null,
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'sent', 'failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists whatsapp_outbox_due_idx
  on public.whatsapp_outbox (status, next_attempt_at);
create index if not exists whatsapp_outbox_checkout_idx
  on public.whatsapp_outbox (checkout_id, created_at);
alter table public.whatsapp_outbox enable row level security;
-- Sem policies: só a service role (API da Vercel e worker) acessa.
