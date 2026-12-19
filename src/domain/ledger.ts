/**
 * Livro-razão derivado: expande ocorrências de recorrências (virtuais) e parcelas de cartão,
 * e monta as faturas. É a ÚNICA fonte de onde os cálculos financeiros leem.
 */
import { addMonths, currentMonth, dateInMonth, monthOf, todayISO, type ISODate, type MonthKey } from '../lib/dates';
import { invoiceClosingDate, invoiceDueDate, invoiceMonthFor, splitInstallments } from './cards';
import { occurrenceId } from './ids';
import type { Card, Category, Cents, FinanceState, Recurrence, Transaction } from './types';

/** Lançamento efetivo: real (salvo) ou virtual (ocorrência futura de recorrência ainda não salva). */
export type EffectiveTx = Transaction & { virtual: boolean };

export interface CardItem {
  purchase: EffectiveTx;
  cardId: string;
  invoiceMonth: MonthKey;
  amountCents: Cents;
  installment: number; // 1-based
  installments: number;
}

export type InvoiceStatus = 'open' | 'closed' | 'paid' | 'overdue' | 'empty';

export interface Invoice {
  cardId: string;
  month: MonthKey;
  totalCents: Cents;
  paidCents: Cents;
  /** Quanto falta pagar (nunca negativo). */
  openCents: Cents;
  closingDate: ISODate;
  dueDate: ISODate;
  status: InvoiceStatus;
  items: CardItem[];
}

export interface Ledger {
  today: ISODate;
  currentMonth: MonthKey;
  horizon: MonthKey;
  state: FinanceState;
  txs: EffectiveTx[];
  cardItems: CardItem[];
  invoices: Map<string, Invoice>;
  cardsById: Map<string, Card>;
  categoriesById: Map<string, Category>;
  /** Pagamentos acima do total das faturas, por cartão, ainda sem fatura seguinte para abater. */
  cardCredit: Map<string, Cents>;
}

export const invoiceKey = (cardId: string, month: MonthKey) => `${cardId}|${month}`;

/** Quantos meses à frente do mês atual as recorrências são expandidas. */
export const HORIZON_MONTHS = 14;

export function expandRecurrence(rec: Recurrence, from: MonthKey, to: MonthKey, state: FinanceState): EffectiveTx[] {
  const out: EffectiveTx[] = [];
  let m = rec.startMonth > from ? rec.startMonth : from;
  const last = rec.endMonth && rec.endMonth < to ? rec.endMonth : to;
  const realIds = new Set(state.transactions.map((t) => t.id));
  for (; m <= last; m = addMonths(m, 1)) {
    const id = occurrenceId(rec.id, m);
    if (realIds.has(id) || state.deletedTransactionIds.has(id)) continue;
    out.push(virtualOccurrence(rec, m));
  }
  return out;
}

export function virtualOccurrence(rec: Recurrence, m: MonthKey): EffectiveTx {
  return {
    id: occurrenceId(rec.id, m),
    createdAt: rec.createdAt,
    kind: rec.kind,
    description: rec.description,
    amountCents: rec.amountCents,
    date: dateInMonth(m, rec.day),
    categoryId: rec.categoryId,
    method: rec.kind === 'expense' ? rec.method : 'cash',
    status: 'pending',
    cardId: rec.kind === 'expense' && rec.method === 'card' ? rec.cardId : null,
    installments: 1,
    paidInstallments: 0,
    activeInstallments: null,
    notes: rec.notes,
    recurrenceId: rec.id,
    occurrenceMonth: m,
    virtual: true,
  };
}

/**
 * Uma série criada por "este e os próximos" só vale enquanto a série anterior termina no mês
 * imediatamente antes dela. Se os dois celulares dividiram a mesma série em meses diferentes, a
 * série anterior fica em conflito e só a divisão que prevaleceu gera lançamentos.
 */
export function splitIsCurrent(rec: Recurrence, recsById: Map<string, Recurrence>, depth = 0): boolean {
  if (!rec.splitFrom) return true;
  const parent = recsById.get(rec.splitFrom);
  if (!parent || depth > 50) return false;
  return parent.endMonth === addMonths(rec.startMonth, -1) && splitIsCurrent(parent, recsById, depth + 1);
}

export function isCardPurchase(t: Transaction): boolean {
  return t.kind === 'expense' && t.method === 'card' && !!t.cardId;
}

