import { newId } from '../src/domain/ids';
import { buildLedger } from '../src/domain/ledger';
import { createEntry, type Change, type NewEntryInput } from '../src/domain/operations';
import { SETTINGS_ID, type Card, type FinanceState, type Recurrence, type Transaction } from '../src/domain/types';
import { defaultCategories } from '../src/domain/defaults';

export const cats = defaultCategories();
export const FOOD = cats.find((c) => c.name === 'Alimentação')!.id;
export const HOME = cats.find((c) => c.name === 'Moradia')!.id;
export const SALARY = cats.find((c) => c.name === 'Salário')!.id;

let seq = 0;
const ts = () => new Date(Date.UTC(2026, 0, 1, 0, 0, seq++)).toISOString();

export function emptyState(): FinanceState {
  return {
    settings: null,
    categories: [...cats],
    cards: [],
    transactions: [],
    recurrences: [],
    invoicePayments: [],
    investments: [],
    goals: [],
    deletedTransactionIds: new Set(),
  };
}

export function withInitial(state: FinanceState, cents: number, budget: number | null = null): FinanceState {
  state.settings = { id: SETTINGS_ID, createdAt: ts(), initialBalanceCents: cents, monthlyBudgetCents: budget };
  return state;
}

export function tx(p: Partial<Transaction>): Transaction {
  return {
    id: newId(),
    createdAt: ts(),
    kind: 'expense',
    description: 'x',
    amountCents: 0,
    date: '2026-12-10',
    categoryId: FOOD,
    method: 'cash',
    status: 'paid',
    cardId: null,
    installments: 1,
    paidInstallments: 0,
    activeInstallments: null,
    notes: '',
    recurrenceId: null,
    occurrenceMonth: null,
    ...p,
  };
}

export function card(p: Partial<Card> = {}): Card {
  return { id: newId(), createdAt: ts(), name: 'Cartão', limitCents: 500000, closingDay: 3, dueDay: 10, archived: false, ...p };
}

export function rec(p: Partial<Recurrence>): Recurrence {
  return {
    id: newId(),
    createdAt: ts(),
    kind: 'expense',
    description: 'Aluguel',
    amountCents: 200000,
    variable: false,
    categoryId: HOME,
    method: 'cash',
    cardId: null,
    day: 5,
    startMonth: '2026-12',
    endMonth: null,
    notes: '',
    ...p,
  };
}

/** Aplica mudanças a um estado em memória (igual à camada de dados faz). */
export function apply(state: FinanceState, changes: Change[]): FinanceState {
  const next: FinanceState = {
    ...state,
    categories: [...state.categories],
    cards: [...state.cards],
    transactions: [...state.transactions],
    recurrences: [...state.recurrences],
    invoicePayments: [...state.invoicePayments],
    investments: [...state.investments],
    goals: [...state.goals],
    deletedTransactionIds: new Set(state.deletedTransactionIds),
  };
  const key = {
    categories: 'categories',
    cards: 'cards',
    transactions: 'transactions',
    recurrences: 'recurrences',
    invoice_payments: 'invoicePayments',
    investments: 'investments',
    goals: 'goals',
  } as const;
  for (const c of changes) {
    if (c.table === 'settings') {
      next.settings = c.deleted ? null : (c.record as FinanceState['settings']);
      continue;
    }
    const k = key[c.table];
    const list = next[k] as { id: string }[];
    const i = list.findIndex((r) => r.id === c.record.id);
    if (i >= 0) list.splice(i, 1);
    if (!c.deleted) list.push(c.record);
    if (c.table === 'transactions') {
      if (c.deleted) next.deletedTransactionIds.add(c.record.id);
      else next.deletedTransactionIds.delete(c.record.id);
    }
  }
  return next;
}

export const NOW = new Date(2026, 11, 18, 12, 0, 0); // 18/12/2026 local
export const ledger = (s: FinanceState, now = NOW) => buildLedger(s, now);

export function entry(p: Partial<NewEntryInput>): NewEntryInput {
  return {
    kind: 'expense',
    amountCents: 1000,
    description: 'Mercado',
    categoryId: FOOD,
    method: 'cash',
    cardId: null,
    installments: 1,
    paidInstallments: 0,
    date: '2026-12-18',
    status: 'paid',
    notes: '',
    recurring: false,
    variable: false,
    ...p,
  };
}
export { createEntry };
