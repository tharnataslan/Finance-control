-- Finance Control — esquema do banco (Supabase / Postgres)
-- Execute este arquivo inteiro uma única vez no SQL Editor do Supabase.
-- Todas as tabelas são protegidas por RLS: cada usuário só enxerga os dados
-- da "casa" (household) da qual é membro.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Casa compartilhada e membros
-- ---------------------------------------------------------------------------
create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  invite_code text not null unique,
  last_backup_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);
create index on public.household_members (user_id);

-- Verifica se o usuário logado é membro da casa. SECURITY DEFINER evita
-- recursão nas políticas de household_members.
create or replace function public.is_member(hid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.household_members
    where household_id = hid and user_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------------
-- Categorias
-- ---------------------------------------------------------------------------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  kind text not null check (kind in ('income', 'expense')),
  name text not null check (char_length(name) between 1 and 60),
  icon text not null default 'tag',
  color text not null default '#257de0' check (color ~ '^#[0-9a-fA-F]{6}$'),
  archived boolean not null default false,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index categories_unique_name on public.categories (household_id, kind, lower(name));

-- ---------------------------------------------------------------------------
-- Contas, investimentos e dívidas (patrimônio)
-- ---------------------------------------------------------------------------
create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  kind text not null check (kind in ('checking', 'emergency', 'investment', 'other_asset', 'debt')),
  name text not null check (char_length(name) between 1 and 80),
  institution text,
  investment_type text,
  invested_cents bigint check (invested_cents is null or invested_cents >= 0),
  current_cents bigint not null check (current_cents >= 0),
  updated_on date not null default current_date,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.account_snapshots (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  date date not null,
  value_cents bigint not null check (value_cents >= 0),
  unique (account_id, date)
);

-- ---------------------------------------------------------------------------
-- Recorrências
-- ---------------------------------------------------------------------------
create table public.recurrences (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  kind text not null check (kind in ('income', 'expense')),
  description text not null check (char_length(description) between 1 and 120),
  amount_cents bigint not null check (amount_cents > 0),
  category_id uuid not null references public.categories(id) on delete restrict,
  payment_method text check (payment_method in ('cash','pix','debit','credit','bank_transfer','other')),
  frequency text not null check (frequency in ('weekly', 'monthly', 'yearly')),
  due_day smallint not null check (due_day between 0 and 31),
  start_date date not null,
  end_date date check (end_date is null or end_date >= start_date),
  active boolean not null default true,
  generated_until date,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Lançamentos
-- ---------------------------------------------------------------------------
create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  kind text not null check (kind in ('income', 'expense', 'refund', 'transfer')),
  description text not null check (char_length(description) between 1 and 120),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents <= 99999999999),
  date date not null,
  category_id uuid references public.categories(id) on delete restrict,
  payment_method text check (payment_method in ('cash','pix','debit','credit','bank_transfer','other')),
  status text not null default 'done' check (status in ('pending', 'done')),
  notes text check (notes is null or char_length(notes) <= 1000),
  from_account_id uuid references public.accounts(id) on delete set null,
  to_account_id uuid references public.accounts(id) on delete set null,
  recurrence_id uuid references public.recurrences(id) on delete set null,
  occurrence_date date,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Receitas, despesas e estornos exigem categoria; transferências não usam.
  check ((kind = 'transfer') = (category_id is null)),
  -- Uma recorrência gera no máximo um lançamento por data.
  unique (recurrence_id, occurrence_date)
);
create index on public.transactions (household_id, date desc);
create index on public.transactions (category_id);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger transactions_touch before update on public.transactions
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Orçamento mensal (separado do histórico)
-- ---------------------------------------------------------------------------
create table public.budgets (
  household_id uuid not null references public.households(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  total_limit_cents bigint check (total_limit_cents is null or total_limit_cents >= 0),
  savings_goal_cents bigint check (savings_goal_cents is null or savings_goal_cents >= 0),
  warn_pct smallint not null default 80 check (warn_pct between 1 and 100),
  primary key (household_id, month)
);

create table public.budget_categories (
  household_id uuid not null references public.households(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  category_id uuid not null references public.categories(id) on delete cascade,
  limit_cents bigint not null check (limit_cents >= 0),
  primary key (household_id, month, category_id)
);

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.categories enable row level security;
alter table public.accounts enable row level security;
alter table public.account_snapshots enable row level security;
alter table public.recurrences enable row level security;
alter table public.transactions enable row level security;
alter table public.budgets enable row level security;
alter table public.budget_categories enable row level security;

create policy households_select on public.households for select using (public.is_member(id));
create policy households_update on public.households for update using (public.is_member(id)) with check (public.is_member(id));

create policy members_select on public.household_members for select using (public.is_member(household_id));
create policy members_leave on public.household_members for delete using (user_id = auth.uid());

do $$
declare t text;
begin
  foreach t in array array['categories','accounts','account_snapshots','recurrences','transactions','budgets','budget_categories'] loop
    execute format('create policy %I on public.%I for all using (public.is_member(household_id)) with check (public.is_member(household_id))', t || '_member_all', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Funções chamadas pelo app
-- ---------------------------------------------------------------------------

-- Cria a casa, adiciona o usuário como membro e semeia as categorias padrão.
create or replace function public.create_household(p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into households (name, invite_code)
    values (p_name, upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)))
    returning id into hid;
  insert into household_members (household_id, user_id) values (hid, auth.uid());
  insert into categories (household_id, kind, name, icon, color, sort) values
    (hid, 'expense', 'Moradia', 'home', '#257de0', 1),
    (hid, 'expense', 'Alimentação', 'utensils', '#f47230', 2),
    (hid, 'expense', 'Transporte', 'car', '#00b894', 3),
    (hid, 'expense', 'Saúde', 'heart-pulse', '#f2a600', 4),
    (hid, 'expense', 'Lazer', 'party-popper', '#ee7fac', 5),
    (hid, 'expense', 'Assinaturas', 'repeat', '#008a17', 6),
    (hid, 'expense', 'Educação', 'graduation-cap', '#6a4ce2', 7),
    (hid, 'expense', 'Compras pessoais', 'shopping-bag', '#ec4647', 8),
    (hid, 'expense', 'Financeiro', 'landmark', '#1b64be', 9),
    (hid, 'expense', 'Outros', 'ellipsis', '#808080', 10),
    (hid, 'income', 'Salário', 'briefcase', '#257de0', 1),
    (hid, 'income', 'Renda extra', 'sparkles', '#00b894', 2),
    (hid, 'income', 'Serviços', 'wrench', '#f47230', 3),
    (hid, 'income', 'Rendimentos', 'trending-up', '#008a17', 4),
    (hid, 'income', 'Reembolsos', 'undo-2', '#6a4ce2', 5),
    (hid, 'income', 'Outros', 'ellipsis', '#808080', 6);
  return hid;
end;
$$;

-- Entra numa casa existente pelo código de convite.
create or replace function public.join_household(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into hid from households where invite_code = upper(trim(p_code));
  if hid is null then raise exception 'invalid invite code'; end if;
  insert into household_members (household_id, user_id) values (hid, auth.uid())
    on conflict do nothing;
  return hid;
end;
$$;

-- Gera um novo código de convite (invalida o anterior).
create or replace function public.rotate_invite_code(p_household uuid)
returns text language plpgsql security definer set search_path = public as $$
declare code text;
begin
  if not public.is_member(p_household) then raise exception 'forbidden'; end if;
  code := upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8));
  update households set invite_code = code where id = p_household;
  return code;
end;
$$;

-- Restaura um backup completo numa única transação (tudo ou nada).
create or replace function public.restore_household(p_household uuid, p_data jsonb)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'forbidden'; end if;

  delete from transactions where household_id = p_household;
  delete from budget_categories where household_id = p_household;
  delete from budgets where household_id = p_household;
  delete from recurrences where household_id = p_household;
  delete from account_snapshots where household_id = p_household;
  delete from accounts where household_id = p_household;
  delete from categories where household_id = p_household;

  insert into categories (id, household_id, kind, name, icon, color, archived, sort)
    select id, p_household, kind, name, icon, color, archived, sort
    from jsonb_populate_recordset(null::categories, p_data->'categories');

  insert into accounts (id, household_id, kind, name, institution, investment_type, invested_cents, current_cents, updated_on, archived)
    select id, p_household, kind, name, institution, investment_type, invested_cents, current_cents, updated_on, archived
    from jsonb_populate_recordset(null::accounts, p_data->'accounts');

  insert into account_snapshots (id, household_id, account_id, date, value_cents)
    select id, p_household, account_id, date, value_cents
    from jsonb_populate_recordset(null::account_snapshots, p_data->'account_snapshots');

  insert into recurrences (id, household_id, kind, description, amount_cents, category_id, payment_method, frequency, due_day, start_date, end_date, active, generated_until)
    select id, p_household, kind, description, amount_cents, category_id, payment_method, frequency, due_day, start_date, end_date, active, generated_until
    from jsonb_populate_recordset(null::recurrences, p_data->'recurrences');

  insert into transactions (id, household_id, kind, description, amount_cents, date, category_id, payment_method, status, notes, from_account_id, to_account_id, recurrence_id, occurrence_date, created_by, created_at)
    select id, p_household, kind, description, amount_cents, date, category_id, payment_method, status, notes, from_account_id, to_account_id, recurrence_id, occurrence_date, created_by, coalesce(created_at, now())
    from jsonb_populate_recordset(null::transactions, p_data->'transactions');

  insert into budgets (household_id, month, total_limit_cents, savings_goal_cents, warn_pct)
    select p_household, month, total_limit_cents, savings_goal_cents, coalesce(warn_pct, 80)
    from jsonb_populate_recordset(null::budgets, p_data->'budgets');

  insert into budget_categories (household_id, month, category_id, limit_cents)
    select p_household, month, category_id, limit_cents
    from jsonb_populate_recordset(null::budget_categories, p_data->'budget_categories');
end;
$$;

grant execute on function public.create_household(text) to authenticated;
grant execute on function public.join_household(text) to authenticated;
grant execute on function public.rotate_invite_code(uuid) to authenticated;
grant execute on function public.restore_household(uuid, jsonb) to authenticated;

-- Atualizações em tempo real (os dois aparelhos veem as mudanças na hora).
alter publication supabase_realtime add table public.transactions, public.categories, public.budgets,
  public.budget_categories, public.recurrences, public.accounts, public.account_snapshots;
