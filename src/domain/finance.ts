/**
 * FONTE CENTRAL DAS REGRAS FINANCEIRAS.
 * Todas as telas leem saldos, resultados, faturas, orçamentos, projeções, alertas e relatórios daqui.
 * Fórmulas documentadas em docs/REGRAS_FINANCEIRAS.md.
 */
import { addDays, addMonths, monthEnd, monthOf, type ISODate, type MonthKey } from '../lib/dates';
import { percent } from '../lib/money';
import { getInvoice, type CardItem, type EffectiveTx, type Invoice, type Ledger } from './ledger';
import { invoiceMonthFor, splitInstallments } from './cards';
import type { Card, Cents, Goal, Investment } from './types';

/* ------------------------------------------------------------------ */
/* Fluxo de caixa realizado (o que mexe no saldo disponível)            */
/* ------------------------------------------------------------------ */

export type CashFlowType = 'income' | 'expense' | 'invoice' | 'adjustment' | 'contribution' | 'withdrawal';
export interface CashFlow {
  date: ISODate;
  amountCents: Cents; // + entra, − sai
  type: CashFlowType;
}

/**
 * Movimentos que efetivamente alteraram o saldo disponível:
 * receitas recebidas (+), despesas à vista pagas (−), faturas pagas (−), ajustes (±),
 * aportes que saíram do saldo (−), resgates que voltaram ao saldo (+).
 * Compras no cartão NÃO entram aqui: a saída acontece no pagamento da fatura.
 * Ocorrências virtuais (não confirmadas) nunca entram.
 */
export function cashFlows(ledger: Ledger): CashFlow[] {
  const flows: CashFlow[] = [];
  for (const t of ledger.txs) {
    if (t.virtual || t.status !== 'paid') continue;
    if (t.kind === 'income') flows.push({ date: t.date, amountCents: t.amountCents, type: 'income' });
    else if (t.kind === 'adjustment') flows.push({ date: t.date, amountCents: t.amountCents, type: 'adjustment' });
    else if (t.kind === 'expense' && t.method === 'cash') flows.push({ date: t.date, amountCents: -t.amountCents, type: 'expense' });
  }
  // Pagamentos continuam no histórico mesmo se o cartão for excluído depois (o dinheiro saiu).
  for (const p of ledger.state.invoicePayments) {
    flows.push({ date: p.date, amountCents: -p.amountCents, type: 'invoice' });
  }
  for (const i of ledger.state.investments) {
    if (!i.affectsBalance) continue;
    if (i.type === 'contribution') flows.push({ date: i.date, amountCents: -i.amountCents, type: 'contribution' });
    if (i.type === 'withdrawal') flows.push({ date: i.date, amountCents: i.amountCents, type: 'withdrawal' });
  }
  return flows;
}

export function initialBalance(ledger: Ledger): Cents {
  return ledger.state.settings?.initialBalanceCents ?? 0;
}

/**
 * Saldo disponível atual = saldo inicial + movimentos confirmados com data até hoje.
 * Um movimento marcado como pago/recebido com data futura só entra no saldo nessa data
 * (até lá, aparece na projeção do mês dele).
 */
export function currentBalance(ledger: Ledger): Cents {
  return balanceAt(ledger, ledger.today);
}

/** Saldo disponível realizado ao final do dia `date`. */
export function balanceAt(ledger: Ledger, date: ISODate): Cents {
  return cashFlows(ledger).reduce((s, f) => (f.date <= date ? s + f.amountCents : s), initialBalance(ledger));
}

/* ------------------------------------------------------------------ */
/* Resultado mensal (competência)                                     */
/* ------------------------------------------------------------------ */

export interface MonthSummary {
  month: MonthKey;
  incomeReceived: Cents;
  incomePending: Cents;
  incomeTotal: Cents;
  expenseCashPaid: Cents;
  expenseCashPending: Cents;
  /** Parcelas de cartão das faturas que vencem neste mês. */
  expenseCard: Cents;
  expenseTotal: Cents;
  /** Receitas − despesas do mês (previstas + confirmadas). */
  result: Cents;
  /** Saldo disponível realizado no início do mês (fim do mês anterior). */
  openingBalance: Cents;
  /** Saldo disponível realizado no fim do mês. */
  closingBalance: Cents;
  /** Taxa de economia = resultado ÷ receitas × 100. null quando não há receita. */
  savingsRate: number | null;
  /** Renda comprometida = despesas ÷ receitas × 100. null quando não há receita. */
  committedRate: number | null;
  byCategory: Map<string, Cents>;
}

