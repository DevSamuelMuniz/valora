-- Valora Beauty: loja real — dados do cliente e endereço completo no pedido.
-- Rode no SQL Editor do Supabase (ou `supabase db push`) ANTES de publicar o
-- código que grava o checkout: sem estas colunas, finalizar o pedido
-- (Pix/cartão/WhatsApp) retorna erro amigável e nada é registrado.
-- Complementa 20261219000000_valora_asaas.sql (colunas de pagamento).

alter table public.checkouts add column if not exists customer_name text;
alter table public.checkouts add column if not exists customer_email text;
alter table public.checkouts add column if not exists customer_phone text;
alter table public.checkouts add column if not exists address_cep text;
alter table public.checkouts add column if not exists address_street text;
alter table public.checkouts add column if not exists address_number text;
alter table public.checkouts add column if not exists address_complement text;
alter table public.checkouts add column if not exists address_neighborhood text;
alter table public.checkouts add column if not exists address_city text;
alter table public.checkouts add column if not exists address_state text;
-- Quando o pedido foi registrado (WhatsApp ou cobrança criada); status
-- passa de 'draft' para 'pending' até confirmação/pagamento.
alter table public.checkouts add column if not exists finalized_at bigint;

create index if not exists checkouts_customer_email_idx
  on public.checkouts (customer_email);
create index if not exists checkouts_status_created_idx
  on public.checkouts (status, created_at desc);

-- Remove o aviso antigo de prévia semeado em 20261218010000, se ainda for
-- exatamente aquele texto (não apaga aviso que a loja tenha editado).
update public.store_settings
set settings = jsonb_set(settings, '{announcement}', '""'::jsonb),
    updated_at = now()
where id = 1
  and settings ->> 'announcement' =
      'Prévia da loja · Catálogo e frete ilustrativos. Nenhuma cobrança é realizada.';
