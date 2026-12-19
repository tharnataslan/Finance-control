/** Validação dos registros (formulários, dados vindos do servidor e restauração de backup). */
import { isValidISODate } from '../lib/dates';
import { MAX_CENTS } from '../lib/money';
import { UUID_RE } from './ids';
import type { TableName } from './types';

type Rule = (v: unknown) => boolean;

const isStr: Rule = (v) => typeof v === 'string';
const nonEmpty: Rule = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 200;
const text: Rule = (v) => typeof v === 'string' && v.length <= 2000;
const bool: Rule = (v) => typeof v === 'boolean';
const cents: Rule = (v) => Number.isSafeInteger(v) && Math.abs(v as number) <= MAX_CENTS;
const posCents: Rule = (v) => cents(v) && (v as number) >= 0;
const uuid: Rule = (v) => typeof v === 'string' && UUID_RE.test(v);
const date: Rule = (v) => typeof v === 'string' && isValidISODate(v);
const month: Rule = (v) => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const day: Rule = (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 31;
const int = (min: number, max: number): Rule => (v) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const oneOf = (...vals: string[]): Rule => (v) => typeof v === 'string' && vals.includes(v);
const nullable = (r: Rule): Rule => (v) => v === null || r(v);
/** Campo acrescentado depois: registros antigos não o têm. */
const optional = (r: Rule): Rule => (v) => v === undefined || v === null || r(v);

const base = { id: uuid, createdAt: isStr };

export const SCHEMAS: Record<TableName, Record<string, Rule>> = {
  settings: { ...base, initialBalanceCents: cents, monthlyBudgetCents: nullable(posCents) },
  categories: {
    ...base,
    kind: oneOf('income', 'expense'),
    name: nonEmpty,
    color: (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v),
    icon: (v) => typeof v === 'string' && v.length <= 40,
    archived: bool,
    budgetCents: nullable(posCents),
    sort: int(0, 100000),
  },
  cards: { ...base, name: nonEmpty, limitCents: posCents, closingDay: day, dueDay: day, archived: bool },
  transactions: {
    ...base,
    kind: oneOf('income', 'expense', 'adjustment'),
    description: text,
    amountCents: cents,
    date,
    categoryId: nullable(uuid),
    method: oneOf('cash', 'card'),
    status: oneOf('paid', 'pending'),
    cardId: nullable(uuid),
    installments: int(1, 120),
    paidInstallments: int(0, 119),
    activeInstallments: nullable(int(0, 120)),
    notes: text,
    recurrenceId: nullable(uuid),
    occurrenceMonth: nullable(month),
    firstInvoiceMonth: optional(month),
  },
  recurrences: {
    ...base,
    kind: oneOf('income', 'expense'),
    description: nonEmpty,
    amountCents: posCents,
    variable: bool,
    categoryId: nullable(uuid),
    method: oneOf('cash', 'card'),
    cardId: nullable(uuid),
    day,
    startMonth: month,
    endMonth: nullable(month),
    notes: text,
    splitFrom: optional(uuid),
  },
  invoice_payments: { ...base, cardId: uuid, invoiceMonth: month, amountCents: posCents, date },
  investments: { ...base, type: oneOf('contribution', 'withdrawal', 'valuation'), amountCents: posCents, date, affectsBalance: bool, notes: text },
  goals: {
    ...base,
    name: nonEmpty,
    targetCents: posCents,
    savedCents: posCents,
    deadline: nullable(date),
    monthlyCents: nullable(posCents),
    archived: bool,
  },
};

/** Lista os campos inválidos (vazia = válido). Campos extras são rejeitados. */
export function validateRecord(table: TableName, rec: unknown): string[] {
  const schema = SCHEMAS[table];
  if (!schema) return ['tabela desconhecida'];
  if (!rec || typeof rec !== 'object') return ['registro inválido'];
  const r = rec as Record<string, unknown>;
  const errors: string[] = [];
  for (const [k, rule] of Object.entries(schema)) if (!rule(r[k])) errors.push(k);
  for (const k of Object.keys(r)) if (!(k in schema)) errors.push(`campo desconhecido: ${k}`);
  if (table === 'transactions' && errors.length === 0) {
    if (r.kind === 'expense' && r.method === 'card' && !r.cardId) errors.push('cardId');
    if (r.kind !== 'adjustment' && (r.amountCents as number) < 0) errors.push('amountCents');
    if ((r.paidInstallments as number) >= (r.installments as number)) errors.push('paidInstallments');
  }
  if (table === 'recurrences' && errors.length === 0) {
    if (r.method === 'card' && !r.cardId) errors.push('cardId');
    if (r.endMonth && (r.endMonth as string) < (r.startMonth as string)) errors.push('endMonth');
  }
  return errors;
}

export const FIELDS: Record<TableName, string[]> = Object.fromEntries(
  Object.entries(SCHEMAS).map(([t, s]) => [t, Object.keys(s)]),
) as Record<TableName, string[]>;
