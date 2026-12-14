import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { friendlyError, supabase } from './supabase';
import type { Account, AccountSnapshot, Budget, BudgetCategory, Category, Household, Recurrence, Transaction } from './types';
import { pendingOccurrences } from '../finance/recurrence';
import { todayISO } from '../lib/dates';

// ---------------------------------------------------------------------------
// Autenticação
// ---------------------------------------------------------------------------

interface AuthState {
  session: Session | null;
  loading: boolean;
}

const AuthCtx = createContext<AuthState>({ session: null, loading: true });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ session: null, loading: true });
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setState({ session: data.session, loading: false }));
    const { data } = supabase.auth.onAuthStateChange((_e, session) => setState({ session, loading: false }));
    return () => data.subscription.unsubscribe();
  }, []);
  return <AuthCtx.Provider value={state}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);

// ---------------------------------------------------------------------------
// Dados da casa
// ---------------------------------------------------------------------------

export interface DataState {
  household: Household;
  userId: string;
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  budgetCategories: BudgetCategory[];
  recurrences: Recurrence[];
  accounts: Account[];
  snapshots: AccountSnapshot[];
}

type TableName =
  | 'categories'
  | 'transactions'
  | 'budgets'
  | 'budget_categories'
  | 'recurrences'
  | 'accounts'
  | 'account_snapshots'
  | 'households';

const STATE_KEY: Record<Exclude<TableName, 'households'>, keyof DataState> = {
  categories: 'categories',
  transactions: 'transactions',
  budgets: 'budgets',
  budget_categories: 'budgetCategories',
  recurrences: 'recurrences',
  accounts: 'accounts',
  account_snapshots: 'snapshots',
};

const ORDER: Record<Exclude<TableName, 'households'>, string> = {
  categories: 'sort',
  transactions: 'date',
  budgets: 'month',
  budget_categories: 'month',
  recurrences: 'description',
  accounts: 'name',
  account_snapshots: 'date',
};

/** Busca todas as linhas de uma tabela, em páginas (o Supabase limita 1000 por consulta). */
async function fetchAll<T>(table: Exclude<TableName, 'households'>, householdId: string): Promise<T[]> {
  const pageSize = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += pageSize) {
    let q = supabase.from(table).select('*').eq('household_id', householdId).order(ORDER[table], { ascending: true });
    // Ordem estável para paginação.
    if (table === 'transactions' || table === 'categories' || table === 'accounts' || table === 'account_snapshots' || table === 'recurrences')
      q = q.order('id', { ascending: true });
    const { data, error } = await q.range(from, from + pageSize - 1);
    if (error) throw error;
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < pageSize) break;
  }
  return out;
}

interface DataCtxValue {
  data: DataState | null;
  error: string | null;
  loading: boolean;
  reload: (tables?: TableName[]) => Promise<void>;
  /** Executa uma operação no banco e recarrega as tabelas afetadas. Lança erro amigável. */
  mutate: <R>(tables: TableName[], fn: () => PromiseLike<{ data: R; error: unknown }>) => Promise<R>;
}

const DataCtx = createContext<DataCtxValue | null>(null);

