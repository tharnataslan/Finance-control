/** Situação da pessoa para investir, lida dos lançamentos do app. Nada é gravado nem enviado. */
import { addMonths } from '../../lib/dates';
import type { Cents, ISODate, MonthKey } from '../types';
import type { Ledger } from '../ledger';
import { goalProgress, investmentTrack, currentBalance, monthSummary, projection } from '../finance';
import { yearsBetween } from './rules';
import type { Ranked } from './types';

export const RESERVE_MONTHS = 6;

export interface GoalPlan {
  id: string;
  name: string;
  remainingCents: Cents;
  deadline: ISODate;
  /** Título que combina com o prazo, ou null sem lista do Tesouro. */
  bond: Ranked | null;
  why: string;
}

export interface Picture {
  /** Meses fechados usados na média; vazio = só o mês atual, ainda previsto. */
  months: MonthKey[];
  /** Média de receitas menos despesas. Null sem lançamentos. */
  leftoverCents: Cents | null;
  /** Quanto pode sair do saldo hoje sem faltar para as contas deste mês e dos dois próximos. */
  freeCents: Cents;
  investedCents: Cents;
  reserveTargetCents: Cents | null;
  step: 'sem-dados' | 'sem-folga' | 'reserva' | 'livre';
  /** Quanto falta para a reserva. */
  reserveGapCents: Cents;
  goals: GoalPlan[];
}

/** Prazo curto pede Selic; prazo longo, o IPCA+ que vence mais perto da data, sem passar dela. */
export function bondForDeadline(bonds: Ranked[], deadline: ISODate, today: ISODate): { bond: Ranked | null; why: string } {
  const long = yearsBetween(today, deadline) >= 2
    ? bonds.filter((r) => r.bond?.kind === 'ipca' && !r.bond.coupons && r.bond.maturity <= deadline && yearsBetween(today, r.bond.maturity) >= 2).sort((a, b) => b.bond!.maturity.localeCompare(a.bond!.maturity))[0]
    : undefined;
  if (long) return { bond: long, why: 'Vence antes da data e protege da inflação.' };
  return { bond: bonds.find((r) => r.bond?.kind === 'selic') ?? null, why: 'Quase não oscila, e dá para resgatar na data que precisar.' };
}

export function financialPicture(ledger: Ledger, bonds: Ranked[]): Picture {
  const active = (m: MonthKey) => {
    const s = monthSummary(ledger, m);
    return s.incomeTotal > 0 || s.expenseTotal > 0 ? s : null;
  };
  const closed = [1, 2, 3].map((i) => active(addMonths(ledger.currentMonth, -i))).filter((s) => s !== null);
  const current = active(ledger.currentMonth);
  const used = closed.length ? closed : current ? [current] : [];
  const mean = (f: (s: (typeof used)[number]) => Cents) => Math.round(used.reduce((t, s) => t + f(s), 0) / used.length);

  const lowest = Math.min(currentBalance(ledger), ...projection(ledger, 3).map((m) => m.closing));
  const freeCents = Math.max(0, lowest);
  const investedCents = investmentTrack(ledger, ledger.today).invested;
  const expense = used.length ? mean((s) => s.expenseTotal) : 0;
  const reserveTargetCents = expense > 0 ? expense * RESERVE_MONTHS : null;
  const reserveGapCents = Math.max(0, (reserveTargetCents ?? 0) - freeCents - investedCents);

  const goals = ledger.state.goals
    .filter((g) => !g.archived && g.deadline && g.deadline > ledger.today && g.savedCents < g.targetCents)
    .sort((a, b) => a.deadline!.localeCompare(b.deadline!))
    .slice(0, 3)
    .map((g) => ({ id: g.id, name: g.name, deadline: g.deadline!, remainingCents: goalProgress(g, ledger.today).remainingCents, ...bondForDeadline(bonds, g.deadline!, ledger.today) }));

  return {
    months: closed.map((s) => s.month), leftoverCents: used.length ? mean((s) => s.result) : null,
    freeCents, investedCents, reserveTargetCents, reserveGapCents, goals,
    step: reserveTargetCents === null ? 'sem-dados' : freeCents === 0 ? 'sem-folga' : reserveGapCents > 0 ? 'reserva' : 'livre',
  };
}
