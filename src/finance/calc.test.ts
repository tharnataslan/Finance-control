import { describe, expect, it } from 'vitest';
import { annualSummary, budgetStatus, expensesByCategory, netWorth, netWorthHistory, totals, alertLevel, change, divRound } from './calc';
import { occurrences, pendingOccurrences } from './recurrence';
import { formatBRL, parseBRL, percent } from '../lib/money';
import { addMonths, lastMonths, dateInMonth } from '../lib/dates';
import type { Account, Category, Recurrence } from '../data/types';

const tx = (kind: 'income' | 'expense' | 'refund' | 'transfer', amount_cents: number, date: string, status: 'done' | 'pending' = 'done', category_id: string | null = 'c1') => ({
  kind, amount_cents, date, status, category_id: kind === 'transfer' ? null : category_id,
});

const cats: Category[] = [
  { id: 'c1', household_id: 'h', kind: 'expense', name: 'Moradia', icon: 'home', color: '#257de0', archived: false, sort: 1 },
  { id: 'c2', household_id: 'h', kind: 'expense', name: 'Lazer', icon: 'x', color: '#f47230', archived: false, sort: 2 },
];

describe('money', () => {
  it('parses Brazilian formats without floating point errors', () => {
    expect(parseBRL('1.234,56')).toEqual({ ok: true, cents: 123456 });
    expect(parseBRL('R$ 0,10')).toEqual({ ok: true, cents: 10 });
    expect(parseBRL('1234.5')).toEqual({ ok: true, cents: 123450 });
    expect(parseBRL('1.234')).toEqual({ ok: true, cents: 123400 });
    expect(parseBRL('10')).toEqual({ ok: true, cents: 1000 });
    expect(parseBRL('0,1')).toEqual({ ok: true, cents: 10 });
    expect(parseBRL('1,234').ok).toBe(false);
    expect(parseBRL('abc').ok).toBe(false);
    expect(parseBRL('').ok).toBe(false);
  });
  it('sums 0,10 + 0,20 exactly', () => {
    const t = totals([tx('expense', 10, '2026-01-01'), tx('expense', 20, '2026-01-02')]);
    expect(t.expense).toBe(30);
  });
  it('formats', () => {
    expect(formatBRL(123456).replace(/\s/g, ' ')).toBe('R$ 1.234,56');
    expect(formatBRL(-5).replace(/\s/g, ' ')).toBe('-R$ 0,05');
    expect(formatBRL(0).replace(/\s/g, ' ')).toBe('R$ 0,00');
  });
  it('percent handles zero base', () => {
    expect(percent(1, 0)).toBeNull();
    expect(percent(1, 3)).toBe(33.3);
  });
});

describe('totals', () => {
  const data = [
    tx('income', 500000, '2026-03-05'),
    tx('income', 100000, '2026-03-20', 'pending'),
    tx('expense', 120000, '2026-03-10'),
    tx('expense', 30000, '2026-03-15', 'pending'),
    tx('refund', 20000, '2026-03-16'),
    tx('transfer', 200000, '2026-03-17'),
  ];
  it('realized excludes pending and transfers; refunds reduce expenses', () => {
    const t = totals(data);
    expect(t.income).toBe(500000);
    expect(t.expense).toBe(100000);
    expect(t.balance).toBe(400000);
    expect(t.savings).toBe(400000);
    expect(t.savingsRate).toBe(80);
    expect(t.pendingIncome).toBe(100000);
    expect(t.pendingExpense).toBe(30000);
  });
  it('forecast includes pending', () => {
    const t = totals(data, 'forecast');
    expect(t.income).toBe(600000);
    expect(t.expense).toBe(130000);
  });
  it('no income: rate is null, negative balance gives zero savings', () => {
    const t = totals([tx('expense', 1000, '2026-01-01')]);
    expect(t.savingsRate).toBeNull();
    expect(t.balance).toBe(-1000);
    expect(t.savings).toBe(0);
  });
});

describe('categories', () => {
  it('nets refunds per category and drops non-positive', () => {
    const s = expensesByCategory([tx('expense', 1000, '2026-01-01', 'done', 'c1'), tx('refund', 400, '2026-01-02', 'done', 'c1'), tx('expense', 300, '2026-01-02', 'done', 'c2'), tx('refund', 500, '2026-01-02', 'done', 'c2')], cats);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ categoryId: 'c1', value: 600, share: 100 });
  });
});