const UNCATEGORIZED = '__none__';

export function monthTxs(ledger: Ledger, month: MonthKey): EffectiveTx[] {
  return ledger.txs.filter((t) => monthOf(t.date) === month);
}

export function monthCardItems(ledger: Ledger, month: MonthKey): CardItem[] {
  return ledger.cardItems.filter((i) => i.invoiceMonth === month);
}

export function monthSummary(ledger: Ledger, month: MonthKey): MonthSummary {
  let incomeReceived = 0, incomePending = 0, expenseCashPaid = 0, expenseCashPending = 0, expenseCard = 0;
  const byCategory = new Map<string, Cents>();
  const addCat = (id: string | null, v: Cents) => {
    const k = id ?? UNCATEGORIZED;
    byCategory.set(k, (byCategory.get(k) ?? 0) + v);
  };
  for (const t of monthTxs(ledger, month)) {
    if (t.kind === 'income') {
      if (t.status === 'paid' && !t.virtual) incomeReceived += t.amountCents;
      else incomePending += t.amountCents;
    } else if (t.kind === 'expense' && t.method === 'cash') {
      if (t.status === 'paid' && !t.virtual) expenseCashPaid += t.amountCents;
      else expenseCashPending += t.amountCents;
      addCat(t.categoryId, t.amountCents);
    }
  }
  for (const item of monthCardItems(ledger, month)) {
    expenseCard += item.amountCents;
    addCat(item.purchase.categoryId, item.amountCents);
  }
  const incomeTotal = incomeReceived + incomePending;
  const expenseTotal = expenseCashPaid + expenseCashPending + expenseCard;
  const result = incomeTotal - expenseTotal;
  return {
    month,
    incomeReceived,
    incomePending,
    incomeTotal,
    expenseCashPaid,
    expenseCashPending,
    expenseCard,
    expenseTotal,
    result,
    openingBalance: balanceAt(ledger, monthEnd(addMonths(month, -1))),
    closingBalance: balanceAt(ledger, monthEnd(month)),
    savingsRate: incomeTotal > 0 ? percent(result, incomeTotal) : null,
    committedRate: incomeTotal > 0 ? percent(expenseTotal, incomeTotal) : null,
    byCategory,
  };
}

/* ------------------------------------------------------------------ */
/* Projeção (saldo previsto)                                          */
/* ------------------------------------------------------------------ */

export interface ProjectionMonth {
  month: MonthKey;
  opening: Cents;
  inflow: Cents;
  outflow: Cents;
  closing: Cents;
}

/**
 * Projeção mês a mês a partir do mês atual.
 * Mês atual: saldo disponível atual + receitas pendentes (deste mês ou atrasadas) − despesas à vista
 * pendentes (deste mês ou atrasadas) − valor em aberto das faturas que vencem até este mês.
 * Meses seguintes: saldo previsto do mês anterior + pendentes do mês − faturas em aberto do mês.
 * Itens já pagos/recebidos não entram de novo (já estão no saldo). Compras no cartão entram
 * somente via fatura (nunca a compra e a fatura juntas).
 */
export function projection(ledger: Ledger, months = 12): ProjectionMonth[] {
  const cur = ledger.currentMonth;
  const last = addMonths(cur, months - 1);
  const inflow = new Map<MonthKey, Cents>();
  const outflow = new Map<MonthKey, Cents>();
  const bucket = (m: MonthKey) => (m < cur ? cur : m);
  const add = (map: Map<MonthKey, Cents>, m: MonthKey, v: Cents) => map.set(m, (map.get(m) ?? 0) + v);
  for (const t of ledger.txs) {
    if (!(t.virtual || t.status === 'pending')) continue;
    const m = bucket(monthOf(t.date));
    if (m > last) continue;
    if (t.kind === 'income') add(inflow, m, t.amountCents);
    else if (t.kind === 'expense' && t.method === 'cash') add(outflow, m, t.amountCents);
    else if (t.kind === 'adjustment') add(t.amountCents >= 0 ? inflow : outflow, m, Math.abs(t.amountCents));
  }
  // Movimentos já confirmados, mas com data futura: ainda não estão no saldo atual.
  for (const f of cashFlows(ledger)) {
    if (f.date <= ledger.today) continue;
    const m = monthOf(f.date);
    if (m > last) continue;
    add(f.amountCents >= 0 ? inflow : outflow, m, Math.abs(f.amountCents));
  }
  for (const inv of ledger.invoices.values()) {
    if (inv.openCents <= 0) continue;
    const m = bucket(inv.month);
    if (m > last) continue;
    add(outflow, m, inv.openCents);
  }
  const out: ProjectionMonth[] = [];
  let opening = currentBalance(ledger);
  for (let m = cur; m <= last; m = addMonths(m, 1)) {
    const i = inflow.get(m) ?? 0;
    const o = outflow.get(m) ?? 0;
    const closing = opening + i - o;
    out.push({ month: m, opening, inflow: i, outflow: o, closing });
    opening = closing;
  }
  return out;
}