/** Parcelas de uma compra no cartão (já descontadas as quitadas antes do app e as encerradas). */
export function purchaseInstallments(t: EffectiveTx, card: Card): CardItem[] {
  const n = Math.max(1, t.installments);
  const amounts = splitInstallments(t.amountCents, n);
  const first = t.firstInvoiceMonth ?? invoiceMonthFor(t.date, card);
  const items: CardItem[] = [];
  for (let i = 1; i <= n; i++) {
    if (i <= t.paidInstallments) continue;
    if (t.activeInstallments !== null && i > t.activeInstallments) continue;
    items.push({
      purchase: t,
      cardId: card.id,
      invoiceMonth: addMonths(first, i - 1),
      amountCents: amounts[i - 1],
      installment: i,
      installments: n,
    });
  }
  return items;
}

export function buildLedger(state: FinanceState, now = new Date()): Ledger {
  const today = todayISO(now);
  const cur = currentMonth(now);
  const horizon = addMonths(cur, HORIZON_MONTHS);
  const cardsById = new Map(state.cards.map((c) => [c.id, c]));
  const categoriesById = new Map(state.categories.map((c) => [c.id, c]));

  const txs: EffectiveTx[] = state.transactions.map((t) => ({ ...t, virtual: false }));
  const recsById = new Map(state.recurrences.map((r) => [r.id, r]));
  for (const rec of state.recurrences) {
    if (rec.kind === 'expense' && rec.method === 'card' && (!rec.cardId || !cardsById.has(rec.cardId))) continue;
    if (!splitIsCurrent(rec, recsById)) continue;
    txs.push(...expandRecurrence(rec, rec.startMonth, horizon, state));
  }
  txs.sort((a, b) => (a.date === b.date ? a.createdAt.localeCompare(b.createdAt) : a.date.localeCompare(b.date)));

  const cardItems: CardItem[] = [];
  for (const t of txs) {
    if (!isCardPurchase(t)) continue;
    const card = cardsById.get(t.cardId!);
    if (!card) continue;
    cardItems.push(...purchaseInstallments(t, card));
  }

  const invoices = new Map<string, Invoice>();
  const ensure = (cardId: string, month: MonthKey) => {
    const key = invoiceKey(cardId, month);
    let inv = invoices.get(key);
    if (!inv) {
      const card = cardsById.get(cardId)!;
      inv = {
        cardId,
        month,
        totalCents: 0,
        paidCents: 0,
        openCents: 0,
        closingDate: invoiceClosingDate(month, card),
        dueDate: invoiceDueDate(month, card),
        status: 'empty',
        items: [],
      };
      invoices.set(key, inv);
    }
    return inv;
  };
  for (const item of cardItems) {
    const inv = ensure(item.cardId, item.invoiceMonth);
    inv.items.push(item);
    inv.totalCents += item.amountCents;
  }
  for (const p of state.invoicePayments) {
    if (!cardsById.has(p.cardId)) continue;
    ensure(p.cardId, p.invoiceMonth).paidCents += p.amountCents;
  }
  // Pagamento acima do total (ex.: os dois celulares pagaram ao mesmo tempo) não some: o excedente
  // vira crédito e abate as faturas seguintes do mesmo cartão, como no banco.
  const cardCredit = new Map<string, Cents>();
  const ordered = [...invoices.values()].sort((a, b) => a.cardId.localeCompare(b.cardId) || a.month.localeCompare(b.month));
  for (const inv of ordered) {
    const available = inv.paidCents + (cardCredit.get(inv.cardId) ?? 0);
    inv.paidCents = Math.min(available, Math.max(0, inv.totalCents));
    cardCredit.set(inv.cardId, available - inv.paidCents);
    inv.openCents = Math.max(0, inv.totalCents - inv.paidCents);
    inv.status = invoiceStatus(inv, today);
  }
  for (const [id, v] of cardCredit) if (v <= 0) cardCredit.delete(id);

  return { today, currentMonth: cur, horizon, state, txs, cardItems, invoices, cardsById, categoriesById, cardCredit };
}

export function invoiceStatus(inv: Pick<Invoice, 'totalCents' | 'paidCents' | 'closingDate' | 'dueDate'>, today: ISODate): InvoiceStatus {
  if (inv.totalCents <= 0 && inv.paidCents <= 0) return 'empty';
  if (inv.paidCents >= inv.totalCents) return 'paid';
  if (today < inv.closingDate) return 'open';
  if (today <= inv.dueDate) return 'closed';
  return 'overdue';
}

/** Fatura de um cartão em um mês (vazia se não houver itens). */
export function getInvoice(ledger: Ledger, cardId: string, month: MonthKey): Invoice {
  const found = ledger.invoices.get(invoiceKey(cardId, month));
  if (found) return found;
  const card = ledger.cardsById.get(cardId)!;
  return {
    cardId,
    month,
    totalCents: 0,
    paidCents: 0,
    openCents: 0,
    closingDate: invoiceClosingDate(month, card),
    dueDate: invoiceDueDate(month, card),
    status: 'empty',
    items: [],
  };
}

export { monthOf };
