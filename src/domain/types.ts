/**
 * Modelo de dados do aplicativo.
 * Dinheiro: sempre centavos inteiros (Cents). Datas: "AAAA-MM-DD" locais. Meses: "AAAA-MM".
 * Todo registro sincronizado tem `id` (UUID) e `createdAt` (ISO, apenas para ordenação estável).
 */
import type { Cents } from '../lib/money';
import type { ISODate, MonthKey } from '../lib/dates';

export type { Cents, ISODate, MonthKey };

export type TableName =
  | 'settings'
  | 'categories'
  | 'cards'
  | 'transactions'
  | 'recurrences'
  | 'invoice_payments'
  | 'investments'
  | 'goals';

export const TABLES: TableName[] = [
  'settings',
  'categories',
  'cards',
  'transactions',
  'recurrences',
  'invoice_payments',
  'investments',
  'goals',
];

export interface BaseRecord {
  id: string;
  createdAt: string;
}

/** Registro único de configurações (id fixo SETTINGS_ID). */
export interface Settings extends BaseRecord {
  /** Saldo disponível antes do primeiro lançamento registrado. Não é receita. */
  initialBalanceCents: Cents;
  /** Limite geral mensal de despesas (null = não configurado). */
  monthlyBudgetCents: Cents | null;
}

export type FlowKind = 'income' | 'expense';

export interface Category extends BaseRecord {
  kind: FlowKind;
  name: string;
  color: string;
  icon: string;
  archived: boolean;
  /** Limite mensal opcional da categoria (somente despesas). */
  budgetCents: Cents | null;
  sort: number;
}

export interface Card extends BaseRecord {
  name: string;
  limitCents: Cents;
  closingDay: number; // 1..31
  dueDay: number; // 1..31
  archived: boolean;
}

export type PaymentMethod = 'cash' | 'card';
export type TxStatus = 'paid' | 'pending';

/**
 * Lançamento.
 * - income: receita (status paid = recebida).
 * - expense + cash: despesa à vista (status paid = paga).
 * - expense + card: compra no cartão; amountCents = valor TOTAL; gera `installments` parcelas,
 *   cada uma contabilizada no mês da respectiva fatura. `status` não se aplica.
 * - adjustment: ajuste do saldo disponível (valor com sinal). Não é receita nem despesa.
 */
export interface Transaction extends BaseRecord {
  kind: FlowKind | 'adjustment';
  description: string;
  amountCents: Cents;
  date: ISODate;
  categoryId: string | null;
  method: PaymentMethod;
  status: TxStatus;
  cardId: string | null;
  installments: number; // >= 1
  /** Parcelas já quitadas antes de usar o app (compras preexistentes). */
  paidInstallments: number;
  /** Se definido, a compra foi encerrada e só as parcelas 1..activeInstallments valem. */
  activeInstallments: number | null;
  notes: string;
  /** Ocorrência materializada de uma recorrência. */
  recurrenceId: string | null;
  occurrenceMonth: MonthKey | null;
  /**
   * Compras no cartão: fatura da 1ª parcela, fixada quando uma fatura dela é paga. Assim, mudar o
   * fechamento do cartão não altera faturas já pagas. Ausente/null = calculada pela data da compra.
   */
  firstInvoiceMonth?: MonthKey | null;
}

export interface Recurrence extends BaseRecord {
  kind: FlowKind;
  description: string;
  amountCents: Cents;
  /** Valor variável: o valor é uma estimativa e é corrigido na confirmação. */
  variable: boolean;
  categoryId: string | null;
  method: PaymentMethod;
  cardId: string | null;
  day: number; // 1..31
  startMonth: MonthKey;
  endMonth: MonthKey | null;
  notes: string;
  /**
   * Série criada por "este e os próximos": id da série anterior. Só vale enquanto a anterior termina
   * no mês imediatamente antes do início desta (evita duas séries após edições simultâneas).
   */
  splitFrom?: string | null;
}

export interface InvoicePayment extends BaseRecord {
  cardId: string;
  invoiceMonth: MonthKey; // mês de vencimento da fatura
  amountCents: Cents;
  date: ISODate;
}

export type InvestmentType = 'contribution' | 'withdrawal' | 'valuation';

export interface Investment extends BaseRecord {
  type: InvestmentType;
  /** contribution/withdrawal: valor movimentado; valuation: valor TOTAL atual do patrimônio investido. */
  amountCents: Cents;
  date: ISODate;
  /** Aporte saiu do saldo disponível / resgate voltou para o saldo disponível. */
  affectsBalance: boolean;
  notes: string;
}

export interface Goal extends BaseRecord {
  name: string;
  targetCents: Cents;
  savedCents: Cents;
  deadline: ISODate | null;
  monthlyCents: Cents | null;
  archived: boolean;
}

export interface RecordMap {
  settings: Settings;
  categories: Category;
  cards: Card;
  transactions: Transaction;
  recurrences: Recurrence;
  invoice_payments: InvoicePayment;
  investments: Investment;
  goals: Goal;
}

/** Estado completo (somente registros não excluídos). */
export interface FinanceState {
  settings: Settings | null;
  categories: Category[];
  cards: Card[];
  transactions: Transaction[];
  recurrences: Recurrence[];
  invoicePayments: InvoicePayment[];
  investments: Investment[];
  goals: Goal[];
  /** IDs de lançamentos excluídos (para ocorrências de recorrência não reaparecerem). */
  deletedTransactionIds: Set<string>;
  /** Registros criados neste aparelho e ainda não confirmados pelo servidor. */
  unsyncedIds?: Set<string>;
}

export const SETTINGS_ID = '00000000-0000-4000-8000-000000000001';