/**
 * Saldo previsto no fechamento de um mês.
 * Meses passados: saldo realizado no fim do mês. Mês atual e futuros: projeção.
 */
export function forecastClosing(ledger: Ledger, month: MonthKey): Cents {
  if (month < ledger.currentMonth) return balanceAt(ledger, monthEnd(month));
  const n = monthsBetween(ledger.currentMonth, month) + 1;
  const p = projection(ledger, n);
  return p[p.length - 1].closing;
}

export function monthsBetween(a: MonthKey, b: MonthKey): number {
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
}

/* ------------------------------------------------------------------ */
/* Orçamento                                                          */
/* ------------------------------------------------------------------ */

export interface BudgetLine {
  categoryId: string | null; // null = limite geral
  limitCents: Cents;
  usedCents: Cents;
  remainingCents: Cents;
  /** Percentual consumido (null se limite zero). */
  pct: number | null;
  state: 'ok' | 'warning' | 'exceeded';
}

export const BUDGET_WARNING_PCT = 80;

function budgetLine(categoryId: string | null, limit: Cents, used: Cents): BudgetLine {
  const pct = percent(used, limit);
  const state = used > limit ? 'exceeded' : pct !== null && pct >= BUDGET_WARNING_PCT ? 'warning' : 'ok';
  return { categoryId, limitCents: limit, usedCents: used, remainingCents: limit - used, pct, state };
}

/** Limite geral e limites por categoria são controles independentes (um não é a soma dos outros). */
export function budget(ledger: Ledger, month: MonthKey): { general: BudgetLine | null; categories: BudgetLine[] } {
  const s = monthSummary(ledger, month);
  const limit = ledger.state.settings?.monthlyBudgetCents ?? null;
  const general = limit !== null && limit > 0 ? budgetLine(null, limit, s.expenseTotal) : null;
  const categories = ledger.state.categories
    .filter((c) => c.kind === 'expense' && !c.archived && c.budgetCents !== null && c.budgetCents > 0)
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
    .map((c) => budgetLine(c.id, c.budgetCents!, s.byCategory.get(c.id) ?? 0));
  return { general, categories };
}

/* ------------------------------------------------------------------ */
/* Cartões                                                            */
/* ------------------------------------------------------------------ */

export interface CardSummary {
  card: Card;
  /** Fatura onde cai uma compra feita hoje. */
  current: Invoice;
  /** Próxima fatura com valor em aberto (pode estar atrasada). */
  nextDue: Invoice | null;
  committedCents: Cents;
  availableCents: Cents;
  /** Compras parceladas (2x ou mais) com parcelas a partir da fatura atual. */
  activeInstallmentPurchases: { purchase: EffectiveTx; remaining: number; remainingCents: Cents; lastMonth: MonthKey }[];
  installmentCommitmentsCents: Cents;
  futureInvoices: Invoice[];
}

export function cardInvoices(ledger: Ledger, cardId: string): Invoice[] {
  return [...ledger.invoices.values()].filter((i) => i.cardId === cardId).sort((a, b) => a.month.localeCompare(b.month));
}

