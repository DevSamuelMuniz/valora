-- Valora Beauty: painel admin — catálogo, categorias e configurações no Postgres.
-- Acesso somente pelo servidor (service role); RLS ligada, sem políticas públicas.
-- Idempotente: pode rodar mais de uma vez sem duplicar o seed.

create table if not exists public.categories (
  id text primary key,
  name text not null unique,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.products (
  id text primary key,
  name text not null,
  brand text not null default '',
  category_id text references public.categories (id) on delete set null,
  size text not null default '',
  variant text not null default 'Única',
  price_cents integer not null check (price_cents >= 0),
  compare_at_cents integer check (compare_at_cents is null or compare_at_cents >= 0),
  stock integer not null default 0 check (stock >= 0),
  image_url text not null default '',
  tag text,
  description text not null default '',
  finish text,
  active boolean not null default true,
  featured boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists products_active_sort_idx
  on public.products (active, sort_order, name);
create index if not exists products_category_idx
  on public.products (category_id);

create table if not exists public.store_settings (
  id integer primary key check (id = 1),
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.store_settings enable row level security;

-- Seed: categorias e produtos que hoje vivem em public/catalog.js.
insert into public.categories (id, name, sort_order) values
  ('maquiagem', 'Maquiagem', 1),
  ('limpeza-facial', 'Limpeza facial', 2),
  ('hidratacao-facial', 'Hidratação facial', 3),
  ('hidratacao-corporal', 'Hidratação corporal', 4),
  ('acessorios', 'Acessórios', 5)
on conflict (id) do nothing;

insert into public.products
  (id, name, brand, category_id, size, variant, price_cents, stock, image_url, tag, description, finish, sort_order)
values
  ('batom', 'Batom cremoso nude rosado', 'Ruby Rose', 'maquiagem', '3,5 g', 'Nude rosado', 2490, 20, '/assets/batom.webp', 'Um toque de cor', 'Um toque de cor para acompanhar a sua maquiagem de todos os dias. Explore o acabamento, o tom e os detalhes antes de escolher.', 'Cremoso', 1),
  ('serum', 'Sérum facial hidratante', 'Nivea', 'hidratacao-facial', '30 ml', 'Única', 5990, 20, '/assets/serum.webp', 'Seu ritual diário', 'Uma opção de hidratação para compor o seu cuidado facial. Veja os detalhes do produto e confirme as indicações da embalagem antes de usar.', 'Sérum', 2),
  ('gel-limpeza', 'Gel de limpeza facial', 'Nivea', 'limpeza-facial', '150 ml', 'Única', 3290, 20, '/assets/limpeza.webp', null, 'A etapa de limpeza da sua rotina de skincare. Uma opção para explorar os cuidados com a pele do rosto.', 'Gel', 3),
  ('creme', 'Creme hidratante corporal', 'Nivea', 'hidratacao-corporal', '200 ml', 'Única', 3490, 20, '/assets/corporal.webp', null, 'Reserve um momento para cuidar da pele do corpo. Conheça esta opção de hidratação e encontre espaço para ela na sua rotina.', 'Creme', 4),
  ('pincel', 'Pincel para pó e blush', 'Ruby Rose', 'acessorios', '1 unidade', 'Única', 2990, 20, '/assets/pincel.webp', null, 'Um acessório para acompanhar a aplicação da sua maquiagem. Explore o formato e os detalhes antes de montar sua seleção.', 'Pincel', 5),
  ('hidratante-facial', 'Creme hidratante facial', 'Nivea', 'hidratacao-facial', '50 g', 'Única', 3990, 20, '/assets/facial.webp', null, 'A hidratação facial como um momento de cuidado. Consulte a composição e a indicação de uso do fabricante ao escolher seu hidratante.', 'Creme', 6),
  ('agua-micelar', 'Água micelar de limpeza', 'Vult', 'limpeza-facial', '200 ml', 'Única', 2890, 20, '/assets/micelar.webp', null, 'Uma opção de limpeza para conhecer e incluir no seu ritual facial, conforme as orientações do fabricante.', 'Líquido', 7),
  ('blush', 'Blush rosado', 'Ruby Rose', 'maquiagem', '5 g', 'Rosado', 2690, 20, '/assets/blush.webp', null, 'Cor para dar o seu toque à maquiagem. Conheça o tom rosado e descubra como ele combina com a sua seleção.', 'Pó', 8)
on conflict (id) do nothing;

insert into public.store_settings (id, settings) values
  (1, '{"storeName":"Valora Beauty","whatsapp":"","instagram":"","announcement":"Prévia da loja · Catálogo e frete ilustrativos. Nenhuma cobrança é realizada.","freeShippingFromCents":0}'::jsonb)
on conflict (id) do nothing;
