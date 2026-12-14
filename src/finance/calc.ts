/**
 * Motor de cálculos financeiros — ÚNICA fonte de verdade para números exibidos.
 * Funções puras: recebem dados, devolvem resultados. Nenhuma tela soma valores
 * por conta própria.
 *
 * Definições:
 * - Receitas realizadas  = receitas com status "done".
 * - Despesas realizadas  = despesas pagas − estornos recebidos.
 * - Saldo do período     = receitas realizadas − despesas realizadas.
 * - Economia             = saldo, se positivo; senão 0.
 * - Taxa de economia     = economia ÷ receitas realizadas × 100 (null sem receitas).
 * - Previsto             = realizado + pendentes.
 * - Transferências       = nunca entram em receitas nem despesas.
 */
import type { Cents } from '../lib/money';
import { percent, sum } from '../lib/money';
import type { ISODate, MonthKey } from '../lib/dates';
import { addMonths, monthOf, monthsOfYear } from '../lib/dates';
import type { Account, AccountSnapshot, Budget, BudgetCategory, Category, Transaction } from '../data/types';

export type Basis = 'realized' | 'forecast';

type TxLike = Pick<Transaction, 'kind' | 'status' | 'amount_cents' | 'date' | 'category_id'>;

function counts(tx: TxLike, basis: Basis): boolean {
  return basis === 'forecast' || tx.status === 'done';
}

export interface PeriodTotals {
  income: Cents;
  expense: Cents; // líquido de estornos
  balance: Cents;
  savings: Cents;
  savingsRate: number | null;
  pendingIncome: Cents;
  pendingExpense: Cents; // líquido de estornos pendentes
  txCount: number; // lançamentos de receita/despesa/estorno considerados
}

/** Totais de um conjunto de lançamentos (já filtrados pelo período). */
export function totals(txs: Iterable<TxLike>, basis: Basis = 'realized'): PeriodTotals {
  let income = 0;
  let expense = 0;
  let pendingIncome = 0;
  let pendingExpense = 0;
  let txCount = 0;
  for (const t of txs) {
    if (t.kind === 'transfer') continue;
    const signedExpense = t.kind === 'expense' ? t.amount_cents : t.kind === 'refund' ? -t.amount_cents : 0;
    const inc = t.kind === 'income' ? t.amount_cents : 0;
    if (t.status === 'pending') {
      pendingIncome += inc;
      pendingExpense += signedExpense;
    }
    if (!counts(t, basis)) continue;
    income += inc;
    expense += signedExpense;
    txCount++;
  }
  const balance = income - expense;
  const savings = Math.max(balance, 0);
  return {
    income,
    expense,
    balance,
    savings,
    savingsRate: percent(savings, income),
    pendingIncome,
    pendingExpense,
    txCount,
  };
}

export function inMonth<T extends { date: ISODate }>(txs: readonly T[], month: MonthKey): T[] {
  return txs.filter((t) => monthOf(t.date) === month);
}

export function inRange<T extends { date: ISODate }>(txs: readonly T[], from: ISODate, to: ISODate): T[] {
  return txs.filter((t) => t.date >= from && t.date <= to);
}

/** Agrupa lançamentos por mês uma única vez (O(n)). */
export function groupByMonth<T extends { date: ISODate }>(txs: readonly T[]): Map<MonthKey, T[]> {
  const map = new Map<MonthKey, T[]>();
  for (const t of txs) {
    const m = monthOf(t.date);
    const arr = map.get(m);
    if (arr) arr.push(t);
    else map.set(m, [t]);
  }
  return map;
}

export interface MonthRow extends PeriodTotals {
  month: MonthKey;
}

export function monthlySeries(txs: readonly TxLike[], months: MonthKey[], basis: Basis = 'realized'): MonthRow[] {
  const grouped = groupByMonth(txs);
  return months.map((month) => ({ month, ...totals(grouped.get(month) ?? [], basis) }));
}

export interface CategorySlice {
  categoryId: string;
  name: string;
  color: string;
  icon: string;
  value: Cents;
  share: number | null; // % do total
}

