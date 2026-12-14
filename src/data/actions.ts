import { useMemo } from 'react';
import { supabase } from './supabase';
import { useStore } from './store';
import type { Account, Budget, Category, Recurrence, Transaction } from './types';
import { addDays, todayISO, type MonthKey } from '../lib/dates';

export type TxInput = Pick<
  Transaction,
  'kind' | 'description' | 'amount_cents' | 'date' | 'category_id' | 'payment_method' | 'status' | 'notes' | 'from_account_id' | 'to_account_id'
>;

export type CategoryInput = Pick<Category, 'kind' | 'name' | 'icon' | 'color'>;
export type RecurrenceInput = Omit<Recurrence, 'id' | 'household_id' | 'generated_until'>;
export type AccountInput = Pick<Account, 'kind' | 'name' | 'institution' | 'investment_type' | 'invested_cents' | 'current_cents' | 'updated_on'>;

/** Normaliza texto para comparar duplicidades. */
export const norm = (s: string) => s.trim().toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ');

/** Todas as operações de escrita do app, num só lugar. */
export function useActions() {
  const { data, mutate } = useStore();
  const hid = data.household.id;

  return useMemo(
    () => ({
      // ------------------------------------------------------------ lançamentos
      findDuplicate(input: TxInput, ignoreId?: string): Transaction | undefined {
        return data.transactions.find(
          (t) =>
            t.id !== ignoreId &&
            t.kind === input.kind &&
            t.amount_cents === input.amount_cents &&
            t.date === input.date &&
            norm(t.description) === norm(input.description),
        );
      },
      createTx: (input: TxInput) =>
        mutate(['transactions'], () => supabase.from('transactions').insert({ ...input, household_id: hid }).select().single()),
      updateTx: (id: string, input: Partial<TxInput>) =>
        mutate(['transactions'], () => supabase.from('transactions').update(input).eq('id', id).select().single()),
      deleteTx: (id: string) => mutate(['transactions'], () => supabase.from('transactions').delete().eq('id', id)),
      /** Reinsere um lançamento excluído (botão "Desfazer"), mantendo o mesmo id. */
      restoreTx: (t: Transaction) => {
        const { created_at: _c, updated_at: _u, ...rest } = t;
        return mutate(['transactions'], () => supabase.from('transactions').insert(rest));
      },
      setTxStatus: (ids: string[], status: Transaction['status']) =>
        mutate(['transactions'], () => supabase.from('transactions').update({ status }).in('id', ids)),

      // ------------------------------------------------------------ categorias
      createCategory: (input: CategoryInput) => {
        const sort = Math.max(0, ...data.categories.filter((c) => c.kind === input.kind).map((c) => c.sort)) + 1;
        return mutate(['categories'], () => supabase.from('categories').insert({ ...input, sort, household_id: hid }).select().single());
      },
      updateCategory: (id: string, input: Partial<CategoryInput & { archived: boolean }>) =>
        mutate(['categories'], () => supabase.from('categories').update(input).eq('id', id)),
      categoryUsage(id: string) {
        return {
          transactions: data.transactions.filter((t) => t.category_id === id).length,
          recurrences: data.recurrences.filter((r) => r.category_id === id).length,
        };
      },
      deleteCategory: (id: string) => mutate(['categories', 'budget_categories'], () => supabase.from('categories').delete().eq('id', id)),

      // ------------------------------------------------------------ orçamento
      saveBudget: (month: MonthKey, b: Pick<Budget, 'total_limit_cents' | 'savings_goal_cents' | 'warn_pct'>, lines: { category_id: string; limit_cents: number }[]) =>
        mutate(['budgets', 'budget_categories'], async () => {
          const up = await supabase.from('budgets').upsert({ household_id: hid, month, ...b });
          if (up.error) return up;
          const del = await supabase.from('budget_categories').delete().eq('household_id', hid).eq('month', month);
          if (del.error) return del;
          if (!lines.length) return { data: null, error: null };
          return supabase.from('budget_categories').insert(lines.map((l) => ({ ...l, household_id: hid, month })));
        }),
      copyBudget: (from: MonthKey, to: MonthKey) =>
        mutate(['budgets', 'budget_categories'], async () => {
          const src = data.budgets.find((b) => b.month === from);
          const lines = data.budgetCategories.filter((l) => l.month === from);
          if (!src && !lines.length) return { data: null, error: new Error('O mês anterior não tem orçamento definido.') };
          const up = await supabase.from('budgets').upsert({
            household_id: hid,
            month: to,
            total_limit_cents: src?.total_limit_cents ?? null,
            savings_goal_cents: src?.savings_goal_cents ?? null,
            warn_pct: src?.warn_pct ?? 80,
          });
          if (up.error) return up;
          await supabase.from('budget_categories').delete().eq('household_id', hid).eq('month', to);
          if (!lines.length) return { data: null, error: null };
          return supabase.from('budget_categories').insert(lines.map((l) => ({ household_id: hid, month: to, category_id: l.category_id, limit_cents: l.limit_cents })));
        }),

      // ------------------------------------------------------------ recorrências
      createRecurrence: (input: RecurrenceInput) =>
        mutate(['recurrences'], () => supabase.from('recurrences').insert({ ...input, household_id: hid }).select().single()),
      /**
       * Atualiza a recorrência e aplica a mudança aos lançamentos FUTUROS ainda
       * pendentes. Lançamentos passados ou já confirmados não são alterados.
       */
      updateRecurrence: (id: string, input: RecurrenceInput) =>
        mutate(['recurrences', 'transactions'], async () => {
          const today = todayISO();
          const r = await supabase.from('recurrences').update(input).eq('id', id);
          if (r.error) return r;
          // Remove previsões futuras pendentes e deixa o gerador recriar com os novos dados.
          const del = await supabase.from('transactions').delete().eq('recurrence_id', id).eq('status', 'pending').gte('date', today);
          if (del.error) return del;
          return supabase.from('recurrences').update({ generated_until: addDays(today, -1) }).eq('id', id);
        }),
      deleteRecurrence: (id: string, removeFuturePending: boolean) =>
        mutate(['recurrences', 'transactions'], async () => {
          if (removeFuturePending) {
            const del = await supabase.from('transactions').delete().eq('recurrence_id', id).eq('status', 'pending').gte('date', todayISO());
            if (del.error) return del;
          }
          return supabase.from('recurrences').delete().eq('id', id);
        }),

      // ------------------------------------------------------------ patrimônio
      createAccount: (input: AccountInput) =>
        mutate(['accounts', 'account_snapshots'], async () => {
          const res = await supabase.from('accounts').insert({ ...input, household_id: hid }).select().single();
          if (res.error) return res;
          return supabase
            .from('account_snapshots')
            .upsert({ household_id: hid, account_id: res.data.id, date: input.updated_on, value_cents: input.current_cents }, { onConflict: 'account_id,date' });
        }),
      updateAccount: (id: string, input: AccountInput) =>
        mutate(['accounts', 'account_snapshots'], async () => {
          // Um valor com data anterior à última atualização só entra no histórico.
          const old = data.accounts.find((a) => a.id === id);
          const isLatest = !old || input.updated_on >= old.updated_on;
          const patch = isLatest ? input : { name: input.name, institution: input.institution, investment_type: input.investment_type, invested_cents: input.invested_cents };
          const res = await supabase.from('accounts').update(patch).eq('id', id);
          if (res.error) return res;
          return supabase
            .from('account_snapshots')
            .upsert({ household_id: hid, account_id: id, date: input.updated_on, value_cents: input.current_cents }, { onConflict: 'account_id,date' });
        }),
      /** Arquiva: registra valor zero na data de hoje para o histórico refletir a saída. */
      archiveAccount: (id: string) =>
        mutate(['accounts', 'account_snapshots'], async () => {
          const today = todayISO();
          const res = await supabase.from('accounts').update({ archived: true, current_cents: 0, updated_on: today }).eq('id', id);
          if (res.error) return res;
          return supabase.from('account_snapshots').upsert({ household_id: hid, account_id: id, date: today, value_cents: 0 }, { onConflict: 'account_id,date' });
        }),
      deleteAccount: (id: string) => mutate(['accounts', 'account_snapshots', 'transactions'], () => supabase.from('accounts').delete().eq('id', id)),

      // ------------------------------------------------------------ casa
      renameHousehold: (name: string) => mutate(['households'], () => supabase.from('households').update({ name }).eq('id', hid)),
      rotateInvite: () => mutate(['households'], () => supabase.rpc('rotate_invite_code', { p_household: hid })),
      markBackup: () => mutate(['households'], () => supabase.from('households').update({ last_backup_at: new Date().toISOString() }).eq('id', hid)),
      restore: (payload: unknown) =>
        mutate(['categories', 'transactions', 'budgets', 'budget_categories', 'recurrences', 'accounts', 'account_snapshots'], () =>
          supabase.rpc('restore_household', { p_household: hid, p_data: payload }),
        ),
    }),
    [data, hid, mutate],
  );
}