export function cardSummary(ledger: Ledger, card: Card): CardSummary {
  const invoices = cardInvoices(ledger, card.id);
  const currentMonth = invoiceMonthFor(ledger.today, card);
  const current = getInvoice(ledger, card.id, currentMonth);
  const nextDue = invoices.find((i) => i.openCents > 0) ?? null;
  // Limite comprometido: só o que já foi efetivamente comprado. Ocorrências futuras de
  // recorrências no cartão (ex.: assinaturas ainda não cobradas) não ocupam o limite.
  const committedCents = invoices.reduce((s, i) => {
    const notYet = i.items.reduce((n, it) => (it.purchase.virtual && it.purchase.date > ledger.today ? n + it.amountCents : n), 0);
    return s + Math.max(0, i.totalCents - notYet - i.paidCents);
  }, 0);
  const byPurchase = new Map<string, { purchase: EffectiveTx; remaining: number; remainingCents: Cents; lastMonth: MonthKey }>();
  for (const inv of invoices) {
    // Inclui faturas vencidas ainda não quitadas: as parcelas delas continuam devidas.
    if (inv.status === 'paid' || (inv.month < currentMonth && inv.openCents <= 0)) continue;
    for (const item of inv.items) {
      if (item.installments < 2) continue;
      const e = byPurchase.get(item.purchase.id) ?? { purchase: item.purchase, remaining: 0, remainingCents: 0, lastMonth: item.invoiceMonth };
      e.remaining += 1;
      e.remainingCents += item.amountCents;
      if (item.invoiceMonth > e.lastMonth) e.lastMonth = item.invoiceMonth;
      byPurchase.set(item.purchase.id, e);
    }
  }
  const activeInstallmentPurchases = [...byPurchase.values()].sort((a, b) => a.lastMonth.localeCompare(b.lastMonth));
  return {
    card,
    current,
    nextDue,
    committedCents,
    availableCents: card.limitCents - committedCents,
    activeInstallmentPurchases,
    installmentCommitmentsCents: activeInstallmentPurchases.reduce((s, p) => s + p.remainingCents, 0),
    futureInvoices: invoices.filter((i) => i.month > currentMonth && i.totalCents > 0),
  };
}

export interface SimulationResult {
  installments: { month: MonthKey; amountCents: Cents; invoiceBefore: Cents; invoiceAfter: Cents }[];
  availableBefore: Cents;
  availableAfter: Cents;
}

/** Simula uma compra parcelada sem alterar nenhum dado. */
export function simulatePurchase(ledger: Ledger, card: Card, totalCents: Cents, n: number, date: ISODate): SimulationResult {
  const first = invoiceMonthFor(date, card);
  const parts = splitInstallments(totalCents, n);
  const s = cardSummary(ledger, card);
  return {
    installments: parts.map((amountCents, i) => {
      const month = addMonths(first, i);
      const before = getInvoice(ledger, card.id, month).openCents;
      return { month, amountCents, invoiceBefore: before, invoiceAfter: before + amountCents };
    }),
    availableBefore: s.availableCents,
    availableAfter: s.availableCents - totalCents,
  };
}

/* ------------------------------------------------------------------ */
/* Patrimônio                                                         */
/* ------------------------------------------------------------------ */

function sortInvestments(list: Investment[]) {
  return [...list].sort((a, b) => (a.date === b.date ? a.createdAt.localeCompare(b.createdAt) : a.date.localeCompare(b.date)));
}

/**
 * Patrimônio investido até a data: entradas em ordem cronológica; "atualização" define o valor
 * total naquele dia; aporte soma; resgate subtrai.
 */
export function investedAt(ledger: Ledger, date?: ISODate): Cents {
  return investmentTrack(ledger, date).invested;
}

/**
 * Investido (nunca negativo) e a parte de resgates maior que o patrimônio registrado.
 * Esse excedente não é apagado (o dinheiro entrou no saldo), mas também não cria patrimônio:
 * é descontado do patrimônio líquido e gera um aviso.
 */
export function investmentTrack(ledger: Ledger, date?: ISODate): { invested: Cents; uncovered: Cents } {
  let v = 0;
  let uncovered = 0;
  for (const i of sortInvestments(ledger.state.investments)) {
    if (date && i.date > date) break;
    if (i.type === 'valuation') v = i.amountCents;
    else if (i.type === 'contribution') v += i.amountCents;
    else {
      uncovered += Math.max(0, i.amountCents - v);
      v = Math.max(0, v - i.amountCents);
    }
  }
  return { invested: v, uncovered };
}

/** Obrigações financeiras: tudo que falta pagar nos cartões (faturas abertas + parcelas futuras). */
export function obligations(ledger: Ledger): Cents {
  let s = 0;
  for (const inv of ledger.invoices.values()) s += inv.openCents;
  return s;
}

