alter table public.checkouts add column if not exists payment_provider text;
alter table public.checkouts add column if not exists payment_id text;
alter table public.checkouts add column if not exists payment_method text;
alter table public.checkouts add column if not exists payment_status text;
create index if not exists checkouts_payment_id_idx on public.checkouts (payment_id);
