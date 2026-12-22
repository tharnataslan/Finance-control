/** Compara a taxa de um CDB, LCI ou LCA, digitada pela pessoa, com o Tesouro Direto. */
import type { ISODate } from '../types.js';
import { incomeTaxRate, n, netAnnualReturn, netReturn, p, yearsBetween } from './rules.js';
import type { Macro, Ranked } from './types.js';

export type Product = 'cdb' | 'lci' | 'lca';
/** Como a taxa é informada: % do CDI, taxa fixa ao ano ou IPCA mais uma taxa. */
export type RateKind = 'cdi' | 'fixa' | 'ipca';

export interface Offer {
  product: Product;
  kind: RateKind;
  rate: number;
  months: number;
  amountCents: number;
}

export interface Comparison {
  /** Líquido ao ano da oferta. */
  net: number;
  tax: number;
  rivals: { name: string; net: number }[];
  verdict: 'melhor' | 'empate' | 'pior';
  headline: string;
  /** Taxa mínima, no mesmo formato digitado, para passar do Tesouro com vantagem. */
  minimum: number;
  notes: string[];
}

/** O CDI costuma ficar 0,10 ponto abaixo da meta da Selic. */
const CDI_GAP = 0.1;
/** Vantagem líquida mínima para compensar o risco do banco e o dinheiro preso. */
export const EDGE = 0.5;
/** Garantia do FGC por pessoa e por instituição. */
const FGC_CENTS = 25_000_000;
/** Lei 15.588/2026: LCI e LCA pagas a partir desta data têm 5% de imposto. */
const LCI_TAX_FROM = '2027-01-01';

export const offerTax = (product: Product, years: number, today: ISODate) => (product === 'cdb' ? incomeTaxRate(years) : today >= LCI_TAX_FROM ? 5 : 0);

const gross = (kind: RateKind, rate: number, m: Macro) =>
  kind === 'cdi' ? ((m.selic - CDI_GAP) * rate) / 100 : kind === 'fixa' ? rate : ((1 + rate / 100) * (1 + m.expectedInflation / 100) - 1) * 100;

export function compareOffer(o: Offer, macro: Macro, bonds: Ranked[], today: ISODate): Comparison {
  const years = o.months / 12;
  const tax = offerTax(o.product, years, today);
  const netOf = (rate: number) => netReturn(gross(o.kind, rate, macro), years, tax, 0);
  const net = netOf(o.rate);

  const rivals = [{ name: 'Tesouro Selic', net: netAnnualReturn(macro.selic, years) }];
  if (o.kind !== 'cdi') {
    // Título do mesmo tipo com vencimento parecido. Longe do prazo, a comparação enganaria.
    const kind = o.kind === 'fixa' ? 'prefixado' : 'ipca';
    const gap = (r: Ranked) => Math.abs(yearsBetween(today, r.bond!.maturity) - years);
    const same = bonds.filter((r) => r.bond?.kind === kind && !r.bond.coupons).sort((a, b) => gap(a) - gap(b))[0];
    if (same && gap(same) <= 1) rivals.push({ name: same.title, net: netAnnualReturn(gross(o.kind, same.bond!.rate, macro), years) });
  }
  const best = rivals.reduce((a, b) => (b.net > a.net ? b : a));
  const diff = net - best.net;
  const verdict = diff >= EDGE ? 'melhor' : diff >= 0 ? 'empate' : 'pior';

  let lo = 0, hi = o.kind === 'cdi' ? 500 : 100;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (netOf(mid) >= best.net + EDGE) hi = mid; else lo = mid;
  }

  const notes: string[] = [];
  notes.push(o.product === 'cdb' ? `CDB paga ${p(tax)} de imposto sobre o rendimento nesse prazo.`
    : tax ? 'LCI e LCA novas pagam 5% de imposto sobre o rendimento desde janeiro de 2027.'
      : 'Isenta de imposto se for emitida e paga até 31/12/2026. A partir de 2027, LCI e LCA novas pagam 5% sobre o rendimento.');
  if (o.product !== 'cdb' && o.months < 6) notes.push('LCI e LCA têm prazo mínimo de 6 meses. Confira a oferta.');
  if (o.product !== 'cdb' && o.kind === 'ipca' && o.months >= 6 && o.months < (o.product === 'lci' ? 36 : 12)) notes.push(`${o.product.toUpperCase()} corrigida pela inflação costuma ter prazo mínimo de ${o.product === 'lci' ? 36 : 12} meses. Confira a oferta.`);
  notes.push(o.amountCents > FGC_CENTS ? 'O valor passa de R$ 250 mil, o limite do FGC por pessoa em cada instituição. O que passar fica sem garantia.' : 'O FGC garante até R$ 250 mil por pessoa em cada instituição, somando tudo o que você tem nela, com o rendimento.');
  if (o.kind === 'cdi' ? o.rate > 120 : gross(o.kind, o.rate, macro) > macro.selic * 1.2) notes.push('Taxa bem acima do comum: em geral o banco paga mais porque tem mais risco.');
  notes.push('Pergunte se dá para resgatar antes do prazo. O Tesouro Selic pode ser vendido em qualquer dia útil.');
  if (o.kind !== 'fixa') notes.push(o.kind === 'cdi' ? 'A conta supõe a Selic parada no nível de hoje.' : `A conta supõe inflação de ${p(macro.expectedInflation)} ao ano.`);

  const headline = verdict === 'melhor' ? `Vale a pena: rende ${n(diff)} ponto ao ano a mais que o ${best.name}, já sem imposto.`
    : verdict === 'empate' ? `Quase empata com o ${best.name}. A diferença não paga o risco do banco.`
      : `Rende menos que o ${best.name}, que tem menos risco.`;
  return { net, tax, rivals, verdict, headline, minimum: Math.ceil(hi * 10) / 10, notes };
}

