-- =====================================================================
-- Finance Control — configuração completa do banco no Supabase
-- Cole TODO este arquivo no SQL Editor do Supabase e clique em "Run".
-- Pode ser executado mais de uma vez sem perder dados.
--
-- Modelo de segurança: cada linha pertence a um usuário (user_id). O casal usa UMA conta
-- compartilhada, então os dois celulares enxergam os mesmos dados. Row Level Security (RLS)
-- garante que nenhuma outra conta consiga ler, inserir, alterar ou excluir esses dados.
--
-- Sincronização: todas as tabelas têm
--   version     revisão do registro (controle de concorrência otimista; +1 a cada alteração)
--   deleted     exclusão lógica ("lápide"), para que registros excluídos não reapareçam
--   last_op_id  id da última operação aplicada (torna o reenvio de uma operação idempotente)
--   updated_at  carimbo do servidor usado para buscar alterações
-- =====================================================================

set client_min_messages to warning;

do $$
begin
  if to_regclass('public.households') is not null then
    raise exception 'Este projeto Supabase tem o esquema antigo (v1). Use um projeto novo ou apague as tabelas antigas antes (veja INSTALACAO.md).';
  end if;
end $$;

-- Funções de sincronização --------------------------------------------------

create or replace function public.fc_before_insert() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  new.user_id := auth.uid();          -- o dono é sempre quem está autenticado
  if new.user_id is null then
    raise exception 'não autenticado' using errcode = '42501';
  end if;
  new.version := 1;
  new.updated_at := now();
  return new;
end $$;

create or replace function public.fc_before_update() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if new.user_id is distinct from old.user_id or new.id is distinct from old.id then
    raise exception 'não é permitido alterar dono ou id' using errcode = '42501';
  end if;
  if new.version is distinct from old.version + 1 then
    raise exception 'conflito de versão (esperado %, recebido %)', old.version + 1, new.version using errcode = '40001';
  end if;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end $$;

