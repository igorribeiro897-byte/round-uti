-- Round UTI: tabela, regras de acesso (RLS) e limpeza automática.
-- Cole tudo no Supabase (SQL Editor > New query) e toque em Run. Pode rodar mais de uma vez.
-- Não mexe nas tabelas dos outros apps (financas, treinos).

-- 1) Tabela. "enc" é o conteúdo criptografado no aparelho: o banco nunca vê dado de paciente.
create table if not exists public.round_uti (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id         text        not null check (id ~ '^[a-z0-9_]{1,60}$'),
  pai        text,                 -- nos registros de um dia: a internação a que pertencem
  dia        date,                 -- nos registros de um dia: a data (usada só para a limpeza)
  rev        integer     not null default 1,
  enc        jsonb       not null check (octet_length(enc::text) < 300000),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  -- Alta: apagar a internação apaga junto todos os dias dela.
  foreign key (user_id, pai) references public.round_uti (user_id, id) on delete cascade,
  check ((pai is null) = (dia is null))
);
create index if not exists round_uti_pai on public.round_uti (user_id, pai);
create index if not exists round_uti_dia on public.round_uti (dia);

-- 2) Segurança: cada conta só acessa as próprias linhas; sem login, nada.
alter table public.round_uti enable row level security;
revoke all on public.round_uti from public, anon, authenticated;
grant select, insert, update, delete on public.round_uti to authenticated;

drop policy if exists round_uti_ler     on public.round_uti;
drop policy if exists round_uti_criar   on public.round_uti;
drop policy if exists round_uti_alterar on public.round_uti;
drop policy if exists round_uti_apagar  on public.round_uti;
create policy round_uti_ler     on public.round_uti for select to authenticated using ((select auth.uid()) = user_id);
create policy round_uti_criar   on public.round_uti for insert to authenticated with check ((select auth.uid()) = user_id);
create policy round_uti_alterar on public.round_uti for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy round_uti_apagar  on public.round_uti for delete to authenticated using ((select auth.uid()) = user_id);

-- 3) Versão: um aparelho desatualizado não sobrescreve o que o outro gravou.
create or replace function public.round_uti_versao() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.rev := 1;
  elsif new.rev <> old.rev + 1 then
    raise exception 'versao desatualizada' using errcode = '40001';
  elsif new.user_id <> old.user_id or new.id <> old.id or new.pai is distinct from old.pai or new.dia is distinct from old.dia then
    raise exception 'campo fixo' using errcode = '22023';
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.round_uti_versao() from public, anon, authenticated;
drop trigger if exists round_uti_versao on public.round_uti;
create trigger round_uti_versao before insert or update on public.round_uti
  for each row execute function public.round_uti_versao();

-- 4) Limpeza: todo dia, apaga os registros com mais de 10 dias, mesmo com o app fechado.
create extension if not exists pg_cron;
select cron.schedule('round-uti-limpeza', '17 6 * * *',
  $$delete from public.round_uti where dia < (now() at time zone 'America/Sao_Paulo')::date - 10$$);

-- 5) Conferência: as três colunas devem dar true, 4 e false.
select (select relrowsecurity from pg_class where oid = 'public.round_uti'::regclass) as rls_ligado,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'round_uti') as regras,
       has_table_privilege('anon', 'public.round_uti', 'select') as sem_login_le;
