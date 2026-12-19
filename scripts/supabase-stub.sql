-- Simula o ambiente do Supabase para testar o schema.sql num Postgres local:
-- papéis anon/authenticated, schema auth com auth.users e auth.uid(), publicação de tempo real.
create role anon nologin;
create role authenticated nologin;
create role authenticator login password 'test' noinherit;
grant anon, authenticated to authenticator;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true), current_setting('request.jwt.claims', true)::json->>'sub'), '')::uuid
$$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated;
create publication supabase_realtime;
insert into auth.users values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