-- Macro: colunas comuns + gatilhos + RLS + índice + tempo real
create or replace function public.fc_setup_table(t text) returns void
language plpgsql as $$
begin
  execute format('alter table public.%I enable row level security', t);
  execute format('alter table public.%I force row level security', t);
  execute format('drop trigger if exists %I on public.%I', t || '_bi', t);
  execute format('create trigger %I before insert on public.%I for each row execute function public.fc_before_insert()', t || '_bi', t);
  execute format('drop trigger if exists %I on public.%I', t || '_bu', t);
  execute format('create trigger %I before update on public.%I for each row execute function public.fc_before_update()', t || '_bu', t);
  execute format('create index if not exists %I on public.%I (user_id, updated_at)', t || '_sync_idx', t);
  execute format('drop policy if exists %I on public.%I', t || '_select', t);
  execute format('drop policy if exists %I on public.%I', t || '_insert', t);
  execute format('drop policy if exists %I on public.%I', t || '_update', t);
  execute format('create policy %I on public.%I for select to authenticated using (user_id = auth.uid())', t || '_select', t);
  execute format('create policy %I on public.%I for insert to authenticated with check (user_id = auth.uid())', t || '_insert', t);
  execute format('create policy %I on public.%I for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t || '_update', t);
  -- Sem política de DELETE: exclusões são lógicas (deleted = true) para sincronizar corretamente.
  execute format('revoke all on public.%I from anon', t);
  execute format('revoke delete, truncate on public.%I from authenticated', t);
  execute format('grant select, insert, update on public.%I to authenticated', t);
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
    execute format('alter publication supabase_realtime add table public.%I', t);
  end if;
end $$;

-- Tabelas ------------------------------------------------------------------

create table if not exists public.settings (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null,
  version integer not null default 1,
  deleted boolean not null default false,
  last_op_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  initial_balance_cents bigint not null default 0,
  monthly_budget_cents bigint check (monthly_budget_cents is null or monthly_budget_cents >= 0),
  primary key (user_id, id)
);

create table if not exists public.categories (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null,
  version integer not null default 1,
  deleted boolean not null default false,
  last_op_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  kind text not null check (kind in ('income', 'expense')),
  name text not null check (length(name) between 1 and 200),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  icon text not null check (length(icon) <= 40),
  archived boolean not null default false,
  budget_cents bigint check (budget_cents is null or budget_cents >= 0),
  sort integer not null default 0,
  primary key (user_id, id)
);

create table if not exists public.cards (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null,
  version integer not null default 1,
  deleted boolean not null default false,
  last_op_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  name text not null check (length(name) between 1 and 200),
  limit_cents bigint not null check (limit_cents >= 0),
  closing_day smallint not null check (closing_day between 1 and 31),
  due_day smallint not null check (due_day between 1 and 31),
  archived boolean not null default false,
  primary key (user_id, id)
);

create table if not exists public.transactions (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null,
  version integer not null default 1,
  deleted boolean not null default false,
  last_op_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  kind text not null check (kind in ('income', 'expense', 'adjustment')),
  description text not null default '' check (length(description) <= 2000),
  amount_cents bigint not null,
  date date not null,
  category_id uuid,
  method text not null check (method in ('cash', 'card')),
  status text not null check (status in ('paid', 'pending')),
  card_id uuid,
  installments smallint not null default 1 check (installments between 1 and 120),
  paid_installments smallint not null default 0 check (paid_installments >= 0 and paid_installments < installments),
  active_installments smallint check (active_installments is null or active_installments between 0 and 120),
  notes text not null default '' check (length(notes) <= 2000),
  recurrence_id uuid,
  occurrence_month text check (occurrence_month is null or occurrence_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  check (kind = 'adjustment' or amount_cents >= 0),
  check (not (kind = 'expense' and method = 'card' and card_id is null)),
  primary key (user_id, id)
);

create table if not exists public.recurrences (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null,
  version integer not null default 1,
  deleted boolean not null default false,
  last_op_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  kind text not null check (kind in ('income', 'expense')),
  description text not null check (length(description) between 1 and 200),
  amount_cents bigint not null check (amount_cents >= 0),
  variable boolean not null default false,
  category_id uuid,
  method text not null check (method in ('cash', 'card')),
  card_id uuid,
  day smallint not null check (day between 1 and 31),
  start_month text not null check (start_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  end_month text check (end_month is null or end_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  notes text not null default '' check (length(notes) <= 2000),
  check (end_month is null or end_month >= start_month),
  primary key (user_id, id)
);

create table if not exists public.invoice_payments (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null,
  version integer not null default 1,
  deleted boolean not null default false,
  last_op_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  card_id uuid not null,
  invoice_month text not null check (invoice_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount_cents bigint not null check (amount_cents >= 0),
  date date not null,
  primary key (user_id, id)
);

create table if not exists public.investments (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null,
  version integer not null default 1,
  deleted boolean not null default false,
  last_op_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  type text not null check (type in ('contribution', 'withdrawal', 'valuation')),
  amount_cents bigint not null check (amount_cents >= 0),
  date date not null,
  affects_balance boolean not null default true,
  notes text not null default '' check (length(notes) <= 2000),
  primary key (user_id, id)
);

create table if not exists public.goals (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null,
  version integer not null default 1,
  deleted boolean not null default false,
  last_op_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  name text not null check (length(name) between 1 and 200),
  target_cents bigint not null check (target_cents >= 0),
  saved_cents bigint not null default 0 check (saved_cents >= 0),
  deadline date,
  monthly_cents bigint check (monthly_cents is null or monthly_cents >= 0),
  archived boolean not null default false,
  primary key (user_id, id)
);

-- Atualização de dez/2026 (segura para bancos já existentes: só acrescenta colunas opcionais,
-- nenhum dado é alterado).
--   first_invoice_month: fatura da 1ª parcela de uma compra no cartão, fixada quando uma fatura
--                        dela é paga (mudar o ciclo do cartão não altera faturas já pagas).
--   split_from:          série anterior de uma recorrência dividida por "este e os próximos".
alter table public.transactions add column if not exists first_invoice_month text
  check (first_invoice_month is null or first_invoice_month ~ '^\d{4}-(0[1-9]|1[0-2])$');
alter table public.recurrences add column if not exists split_from uuid;

select public.fc_setup_table(t)
from unnest(array['settings', 'categories', 'cards', 'transactions', 'recurrences', 'invoice_payments', 'investments', 'goals']) as t;

-- Somente o dono executa as funções internas.
revoke all on function public.fc_setup_table(text) from public, anon, authenticated;

-- Recarrega o cache de colunas da API (necessário após acrescentar colunas).
notify pgrst, 'reload schema';

-- Pronto. Verificação rápida (deve listar 8 tabelas com rls = true):
select tablename, rowsecurity as rls from pg_tables
where schemaname = 'public'
  and tablename in ('settings', 'categories', 'cards', 'transactions', 'recurrences', 'invoice_payments', 'investments', 'goals')
order by tablename;
