-- Valora Beauty: contas (Supabase Auth) + dados da loja no Postgres.
-- Rode no SQL Editor do Supabase ou via `supabase db push`.
-- O servidor (Vercel) acessa com a chave secreta/service-role; o navegador
-- nunca fala direto com estas tabelas (RLS ligada, sem políticas públicas).

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  -- Identificador da plataforma anterior (hash), só para vínculo/migração.
  legacy_account_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.account_cart (
  account_id uuid not null references public.profiles (id) on delete cascade,
  product_id text not null,
  quantity integer not null check (quantity between 1 and 10),
  primary key (account_id, product_id)
);

create table if not exists public.account_favorites (
  account_id uuid not null references public.profiles (id) on delete cascade,
  product_id text not null,
  created_at timestamptz not null default now(),
  primary key (account_id, product_id)
);

create table if not exists public.account_imports (
  account_id uuid not null references public.profiles (id) on delete cascade,
  import_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (account_id, import_id)
);

create table if not exists public.checkouts (
  id uuid primary key,
  account_id uuid not null references public.profiles (id) on delete cascade,
  owner_hash text not null,
  request_key uuid not null,
  cart_json jsonb not null default '[]'::jsonb,
  subtotal integer not null default 0,
  shipping_id text,
  shipping integer not null default 0,
  status text not null default 'draft',
  created_at bigint not null,
  expires_at bigint not null,
  unique (account_id, request_key)
);

create index if not exists checkouts_account_created_idx
  on public.checkouts (account_id, created_at desc);

create table if not exists public.reviews (
  id uuid primary key,
  owner_hash text not null,
  product_id text not null,
  rating integer not null check (rating between 1 and 5),
  comment text not null,
  status text not null default 'pending',
  created_at bigint not null,
  unique (owner_hash, product_id)
);

alter table public.profiles enable row level security;
alter table public.account_cart enable row level security;
alter table public.account_favorites enable row level security;
alter table public.account_imports enable row level security;
alter table public.checkouts enable row level security;
alter table public.reviews enable row level security;

-- Sem políticas para anon/authenticated: só o servidor (service role) acessa.
-- Se um dia o frontend falar direto com o Supabase, crie políticas por dono,
-- por exemplo: using (auth.uid() = account_id) with check (auth.uid() = account_id).
