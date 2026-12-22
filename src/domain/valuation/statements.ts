/** Contas sobre os balanços oficiais da CVM: trimestre isolado, comparações e lucro normal. */

export interface Period { start: string; end: string; revenue: number | null; profit: number | null }
export interface Trio { now: number; previous: number | null; yearAgo: number | null }
export interface Statements {
  /** Fim do último trimestre publicado. */
  end: string;
  profit: Trio | null;
  revenue: Trio | null;
  /** Lucro normal ÷ lucro dos últimos 12 meses. Abaixo de 1 = lucro atual acima do normal. */
  normalProfit?: number;
  url: string;
}
/** O que o fundo tem de fato, pelos informes oficiais. */
export interface Portfolio {
  date: string;
  /** Parte investida em imóveis, direto ou por empresas do fundo, de 0 a 1. */
  propertyShare: number;
  /** Parte investida em cotas de outros FIIs, de 0 a 1. */
  fundShare: number;
  /** Vacância dos imóveis prontos, ponderada pela área, do trimestre mais novo para o mais antigo (em %). */
  vacancy: { date: string; value: number }[];
}

const days = (a: Period) => (Date.parse(a.end) - Date.parse(a.start)) / 86_400_000;

/** Fim do mês, `months` meses antes. */
export function monthsBefore(end: string, months: number): string {
  const [y, m] = end.split('-').map(Number);
  return new Date(Date.UTC(y, m - months, 0)).toISOString().slice(0, 10);
}

/** Valor de um trimestre: publicado direto ou, no 4º, o ano menos os nove meses. */
export function quarter(periods: Period[], end: string, key: 'revenue' | 'profit'): number | null {
  const at = periods.filter((x) => x.end === end && x[key] !== null);
  const direct = at.find((x) => days(x) < 100);
  if (direct) return direct[key];
  const before = monthsBefore(end, 3);
  for (const long of at) {
    const rest = periods.find((x) => x.start === long.start && x.end === before && x[key] !== null);
    if (rest) return long[key]! - rest[key]!;
  }
  return null;
}

export function summarize(periods: Period[], url: string): Statements | null {
  const end = periods.map((x) => x.end).sort().at(-1);
  if (!end) return null;
  const trio = (key: 'revenue' | 'profit'): Trio | null => {
    const now = quarter(periods, end, key);
    return now === null ? null : { now, previous: quarter(periods, monthsBefore(end, 3), key), yearAgo: quarter(periods, monthsBefore(end, 12), key) };
  };
  const quarters = (key: 'revenue' | 'profit') => [0, 3, 6, 9].map((m) => quarter(periods, monthsBefore(end, m), key));
  const last12 = (key: 'revenue' | 'profit') => quarters(key).reduce<number | null>((s, v) => (s === null || v === null ? null : s + v), 0);
  const out: Statements = { end, profit: trio('profit'), revenue: trio('revenue'), url };
  const revenue = last12('revenue');
  const profit = last12('profit');
  const years = periods.filter((x) => days(x) > 350 && x.end < end && x.revenue && x.revenue > 0 && x.profit !== null).sort((a, b) => b.end.localeCompare(a.end)).slice(0, 4);
  if (revenue && revenue > 0 && profit && profit > 0 && years.length >= 3) {
    const margins = [profit / revenue, ...years.map((x) => x.profit! / x.revenue!)];
    const byMargin = margins.reduce((a, b) => a + b, 0) / margins.length / margins[0];
    // Um trimestre com mais de 40% do lucro do ano (venda de um ativo, por exemplo) sai da conta: valem os outros três.
    const best = Math.max(...quarters('profit').map((v) => v!));
    const withoutBest = best / profit > 0.4 ? ((profit - best) * 4) / 3 / profit : 1;
    out.normalProfit = Math.max(0.1, Math.min(byMargin, withoutBest === 1 ? Infinity : withoutBest));
  }
  return out;
}

/** Variação em %, só quando a base é positiva (de prejuízo para lucro não há percentual que faça sentido). */
export const change = (now: number, base: number | null): number | null => (base === null || base <= 0 ? null : (now / base - 1) * 100);
