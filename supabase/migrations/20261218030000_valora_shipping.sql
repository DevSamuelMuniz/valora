-- Valora Beauty: frete híbrido (motoboy fixo por cidade + Melhor Envio).
-- Configuração vive em store_settings.settings.shipping (jsonb, editável no Admin).
-- Aqui só as colunas do pedido para guardar método/cidade/CEP/prazo escolhidos.
alter table public.checkouts add column if not exists shipping_method text;
alter table public.checkouts add column if not exists shipping_label text;
alter table public.checkouts add column if not exists shipping_city text;
alter table public.checkouts add column if not exists shipping_state text;
alter table public.checkouts add column if not exists shipping_cep text;
alter table public.checkouts add column if not exists shipping_eta text;

-- Seed da configuração de frete sem apagar outras configurações existentes.
insert into public.store_settings (id, settings) values (1, '{}'::jsonb)
on conflict (id) do nothing;
update public.store_settings
set settings = settings || jsonb_build_object('shipping', jsonb_build_object(
  'motoboyEnabled', true,
  'cutoffTime', '15:00',
  'freeShippingFromCents', 0,
  'originCep', '',
  'zones', jsonb_build_array(
    jsonb_build_object('city','Jaboatão dos Guararapes','state','PE','priceCents',1500,'eta','Hoje, em até 3h após a confirmação'),
    jsonb_build_object('city','Recife','state','PE','priceCents',2000,'eta','Hoje, em até 4h após a confirmação'),
    jsonb_build_object('city','Olinda','state','PE','priceCents',2500,'eta','Hoje, em até 4h após a confirmação')
  )
)), updated_at = now()
where id = 1 and not (settings ? 'shipping');
