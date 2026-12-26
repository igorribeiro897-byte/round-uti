-- Teste das regras de acesso do Round UTI. Usa só dados fictícios e desfaz tudo no fim (rollback).
-- Rode depois do supabase.sql, com a sua conta já criada. Esperado: a coluna "ok" toda true.
begin;
create temp table r (n int, teste text, ok boolean) on commit drop;
grant all on r to anon, authenticated;
create temp table u on commit drop as select id as a, gen_random_uuid() as b from auth.users order by created_at limit 1;
grant select on u to anon, authenticated;

do $$
declare a uuid := (select u.a from u); b uuid := (select u.b from u); n int;
begin
  -- conta A grava e lê a própria linha
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.round_uti (id, enc) values ('teste_ficticio', '{"x":1}');
  select count(*) into n from public.round_uti where id = 'teste_ficticio';
  insert into r values (1, 'a propria conta grava e le', n = 1);

  -- outra conta não lê, não altera, não apaga e não grava em nome da primeira
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  select count(*) into n from public.round_uti;
  insert into r values (2, 'outra conta nao le', n = 0);
  update public.round_uti set rev = rev + 1, enc = '{"x":2}' where id = 'teste_ficticio';
  get diagnostics n = row_count;
  insert into r values (3, 'outra conta nao altera', n = 0);
  delete from public.round_uti where id = 'teste_ficticio';
  get diagnostics n = row_count;
  insert into r values (4, 'outra conta nao apaga', n = 0);
  begin
    insert into public.round_uti (user_id, id, enc) values (a, 'invasor', '{}');
    insert into r values (5, 'outra conta nao grava na primeira', false);
  exception when insufficient_privilege then
    insert into r values (5, 'outra conta nao grava na primeira', true);
  end;

  -- sem login
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  begin
    select count(*) into n from public.round_uti;
    insert into r values (6, 'sem login nao le', false);
  exception when insufficient_privilege then
    insert into r values (6, 'sem login nao le', true);
  end;
  begin
    insert into public.round_uti (user_id, id, enc) values (a, 'anonimo', '{}');
    insert into r values (7, 'sem login nao grava', false);
  exception when insufficient_privilege then
    insert into r values (7, 'sem login nao grava', true);
  end;
  reset role;
end $$;
select * from r order by n;
rollback;