/** Despesas líquidas por categoria (estornos abatem a própria categoria). */
export function expensesByCategory(
  txs: Iterable<TxLike>,
  categories: readonly Category[],
  basis: Basis = 'realized',
): CategorySlice[] {
  const byId = new Map<string, Cents>();
  for (const t of txs) {
    if ((t.kind !== 'expense' && t.kind !== 'refund') || !t.category_id || !counts(t, basis)) continue;
    const delta = t.kind === 'expense' ? t.amount_cents : -t.amount_cents;
    byId.set(t.category_id, (byId.get(t.category_id) ?? 0) + delta);
  }
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const rows = [...byId.entries()]
    .filter(([, v]) => v > 0)
    .map(([id, value]) => {
      const c = catMap.get(id);
      return { categoryId: id, name: c?.name ?? 'Sem categoria', color: c?.color ?? '#808080', icon: c?.icon ?? 'tag', value };
    })
    .sort((a, b) => b.value - a.value);
  const total = sum(rows.map((r) => r.value));
  return rows.map((r) => ({ ...r, share: percent(r.value, total) }));
}

/** Variação percentual entre dois valores (null quando a base é zero). */
export function change(current: Cents, previous: Cents): number | null {
  if (previous === 0) return null;
  return percent(current - previous, Math.abs(previous));
}

// ---------------------------------------------------------------------------
// Anual
// ---------------------------------------------------------------------------

export interface AnnualSummary {
  year: number;
  months: MonthRow[];
  income: Cents;
  expense: Cents;
  balance: Cents;
  /** Soma dos saldos mensais positivos menos negativos = saldo anual; "economia acumulada" = max(saldo, 0). */
  savings: Cents;
  savingsRate: number | null;
  activeMonths: number; // meses com movimentação (critério das médias)
  avgIncome: Cents | null;
  avgExpense: Cents | null;
  avgSavingsRate: number | null; // média das taxas dos meses com receita
  best: MonthRow | null; // maior saldo entre meses com movimentação
  worst: MonthRow | null; // menor saldo entre meses com movimentação
  cumulative: { month: MonthKey; value: Cents }[]; // saldo acumulado mês a mês
}

/** Divisão inteira arredondada (meio para cima, simétrico). */
export function divRound(a: Cents, b: number): Cents {
  if (b === 0) throw new Error('divisão por zero');
  const q = a / b;
  return q >= 0 ? Math.floor(q + 0.5) : -Math.floor(-q + 0.5);
}

export function annualSummary(txs: readonly TxLike[], year: number, basis: Basis = 'realized'): AnnualSummary {
  const months = monthlySeries(txs, monthsOfYear(year), basis);
  const income = sum(months.map((m) => m.income));
  const expense = sum(months.map((m) => m.expense));
  const balance = income - expense;
  const active = months.filter((m) => m.txCount > 0);
  const withIncome = active.filter((m) => m.savingsRate !== null);
  let best: MonthRow | null = null;
  let worst: MonthRow | null = null;
  for (const m of active) {
    if (!best || m.balance > best.balance) best = m;
    if (!worst || m.balance < worst.balance) worst = m;
  }
  let running = 0;
  const cumulative = months.map((m) => {
    running += m.balance;
    return { month: m.month, value: running };
  });
  return {
    year,
    months,
    income,
    expense,
    balance,
    savings: Math.max(balance, 0),
    savingsRate: percent(Math.max(balance, 0), income),
    activeMonths: active.length,
    avgIncome: active.length ? divRound(income, active.length) : null,
    avgExpense: active.length ? divRound(expense, active.length) : null,
    avgSavingsRate: withIncome.length
      ? Math.round((withIncome.reduce((acc, m) => acc + (m.savingsRate ?? 0), 0) / withIncome.length) * 10) / 10
      : null,
    best,
    worst: active.length > 1 ? worst : null,
    cumulative,
  };
}

// ---------------------------------------------------------------------------
// Orçamento
// ---------------------------------------------------------------------------

export type AlertLevel = 'ok' | 'warn' | 'over';

export interface BudgetLine {
  categoryId: string;
  name: string;
  color: string;
  icon: string;
  limit: Cents;
  spent: Cents;
  remaining: Cents;
  usedPct: number | null;
  level: AlertLevel;
}

export interface BudgetStatus {
  month: MonthKey;
  totalLimit: Cents | null;
  spent: Cents;
  pending: Cents; // despesas pendentes do mês (para o "previsto")
  remaining: Cents | null;
  usedPct: number | null;
  level: AlertLevel;
  savingsGoal: Cents | null;
  savings: Cents;
  savingsGoalPct: number | null;
  lines: BudgetLine[];
  warnPct: number;
}

export function alertLevel(spent: Cents, limit: Cents, warnPct: number): AlertLevel {
  if (limit <= 0) return spent > 0 ? 'over' : 'ok';
  if (spent > limit) return 'over';
  // spent/limit >= warnPct/100, em inteiros
  if (spent * 100 >= limit * warnPct) return 'warn';
  return 'ok';
}

