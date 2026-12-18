-- Valora Beauty: role persistente de cliente/administrador.
-- Rode no SQL Editor do Supabase ou via `supabase db push`.
-- Acesso continua somente pelo servidor (service role); RLS sem políticas públicas.

alter table public.profiles
  add column if not exists role text not null default 'customer';

alter table public.profiles
  drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check check (role in ('admin', 'customer'));

create index if not exists profiles_role_idx on public.profiles (role);

-- Bootstrap dos administradores atuais. Depois desta migração, quem manda é
-- profiles.role: promover/remover no painel persiste e a allowlist
-- ADMIN_EMAILS não desfaz uma remoção (só volta a promover se não restar
-- nenhum admin, como recuperação).
update public.profiles
set role = 'admin', updated_at = now()
where lower(email) in (
  'atendimento.valorabeauty@gmail.com',
  'devsamuelmuniz@gmail.com',
  'devsamuelmuniz@hotmail.com'
);

-- Troca de role atômica: trava a tabela para duas remoções simultâneas não
-- deixarem a loja sem administrador. Erros usam códigos estáveis que a API
-- traduz para mensagens em português.
create or replace function public.set_customer_role(
  actor_id uuid,
  target_id uuid,
  new_role text
)
returns table (id uuid, email text, full_name text, role text, created_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  admin_count integer;
begin
  if new_role not in ('admin', 'customer') then
    raise exception 'invalid_role';
  end if;

  lock table public.profiles in share row exclusive mode;

  if not exists (
    select 1 from public.profiles p where p.id = actor_id and p.role = 'admin'
  ) then
    raise exception 'actor_not_admin';
  end if;

  if not exists (select 1 from public.profiles p where p.id = target_id) then
    raise exception 'customer_not_found';
  end if;

  if actor_id = target_id and new_role <> 'admin' then
    raise exception 'self_demotion';
  end if;

  if new_role = 'customer' then
    select count(*) into admin_count
    from public.profiles p
    where p.role = 'admin';
    if admin_count <= 1 and exists (
      select 1 from public.profiles p where p.id = target_id and p.role = 'admin'
    ) then
      raise exception 'last_admin';
    end if;
  end if;

  update public.profiles p
  set role = new_role, updated_at = now()
  where p.id = target_id;

  return query
    select p.id, p.email, p.full_name, p.role, p.created_at
    from public.profiles p
    where p.id = target_id;
end;
$$;

revoke all on function public.set_customer_role(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.set_customer_role(uuid, uuid, text) to service_role;