export interface WealthSummary {
  balance: Cents;
  invested: Cents;
  obligations: Cents;
  /** Patrimônio líquido = saldo disponível + investido − obrigações − resgates sem patrimônio registrado. */
  netWorth: Cents;
}

export function wealthSummary(ledger: Ledger): WealthSummary {
  const balance = currentBalance(ledger);
  const { invested, uncovered } = investmentTrack(ledger, ledger.today);
  const obl = obligations(ledger);
  return { balance, invested, obligations: obl, netWorth: balance + invested - obl - uncovered };
}

export function wealthEvolution(ledger: Ledger, months: MonthKey[]): { month: MonthKey; invested: Cents; balance: Cents }[] {
  return months.map((m) => ({ month: m, invested: investedAt(ledger, monthEnd(m)), balance: balanceAt(ledger, monthEnd(m)) }));
}

/* ------------------------------------------------------------------ */
/* Metas                                                              */
/* ------------------------------------------------------------------ */

export interface GoalProgress {
  goal: Goal;
  pct: number | null;
  remainingCents: Cents;
  monthsLeft: number | null;
  /** Contribuição mensal necessária para atingir no prazo (informativo). */
  neededMonthlyCents: Cents | null;
  onTrack: boolean | null;
}

export function goalProgress(goal: Goal, today: ISODate): GoalProgress {
  const remainingCents = Math.max(0, goal.targetCents - goal.savedCents);
  const pct = goal.targetCents > 0 ? Math.min(100, percent(goal.savedCents, goal.targetCents)!) : null;
  let monthsLeft: number | null = null;
  let neededMonthlyCents: Cents | null = null;
  let onTrack: boolean | null = null;
  if (goal.deadline) {
    monthsLeft = Math.max(0, monthsBetween(monthOf(today), monthOf(goal.deadline)));
    neededMonthlyCents = remainingCents === 0 ? 0 : monthsLeft > 0 ? Math.ceil(remainingCents / monthsLeft) : remainingCents;
    if (goal.monthlyCents !== null) onTrack = remainingCents === 0 || goal.monthlyCents >= neededMonthlyCents;
  }
  return { goal, pct, remainingCents, monthsLeft, neededMonthlyCents, onTrack };
}

/* ------------------------------------------------------------------ */
/* Pendências e alertas                                               */
/* ------------------------------------------------------------------ */

export const DUE_SOON_DAYS = 5;

export interface Bill {
  kind: 'expense' | 'invoice';
  date: ISODate;
  amountCents: Cents;
  label: string;
  overdue: boolean;
  tx?: EffectiveTx;
  invoice?: Invoice;
}

/** Contas a pagar (despesas à vista pendentes e faturas em aberto) até `days` dias à frente. */
export function upcomingBills(ledger: Ledger, days = 30): Bill[] {
  const limit = addDays(ledger.today, days);
  const bills: Bill[] = [];
  for (const t of ledger.txs) {
    if (t.kind !== 'expense' || t.method !== 'cash') continue;
    if (!(t.virtual || t.status === 'pending')) continue;
    if (t.date > limit) continue;
    bills.push({ kind: 'expense', date: t.date, amountCents: t.amountCents, label: t.description, overdue: t.date < ledger.today, tx: t });
  }
  for (const inv of ledger.invoices.values()) {
    if (inv.openCents <= 0 || inv.dueDate > limit) continue;
    const card = ledger.cardsById.get(inv.cardId);
    bills.push({
      kind: 'invoice',
      date: inv.dueDate,
      amountCents: inv.openCents,
      label: `Fatura ${card?.name ?? ''}`.trim(),
      overdue: inv.dueDate < ledger.today,
      invoice: inv,
    });
  }
  return bills.sort((a, b) => a.date.localeCompare(b.date));
}

export type AlertType =
  | 'overdue'
  | 'due_soon'
  | 'invoice_overdue'
  | 'invoice_due_soon'
  | 'income_pending'
  | 'budget_exceeded'
  | 'budget_warning'
  | 'negative_forecast'
  | 'card_credit'
  | 'withdrawal_uncovered';

export interface Alert {
  type: AlertType;
  priority: number; // menor = mais importante
  title: string;
  detail: string;
  amountCents?: Cents;
  date?: ISODate;
  tx?: EffectiveTx;
  invoice?: Invoice;
  month?: MonthKey;
  categoryId?: string | null;
}