export function budgetStatus(
  month: MonthKey,
  monthTxs: readonly TxLike[],
  budget: Budget | undefined,
  lines: readonly BudgetCategory[],
  categories: readonly Category[],
): BudgetStatus {
  const warnPct = budget?.warn_pct ?? 80;
  const realized = totals(monthTxs, 'realized');
  const byCat = new Map(expensesByCategory(monthTxs, categories, 'realized').map((s) => [s.categoryId, s.value]));
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const totalLimit = budget?.total_limit_cents ?? null;
  const spent = realized.expense;
  return {
    month,
    totalLimit,
    spent,
    pending: realized.pendingExpense,
    remaining: totalLimit === null ? null : totalLimit - spent,
    usedPct: totalLimit === null ? null : percent(spent, totalLimit),
    level: totalLimit === null ? 'ok' : alertLevel(spent, totalLimit, warnPct),
    savingsGoal: budget?.savings_goal_cents ?? null,
    savings: realized.savings,
    savingsGoalPct: budget?.savings_goal_cents ? percent(realized.savings, budget.savings_goal_cents) : null,
    warnPct,
    lines: lines
      .filter((l) => l.month === month)
      .map((l) => {
        const c = catMap.get(l.category_id);
        const s = Math.max(byCat.get(l.category_id) ?? 0, 0);
        return {
          categoryId: l.category_id,
          name: c?.name ?? 'Categoria removida',
          color: c?.color ?? '#808080',
          icon: c?.icon ?? 'tag',
          limit: l.limit_cents,
          spent: s,
          remaining: l.limit_cents - s,
          usedPct: percent(s, l.limit_cents),
          level: alertLevel(s, l.limit_cents, warnPct),
        };
      })
      .sort((a, b) => (b.usedPct ?? 0) - (a.usedPct ?? 0)),
  };
}

// ---------------------------------------------------------------------------
// Patrimônio
// ---------------------------------------------------------------------------

export interface NetWorth {
  accounts: Cents; // saldo em contas
  emergency: Cents;
  investments: Cents;
  investedPrincipal: Cents; // valor aplicado
  investmentGain: Cents; // atual − aplicado
  otherAssets: Cents;
  assets: Cents;
  liabilities: Cents;
  netWorth: Cents;
}

export function netWorth(accounts: readonly Account[]): NetWorth {
  const live = accounts.filter((a) => !a.archived);
  const by = (k: Account['kind']) => sum(live.filter((a) => a.kind === k).map((a) => a.current_cents));
  const inv = live.filter((a) => a.kind === 'investment');
  const investedPrincipal = sum(inv.map((a) => a.invested_cents ?? a.current_cents));
  const investments = by('investment');
  const res = {
    accounts: by('checking'),
    emergency: by('emergency'),
    investments,
    investedPrincipal,
    investmentGain: investments - investedPrincipal,
    otherAssets: by('other_asset'),
    liabilities: by('debt'),
  };
  const assets = res.accounts + res.emergency + res.investments + res.otherAssets;
  return { ...res, assets, netWorth: assets - res.liabilities };
}

/**
 * Evolução do patrimônio líquido ao fim de cada mês, a partir do histórico de
 * valores (snapshots). Para cada conta, usa o último valor conhecido até o fim
 * do mês; contas sem valor até então contam zero.
 */
export function netWorthHistory(
  accounts: readonly Account[],
  snapshots: readonly AccountSnapshot[],
  months: MonthKey[],
): { month: MonthKey; assets: Cents; liabilities: Cents; netWorth: Cents }[] {
  const kindById = new Map(accounts.map((a) => [a.id, a.kind]));
  const byAccount = new Map<string, AccountSnapshot[]>();
  for (const s of snapshots) {
    if (!kindById.has(s.account_id)) continue;
    const arr = byAccount.get(s.account_id) ?? [];
    arr.push(s);
    byAccount.set(s.account_id, arr);
  }
  for (const arr of byAccount.values()) arr.sort((a, b) => a.date.localeCompare(b.date));
  return months.map((month) => {
    const end = `${addMonths(month, 1)}-01`;
    let assets = 0;
    let liabilities = 0;
    for (const [id, arr] of byAccount) {
      let value: Cents | null = null;
      for (const s of arr) {
        if (s.date < end) value = s.value_cents;
        else break;
      }
      if (value === null) continue;
      if (kindById.get(id) === 'debt') liabilities += value;
      else assets += value;
    }
    return { month, assets, liabilities, netWorth: assets - liabilities };
  });
}