describe('annual', () => {
  it('handles empty months in averages and best/worst', () => {
    const a = annualSummary([
      tx('income', 300000, '2026-01-10'), tx('expense', 100000, '2026-01-12'),
      tx('income', 300000, '2026-02-10'), tx('expense', 350000, '2026-02-12'),
      tx('income', 999999, '2025-12-31'),
    ], 2026);
    expect(a.income).toBe(600000);
    expect(a.expense).toBe(450000);
    expect(a.activeMonths).toBe(2);
    expect(a.avgExpense).toBe(225000);
    expect(a.best?.month).toBe('2026-01');
    expect(a.worst?.month).toBe('2026-02');
    expect(a.cumulative[1].value).toBe(150000);
    expect(a.cumulative[11].value).toBe(150000);
    expect(a.savingsRate).toBe(25);
  });
  it('empty year', () => {
    const a = annualSummary([], 2026);
    expect(a.avgIncome).toBeNull();
    expect(a.best).toBeNull();
    expect(a.savingsRate).toBeNull();
  });
});

describe('budget', () => {
  it('alerts at threshold and over', () => {
    expect(alertLevel(79, 100, 80)).toBe('ok');
    expect(alertLevel(80, 100, 80)).toBe('warn');
    expect(alertLevel(100, 100, 80)).toBe('warn');
    expect(alertLevel(101, 100, 80)).toBe('over');
  });
  it('computes example from spec', () => {
    const b = budgetStatus('2026-03', [tx('expense', 385000, '2026-03-02')],
      { household_id: 'h', month: '2026-03', total_limit_cents: 450000, savings_goal_cents: null, warn_pct: 80 },
      [{ household_id: 'h', month: '2026-03', category_id: 'c1', limit_cents: 400000 }], cats);
    expect(b.remaining).toBe(65000);
    expect(b.usedPct).toBe(85.6);
    expect(b.level).toBe('warn');
    expect(b.lines[0]).toMatchObject({ spent: 385000, remaining: 15000, level: 'warn' });
  });
});

describe('net worth', () => {
  const acc = (id: string, kind: Account['kind'], current_cents: number, invested_cents: number | null = null): Account => ({
    id, household_id: 'h', kind, name: id, institution: null, investment_type: null, invested_cents, current_cents, updated_on: '2026-01-01', archived: false,
  });
  it('assets minus liabilities', () => {
    const n = netWorth([acc('a', 'checking', 10000), acc('b', 'investment', 55000, 50000), acc('c', 'debt', 20000), acc('d', 'emergency', 30000)]);
    expect(n.assets).toBe(95000);
    expect(n.liabilities).toBe(20000);
    expect(n.netWorth).toBe(75000);
    expect(n.investmentGain).toBe(5000);
  });
  it('history uses last known snapshot', () => {
    const h = netWorthHistory([acc('a', 'checking', 0), acc('c', 'debt', 0)], [
      { id: '1', household_id: 'h', account_id: 'a', date: '2026-01-15', value_cents: 1000 },
      { id: '2', household_id: 'h', account_id: 'a', date: '2026-03-01', value_cents: 3000 },
      { id: '3', household_id: 'h', account_id: 'c', date: '2026-02-01', value_cents: 500 },
    ], ['2025-12', '2026-01', '2026-02', '2026-03']);
    expect(h.map((r) => r.netWorth)).toEqual([0, 1000, 500, 2500]);
  });
});

describe('dates', () => {
  it('year rollover', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(lastMonths('2026-02', 3)).toEqual(['2025-12', '2026-01', '2026-02']);
    expect(dateInMonth('2028-02', 31)).toBe('2028-02-29');
  });
  it('change vs previous', () => {
    expect(change(150, 100)).toBe(50);
    expect(change(100, 0)).toBeNull();
    expect(divRound(5, 2)).toBe(3);
  });
});

describe('recurrence', () => {
  const base: Recurrence = {
    id: 'r', household_id: 'h', kind: 'expense', description: 'Aluguel', amount_cents: 1, category_id: 'c1', payment_method: null,
    frequency: 'monthly', due_day: 31, start_date: '2026-01-10', end_date: '2026-04-30', active: true, generated_until: null,
  };
  it('monthly clamps day and respects end', () => {
    expect(occurrences(base, '2026-01-01', '2026-12-31')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  });
  it('weekly', () => {
    // 2026-01-10 é sábado (6); due_day 1 = segunda
    expect(occurrences({ ...base, frequency: 'weekly', due_day: 1, end_date: null }, '2026-01-01', '2026-01-25')).toEqual(['2026-01-12', '2026-01-19']);
  });
  it('yearly', () => {
    expect(occurrences({ ...base, frequency: 'yearly', due_day: 5, end_date: null }, '2026-01-01', '2028-12-31')).toEqual(['2027-01-05', '2028-01-05']);
  });
  it('never regenerates past generated_until', () => {
    const r = { ...base, end_date: null, generated_until: '2026-02-28' };
    expect(pendingOccurrences(r, '2026-02-15')).toEqual(['2026-03-31']);
  });
});