export function alerts(ledger: Ledger): Alert[] {
  const out: Alert[] = [];
  const today = ledger.today;
  for (const b of upcomingBills(ledger, DUE_SOON_DAYS)) {
    if (b.kind === 'expense') {
      out.push(
        b.overdue
          ? { type: 'overdue', priority: 1, title: 'Conta atrasada', detail: b.label, amountCents: b.amountCents, date: b.date, tx: b.tx }
          : { type: 'due_soon', priority: 3, title: 'Vence em breve', detail: b.label, amountCents: b.amountCents, date: b.date, tx: b.tx },
      );
    } else {
      out.push(
        b.overdue
          ? { type: 'invoice_overdue', priority: 1, title: 'Fatura atrasada', detail: b.label, amountCents: b.amountCents, date: b.date, invoice: b.invoice }
          : { type: 'invoice_due_soon', priority: 2, title: 'Fatura vence em breve', detail: b.label, amountCents: b.amountCents, date: b.date, invoice: b.invoice },
      );
    }
  }
  for (const t of ledger.txs) {
    if (t.kind !== 'income' || !(t.virtual || t.status === 'pending') || t.date > today) continue;
    out.push({ type: 'income_pending', priority: 4, title: 'Receita a confirmar', detail: t.description, amountCents: t.amountCents, date: t.date, tx: t });
  }
  const b = budget(ledger, ledger.currentMonth);
  const cat = (id: string | null) => (id ? ledger.categoriesById.get(id)?.name ?? 'Categoria' : 'Orçamento geral');
  for (const line of [...(b.general ? [b.general] : []), ...b.categories]) {
    if (line.state === 'exceeded')
      out.push({ type: 'budget_exceeded', priority: 2, title: 'Orçamento ultrapassado', detail: cat(line.categoryId), amountCents: -line.remainingCents, categoryId: line.categoryId, month: ledger.currentMonth });
    else if (line.state === 'warning')
      out.push({ type: 'budget_warning', priority: 5, title: 'Orçamento perto do limite', detail: `${cat(line.categoryId)} · ${line.pct?.toLocaleString('pt-BR')}% usado`, categoryId: line.categoryId, month: ledger.currentMonth });
  }
  for (const [cardId, cents] of ledger.cardCredit) {
    const name = ledger.cardsById.get(cardId)?.name ?? 'Cartão';
    out.push({ type: 'card_credit', priority: 3, title: 'Fatura paga a mais', detail: `${name}: o excedente fica como crédito nas próximas faturas`, amountCents: cents });
  }
  const { uncovered } = investmentTrack(ledger, today);
  if (uncovered > 0) out.push({ type: 'withdrawal_uncovered', priority: 3, title: 'Resgate maior que o patrimônio registrado', detail: 'Confira os lançamentos de patrimônio', amountCents: uncovered });
  const neg = projection(ledger, 12).find((p) => p.closing < 0);
  if (neg) out.push({ type: 'negative_forecast', priority: 2, title: 'Previsão de saldo negativo', detail: neg.month, amountCents: neg.closing, month: neg.month });
  return out.sort((a, b2) => a.priority - b2.priority || (a.date ?? '').localeCompare(b2.date ?? ''));
}

/* ------------------------------------------------------------------ */
/* Relatórios                                                         */
/* ------------------------------------------------------------------ */

export function compareWithPrevious(ledger: Ledger, month: MonthKey) {
  const cur = monthSummary(ledger, month);
  const prev = monthSummary(ledger, addMonths(month, -1));
  return {
    cur,
    prev,
    incomeDeltaPct: prev.incomeTotal > 0 ? percent(cur.incomeTotal - prev.incomeTotal, prev.incomeTotal) : null,
    expenseDeltaPct: prev.expenseTotal > 0 ? percent(cur.expenseTotal - prev.expenseTotal, prev.expenseTotal) : null,
  };
}

/** Distribuição por categoria ordenada do maior para o menor, com percentual do total. */
export function categoryDistribution(ledger: Ledger, month: MonthKey) {
  const s = monthSummary(ledger, month);
  const total = s.expenseTotal;
  return [...s.byCategory.entries()]
    .filter(([, v]) => v !== 0)
    .map(([id, cents]) => ({ categoryId: id === UNCATEGORIZED ? null : id, cents, pct: total > 0 ? percent(cents, total) : null }))
    .sort((a, b) => b.cents - a.cents);
}
