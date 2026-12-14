import type { Cents } from '../lib/money';
import type { ISODate, MonthKey } from '../lib/dates';

export type TxKind = 'income' | 'expense' | 'refund' | 'transfer';
export type TxStatus = 'pending' | 'done';
export type CategoryKind = 'income' | 'expense';
export type PaymentMethod = 'cash' | 'pix' | 'debit' | 'credit' | 'bank_transfer' | 'other';
export type Frequency = 'weekly' | 'monthly' | 'yearly';
export type AccountKind = 'checking' | 'emergency' | 'investment' | 'other_asset' | 'debt';

export interface Category {
  id: string;
  household_id: string;
  kind: CategoryKind;
  name: string;
  icon: string;
  color: string;
  archived: boolean;
  sort: number;
}

export interface Transaction {
  id: string;
  household_id: string;
  kind: TxKind;
  description: string;
  amount_cents: Cents; // sempre positivo; o sinal vem do tipo
  date: ISODate;
  category_id: string | null; // null apenas em transferências
  payment_method: PaymentMethod | null;
  status: TxStatus;
  notes: string | null;
  from_account_id: string | null;
  to_account_id: string | null;
  recurrence_id: string | null;
  occurrence_date: ISODate | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Budget {
  household_id: string;
  month: MonthKey;
  total_limit_cents: Cents | null;
  savings_goal_cents: Cents | null;
  warn_pct: number; // alerta de proximidade (ex.: 80)
}

export interface BudgetCategory {
  household_id: string;
  month: MonthKey;
  category_id: string;
  limit_cents: Cents;
}

export interface Recurrence {
  id: string;
  household_id: string;
  kind: 'income' | 'expense';
  description: string;
  amount_cents: Cents;
  category_id: string;
  payment_method: PaymentMethod | null;
  frequency: Frequency;
  due_day: number; // dia do mês (mensal/anual) ou dia da semana 0-6 (semanal)
  start_date: ISODate;
  end_date: ISODate | null;
  active: boolean;
  generated_until: ISODate | null;
}

export interface Account {
  id: string;
  household_id: string;
  kind: AccountKind;
  name: string;
  institution: string | null;
  investment_type: string | null;
  invested_cents: Cents | null; // valor aplicado (investimentos)
  current_cents: Cents; // valor atual (dívidas: saldo devedor, positivo)
  updated_on: ISODate;
  archived: boolean;
}

export interface AccountSnapshot {
  id: string;
  household_id: string;
  account_id: string;
  date: ISODate;
  value_cents: Cents;
}

export interface Household {
  id: string;
  name: string;
  invite_code: string;
  last_backup_at: string | null;
}

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'Dinheiro',
  pix: 'Pix',
  debit: 'Cartão de débito',
  credit: 'Cartão de crédito',
  bank_transfer: 'Transferência bancária',
  other: 'Outros',
};

export const KIND_LABELS: Record<TxKind, string> = {
  income: 'Receita',
  expense: 'Despesa',
  refund: 'Estorno',
  transfer: 'Transferência',
};

export const STATUS_LABELS = {
  income: { pending: 'A receber', done: 'Recebido' },
  expense: { pending: 'Pendente', done: 'Pago' },
  refund: { pending: 'A receber', done: 'Recebido' },
  transfer: { pending: 'Agendada', done: 'Realizada' },
} as const;

export const ACCOUNT_KIND_LABELS: Record<AccountKind, string> = {
  checking: 'Conta / saldo',
  emergency: 'Reserva de emergência',
  investment: 'Investimento',
  other_asset: 'Outro ativo',
  debt: 'Dívida',
};

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  weekly: 'Semanal',
  monthly: 'Mensal',
  yearly: 'Anual',
};