export function DataProvider({ household, userId, children }: { household: Household; userId: string; children: ReactNode }) {
  const [data, setData] = useState<DataState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const hid = household.id;

  const reload = useCallback(
    async (tables?: TableName[]) => {
      const all: TableName[] = ['households', ...(Object.keys(STATE_KEY) as TableName[])];
      const list = tables ?? all;
      try {
        const results = await Promise.all(
          list.map(async (t) => {
            if (t === 'households') {
              const { data: h, error: e } = await supabase.from('households').select('*').eq('id', hid).single();
              if (e) throw e;
              return [t, h] as const;
            }
            return [t, await fetchAll(t, hid)] as const;
          }),
        );
        setData((prev) => {
          const next: DataState = prev ?? {
            household,
            userId,
            categories: [],
            transactions: [],
            budgets: [],
            budgetCategories: [],
            recurrences: [],
            accounts: [],
            snapshots: [],
          };
          const patch: Partial<DataState> = {};
          for (const [t, rows] of results) {
            if (t === 'households') patch.household = rows as Household;
            else (patch as Record<string, unknown>)[STATE_KEY[t]] = rows;
          }
          return { ...next, ...patch };
        });
        setError(null);
      } catch (e) {
        setError(friendlyError(e));
      } finally {
        setLoading(false);
      }
    },
    [hid, household, userId],
  );

  // Carga inicial.
  useEffect(() => {
    reload();
  }, [reload]);

  // Gera lançamentos das recorrências sempre que elas mudam (idempotente).
  const generating = useRef(false);
  const recurrences = data?.recurrences;
  useEffect(() => {
    if (!recurrences || generating.current) return;
    generating.current = true;
    generateRecurring(recurrences, hid)
      .then((n) => (n > 0 ? reload(['transactions', 'recurrences']) : undefined))
      .finally(() => {
        generating.current = false;
      });
  }, [recurrences, hid, reload]);

  // Tempo real: mudanças feitas no outro aparelho aparecem aqui.
  useEffect(() => {
    const pending = new Set<TableName>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel = supabase.channel(`household-${hid}`);
    const queue = (table: TableName) => {
      pending.add(table);
      clearTimeout(timer);
      timer = setTimeout(() => {
        const list = [...pending];
        pending.clear();
        reload(list);
      }, 400);
    };
    for (const table of Object.keys(STATE_KEY) as TableName[]) {
      for (const event of ['INSERT', 'UPDATE'] as const)
        channel.on('postgres_changes', { event, schema: 'public', table, filter: `household_id=eq.${hid}` }, () => queue(table));
      // Exclusões não aceitam filtro no Supabase Realtime: escuta todas (só chegam as permitidas pelo RLS).
      channel.on('postgres_changes', { event: 'DELETE', schema: 'public', table }, () => queue(table));
    }
    channel.subscribe();
    // Ao voltar para o app (iPhone), sincroniza tudo.
    const onVisible = () => document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [hid, reload]);

  const mutate = useCallback(
    async <R,>(tables: TableName[], fn: () => PromiseLike<{ data: R; error: unknown }>) => {
      const { data: result, error: e } = await fn();
      if (e) throw new Error(friendlyError(e));
      await reload(tables);
      return result;
    },
    [reload],
  );

  const value = useMemo(() => ({ data, error, loading, reload, mutate }), [data, error, loading, reload, mutate]);
  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>;
}

export function useData() {
  const ctx = useContext(DataCtx);
  if (!ctx) throw new Error('useData fora do DataProvider');
  return ctx;
}

/** Atalho para telas: dados já carregados (o layout só renderiza telas quando data != null). */
export function useStore() {
  const ctx = useData();
  return { ...ctx, data: ctx.data! };
}

/**
 * Gera lançamentos pendentes das recorrências até o fim do mês seguinte.
 * A restrição única (recurrence_id, occurrence_date) no banco impede duplicatas,
 * mesmo se os dois aparelhos gerarem ao mesmo tempo.
 */
export async function generateRecurring(recurrences: Recurrence[], householdId: string): Promise<number> {
  const today = todayISO();
  let created = 0;
  for (const r of recurrences) {
    const dates = pendingOccurrences(r, today);
    if (!dates.length) continue;
    const rows = dates.map((d) => ({
      household_id: householdId,
      kind: r.kind,
      description: r.description,
      amount_cents: r.amount_cents,
      date: d,
      category_id: r.category_id,
      payment_method: r.payment_method,
      status: 'pending',
      recurrence_id: r.id,
      occurrence_date: d,
    }));
    const { error } = await supabase.from('transactions').upsert(rows, { onConflict: 'recurrence_id,occurrence_date', ignoreDuplicates: true });
    if (error) continue;
    await supabase.from('recurrences').update({ generated_until: dates[dates.length - 1] }).eq('id', r.id);
    created += rows.length;
  }
  return created;
}
