/**
 * Regras de triagem inspiradas em "Investment Valuation" (Aswath Damodaran).
 * Tudo aqui é conta determinística sobre dados públicos: mesma entrada, mesmo resultado.
 * As premissas estão em ASSUMPTIONS e explicadas em docs/INVESTIMENTOS.md.
 */
import type { BondQuote, Check, FiiQuote, Macro, Part, Ranked, StockQuote } from './types.js';

export const ASSUMPTIONS = {
  /** Prêmio exigido por ações acima do juro longo. O juro longo brasileiro já embute o risco do país. */
  equityRiskPremium: 5,
  /** Beta de um negócio médio sem dívida; a dívida de cada empresa aumenta esse número. */
  unleveredBeta: 0.8,
  minBeta: 0.8,
  maxBeta: 1.8,
  taxRate: 0.34,
  highGrowthYears: 5,
  /** Teto do crescimento do lucro na fase inicial. */
  maxGrowth: 15,
  /** Queda do lucro usada no teste de folga do preço. */
  profitShock: 30,
  /** Menor perda de renda usada no teste dos FIIs (0,1 = 10%). */
  fiiIncomeShock: 0.1,
  /** Nota mínima para um ativo passar com folga. */
  solidScore: 65,
  /** Crescimento real na perpetuidade, somado à inflação esperada, e o teto da soma. */
  terminalRealGrowth: 1,
  maxTerminalGrowth: 5,
  /** Prêmio exigido dos FIIs acima do juro longo: real para imóveis, nominal para papéis. */
  propertyFiiPremium: 2,
  paperFiiPremium: 1.5,
  minStockLiquidity: 1_000_000,
  minFiiLiquidity: 300_000,
  /** Taxa de custódia da B3 no Tesouro Direto, ao ano. */
  custodyFee: 0.2,
};

const A = ASSUMPTIONS;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Converte v em nota de 0 a 100, linear entre `bad` (0) e `good` (100). */
const scale = (v: number, bad: number, good: number) => clamp(((v - bad) / (good - bad)) * 100, 0, 100);
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export const n = (v: number, d = 1) => v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
export const p = (v: number, d = 1) => `${n(v, d)}%`;
const money = (v: number) => `R$ ${n(v, 2)}`;
const bigMoney = (v: number) => (v >= 1e9 ? `R$ ${n(v / 1e9)} bi` : v >= 1e6 ? `R$ ${n(v / 1e6)} mi` : `R$ ${n(v / 1e3, 0)} mil`);

/** Nota pela posição no grupo: o menor valor recebe 100 e o maior, 0. */
function lowerIsBetter(values: number[]): (v: number) => number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length < 2) return () => 50;
  return (v) => {
    const below = sorted.filter((x) => x < v).length;
    const equal = sorted.filter((x) => x === v).length;
    return clamp(100 - ((below + Math.max(0, equal - 1) / 2) / (sorted.length - 1)) * 100, 0, 100);
  };
}

/** Reta de mínimos quadrados. */
export function regression(points: { x: number; y: number }[]): { a: number; b: number } {
  const mx = avg(points.map((q) => q.x));
  const my = avg(points.map((q) => q.y));
  const sxx = points.reduce((s, q) => s + (q.x - mx) ** 2, 0);
  const b = sxx === 0 ? 0 : points.reduce((s, q) => s + (q.x - mx) * (q.y - my), 0) / sxx;
  return { a: my - b * mx, b };
}

const total = (parts: Part[]) => Math.round(parts.reduce((s, x) => s + x.score * x.weight, 0) / parts.reduce((s, x) => s + x.weight, 0));
const byScore = (a: Ranked, b: Ranked) => b.score - a.score || a.id.localeCompare(b.id);

/* ------------------------------ Ações ------------------------------ */

/** Bancos e seguradoras: a fonte não publica EBIT nem EV para eles, e dívida é matéria-prima do negócio. */
export const isFinancial = (q: StockQuote) => q.evEbit === 0 && q.evEbitda === 0 && q.ebitMargin === 0;

export function costOfEquity(q: StockQuote, macro: Macro): number {
  const debtToMarket = isFinancial(q) ? 0 : Math.max(0, q.debtToEquity) / q.pvp;
  const beta = isFinancial(q) ? 1 : clamp(A.unleveredBeta * (1 + (1 - A.taxRate) * debtToMarket), A.minBeta, A.maxBeta);
  return macro.longNominalRate + beta * A.equityRiskPremium;
}

/**
 * Fluxo de caixa do acionista descontado em dois estágios, por ação.
 * `factor` testa um lucro menor que o informado.
 * Crescimento = ROE × parcela do lucro reinvestida, sem passar do que a receita cresceu em 5 anos; para crescer é preciso reinvestir, então o caixa
 * distribuível é lucro × (1 − g/ROE). Na perpetuidade o retorno converge para o custo de capital
 * (sem ganho extraordinário eterno) e o crescimento nunca passa do juro longo.
 */
export function intrinsicValue(q: StockQuote, macro: Macro, factor = 1): { value: number; ke: number; growth: number; terminalGrowth: number } | null {
  if (q.pl <= 0 || q.pvp <= 0 || q.price <= 0) return null;
  const pl = q.pl / factor;
  const eps = q.price / pl;
  const roe = (q.pvp / pl) * 100;
  const payout = clamp((q.dy * pl) / 100, 0, 1);
  const ke = costOfEquity(q, macro);
  const terminalGrowth = Math.min(macro.expectedInflation + A.terminalRealGrowth, A.maxTerminalGrowth, macro.longNominalRate);
  const growth = clamp(Math.min(roe * (1 - payout), q.revenueGrowth5y), 0, A.maxGrowth);
  if (ke <= terminalGrowth) return null;
  const k = ke / 100;
  let earnings = eps;
  let value = 0;
  for (let year = 1; year <= A.highGrowthYears; year++) {
    earnings *= 1 + growth / 100;
    value += (earnings * (1 - growth / roe)) / (1 + k) ** year;
  }
  const next = earnings * (1 + terminalGrowth / 100);
  value += (next * (1 - terminalGrowth / ke)) / (k - terminalGrowth / 100) / (1 + k) ** A.highGrowthYears;
  return { value, ke, growth, terminalGrowth };
}

/** Troca o lucro de 12 meses pelo normal quando o atual está acima dele: P/L e ROE passam a refletir um ano comum. */
const normalized = (q: StockQuote): StockQuote => ({ ...q, pl: q.pl / Math.min(1, q.normalProfit ?? 1) });

export function rankStocks(quotes: StockQuote[], macro: Macro): Ranked[] {
  // Filtros mínimos: negociada, patrimônio positivo e lucro (sem lucro o modelo não se aplica).
  const eligible = quotes.filter((q) => q.price > 0 && q.liquidity >= A.minStockLiquidity && q.equity > 0 && q.pvp > 0 && q.pl > 0);
  // Uma linha por empresa: fica o papel mais negociado (PETR4 em vez de PETR3).
  const best = new Map<string, StockQuote>();
  for (const q of eligible) {
    const root = q.ticker.slice(0, 4);
    const cur = best.get(root);
    if (!cur || q.liquidity > cur.liquidity) best.set(root, q);
  }
  const list = [...best.values()].map(normalized);
  if (!list.length) return [];
  const reported = new Map(eligible.map((q) => [q.ticker, q.pl]));

  const plScore = lowerIsBetter(list.map((q) => q.pl));
  const evScore = lowerIsBetter(list.filter((q) => q.evEbitda > 0).map((q) => q.evEbitda));
  // P/VP só é comparável levando em conta o ROE: quem rende mais merece P/VP maior.
  const realRoe = (q: StockQuote) => clamp((q.pvp / q.pl) * 100, 0, 60);
  const line = regression(list.map((q) => ({ x: realRoe(q), y: Math.log(q.pvp) })));
  const residual = (q: StockQuote) => Math.log(q.pvp) - (line.a + line.b * realRoe(q));
  const pvpScore = lowerIsBetter(list.map(residual));

  return list
    .map((q): Ranked | null => {
      const iv = intrinsicValue(q, macro);
      if (!iv) return null;
      const fin = isFinancial(q);
      const pl = reported.get(q.ticker)!;
      const known = q.normalProfit !== undefined;
      const peak = known ? (1 / q.normalProfit! - 1) * 100 : 0;
      const roeName = peak >= 5 ? 'ROE com lucro normal' : 'ROE';
      const roe = (q.pvp / q.pl) * 100;
      const upside = (iv.value / q.price - 1) * 100;
      const stressed = intrinsicValue(q, macro, 1 - A.profitShock / 100)?.value ?? 0;
      const oddEarnings = pl < 3 || (!fin && q.netMargin > 60);
      const expectedPvp = Math.exp(line.a + line.b * realRoe(q));

      let intrinsic = scale(upside, -60, 40);
      if (oddEarnings) intrinsic = Math.min(intrinsic, 40);
      const multiples = [plScore(q.pl), pvpScore(residual(q))];
      if (!fin && q.evEbitda > 0) multiples.push(evScore(q.evEbitda));
      let relative = avg(multiples);
      if (oddEarnings) relative = Math.min(relative, 50);
      const quality = [scale(roe - iv.ke, -12, 8)];
      if (!fin) quality.push(scale(q.roic, 4, 20), scale(q.debtToEquity, 2.5, 0.2), scale(q.ebitMargin, 0, 25));
      quality.push(scale(q.revenueGrowth5y, -5, 15));

      const parts: Part[] = [
        { label: 'Valor estimado x preço', weight: 35, score: Math.round(intrinsic) },
        { label: 'Preço relativo ao mercado', weight: 30, score: Math.round(relative) },
        { label: 'Qualidade do negócio', weight: 25, score: Math.round(avg(quality)) },
        { label: 'Dividendos', weight: 10, score: Math.round(scale(Math.min(q.dy, 12), 0, 8)) },
      ];

      const reasons: string[] = [];
      const cautions: string[] = [];
      if (upside >= 0) reasons.push(`O modelo estima ${money(iv.value)} por ação, ${p(upside, 0)} acima do preço, já exigindo retorno de ${p(iv.ke)} ao ano.`);
      else cautions.push(`O modelo estima ${money(iv.value)} por ação, ${p(-upside, 0)} abaixo do preço: o mercado já espera mais crescimento do que o lucro atual sustenta.`);
      if (q.pvp < expectedPvp * 0.85) reasons.push(`P/VP de ${n(q.pvp, 2)}, menor que os ${n(expectedPvp, 2)} típicos de empresas com ROE parecido.`);
      else if (q.pvp > expectedPvp * 1.3) cautions.push(`P/VP de ${n(q.pvp, 2)}, maior que os ${n(expectedPvp, 2)} típicos de empresas com ROE parecido.`);
      if (roe > iv.ke) reasons.push(`${roeName} de ${p(roe)}, acima do custo de capital de ${p(iv.ke)}: a empresa gera valor ao reinvestir.`);
      else cautions.push(`${roeName} de ${p(roe)}, abaixo do custo de capital de ${p(iv.ke)}.`);
      if (q.dy >= 6) reasons.push(`Pagou ${p(q.dy)} do preço em dividendos nos últimos 12 meses.`);
      if (oddEarnings) cautions.push('O lucro parece fora do normal (ganho pontual ou setor cíclico), por isso a nota de preço foi limitada.');
      if (peak >= 25) cautions.push(`O lucro de 12 meses está ${p(peak, 0)} acima do normal (margem média de 5 anos, sem trimestre fora do comum). A conta usa o lucro normal.`);
      else if (!known && !oddEarnings && pl < 5) cautions.push(`P/L de ${n(pl)} é muito baixo: o lucro pode estar no pico do ciclo e cair. Veja o histórico antes de confiar no valor estimado.`);
      if (q.dy > 12) cautions.push('Dividendo muito alto costuma ter parte extraordinária, que não se repete.');
      if (!fin && q.debtToEquity > 1.5) cautions.push(`Dívida de ${n(q.debtToEquity)} vez(es) o patrimônio.`);
      if (q.revenueGrowth5y < 0) cautions.push(`Receita encolheu ${p(-q.revenueGrowth5y)} ao ano em 5 anos.`);

      const checks: Check[] = [
        { core: true, label: 'Rende mais do que custa', why: 'Uma empresa só cria valor quando o retorno sobre o patrimônio (ROE) passa do retorno que o investidor exige.', actual: `${roeName} ${p(roe)}`, target: `acima de ${p(iv.ke)}`, ok: roe > iv.ke },
        { core: true, label: 'Preço abaixo do valor', why: 'Comprar abaixo do valor estimado dá margem para erro na conta.', actual: money(q.price), target: `abaixo de ${money(iv.value)}`, ok: upside > 0 },
        { core: true, label: 'Aguenta um lucro menor', why: `Se o lucro atual for de pico, ele cai. O preço ainda precisa valer a pena com ${A.profitShock}% a menos.`, actual: `valeria ${money(stressed)}`, target: `${money(q.price)} ou mais`, ok: stressed >= q.price },
        { label: 'Barata para o que rende', why: 'P/VP baixo só é bom quando o ROE não é baixo também. Aqui a comparação já desconta isso.', actual: `P/VP ${n(q.pvp, 2)}`, target: `até ${n(expectedPvp, 2)}`, ok: q.pvp <= expectedPvp },
        ...(fin ? [] : [{ core: true, label: 'Dívida sob controle', why: 'Dívida alta aumenta o risco e consome o lucro quando o juro está alto.', actual: `${n(q.debtToEquity, 2)} vez o patrimônio`, target: 'até 1 vez', ok: q.debtToEquity <= 1 }]),
        { label: 'Receita cresce mais que a inflação', why: 'Crescimento real sustenta o lucro dos próximos anos.', actual: `${p(q.revenueGrowth5y)} ao ano em 5 anos`, target: `acima de ${p(macro.ipca12m)}`, ok: q.revenueGrowth5y > macro.ipca12m },
        { core: true, label: 'Lucro dentro do normal', why: 'Lucro muito acima da média costuma ser passageiro, no pico do ciclo.', actual: !known ? `P/L ${n(pl)}` : peak >= 5 ? `${p(peak, 0)} acima do normal` : 'dentro do normal de 5 anos', target: known ? 'até 25% acima' : 'P/L de 5 ou mais', ok: !oddEarnings && (known ? peak <= 25 : pl >= 5) },
        { core: true, label: 'Fácil de comprar e vender', why: 'Com pouca negociação, é difícil sair sem perder no preço.', actual: `${bigMoney(q.liquidity)} por dia`, target: 'R$ 10 mi ou mais', ok: q.liquidity >= 10_000_000 },
      ];

      return {
        checks,
        id: q.ticker, title: q.ticker, subtitle: `P/L ${n(pl)} · DY ${p(q.dy)}`,
        score: total(parts), parts, reasons, cautions, price: q.price, fairValue: iv.value, upside,
        metrics: [
          { label: 'P/L', value: n(pl) }, { label: 'P/VP', value: n(q.pvp, 2) },
          ...(fin ? [] : [{ label: 'EV/EBITDA', value: n(q.evEbitda) }, { label: 'ROIC', value: p(q.roic) }, { label: 'Dívida/patrimônio', value: n(q.debtToEquity, 2) }]),
          { label: roeName, value: p(roe) }, { label: 'Dividendos (12 meses)', value: p(q.dy) },
          { label: `Valor se o lucro cair ${A.profitShock}%`, value: money(stressed) },
          { label: 'Crescimento usado no modelo', value: `${p(iv.growth)} ao ano` },
          { label: 'Retorno exigido', value: `${p(iv.ke)} ao ano` },
          { label: 'Negociação por dia', value: bigMoney(q.liquidity) },
        ],
      };
    })
    .filter((x): x is Ranked => x !== null)
    .sort(byScore);
}

/* ------------------------------ Fundos imobiliários ------------------------------ */

const VAGUE_SEGMENT = /multi|outros|h[ií]brido|n[aã]o informado/i;

/**
 * Parte da carteira em imóveis, de 0 a 1, pela CVM. Cotas de outros FIIs contam como imóveis só quando o
 * segmento do fundo é de imóveis (galpões, lojas...). Sem a CVM, vale o que a fonte de cotações indica.
 */
export function propertyShare(q: FiiQuote): number {
  const securities = /t[ií]tulos/i.test(q.segment);
  if (q.propertyShare === undefined) return securities || (q.properties === 0 && q.capRate === 0) ? 0 : 1;
  return Math.min(1, q.propertyShare + (securities || VAGUE_SEGMENT.test(q.segment) ? 0 : q.fundShare ?? 0));
}
/** Fundos de papel (recebíveis, fundos de fundos): o rendimento já inclui a inflação. */
export const isPaperFii = (q: FiiQuote) => propertyShare(q) < 0.5;

/** Renda sustentável: o menor entre o que foi distribuído e o que o fundo gerou (FFO), quando os dois existem. */
export const sustainableYield = (q: FiiQuote) => (q.ffoYield > 0 ? Math.min(q.dy, q.ffoYield) : q.dy);

export function rankFiis(quotes: FiiQuote[], macro: Macro): Ranked[] {
  const list = quotes.filter((q) => q.price > 0 && q.liquidity >= A.minFiiLiquidity && q.pvp > 0 && q.dy > 0);
  return list
    .map((q): Ranked => {
      const paper = isPaperFii(q);
      const income = sustainableYield(q);
      // Imóveis: aluguel acompanha a inflação, então a exigência é real. Papéis: exigência nominal.
      // Carteira mista: a exigência acompanha a parte de cada um.
      const exact = propertyShare(q);
      const share = exact >= 0.9 ? 1 : exact <= 0.1 ? 0 : exact;
      const required = share * (macro.longRealRate + A.propertyFiiPremium) + (1 - share) * (macro.longNominalRate + A.paperFiiPremium);
      const unverified = q.propertyShare === undefined && VAGUE_SEGMENT.test(q.segment);
      const fairValue = q.price * (income / required);
      const upside = (income / required - 1) * 100;
      // Teste de folga: perder um imóvel médio (ou 30% da renda, se o número não é informado); nos papéis, 10%.
      const shock = Math.max(A.fiiIncomeShock, share * (q.properties > 0 ? 1 / q.properties : A.profitShock / 100) + (1 - share) * A.fiiIncomeShock);
      const vacancy = clamp(q.vacancy, 0, 100);
      const trap = q.dy > 18 || q.pvp < 0.5;
      const ffoGap = q.ffoYield > 0 && q.dy > q.ffoYield * 1.05;

      let incomeScore = scale(upside, -40, 30);
      let assetScore = scale(q.pvp, 1.15, 0.75);
      if (trap) {
        incomeScore = Math.min(incomeScore, 35);
        assetScore = Math.min(assetScore, 35);
      }
      const quality = [scale(Math.log10(q.marketValue), 8, 9.5)];
      if (!paper) quality.push(scale(vacancy, 25, 0), scale(q.properties, 1, 12));
      if (q.ffoYield > 0) quality.push(scale(q.ffoYield / q.dy, 0.6, 1));

      const parts: Part[] = [
        { label: 'Renda x juro longo', weight: 40, score: Math.round(incomeScore) },
        { label: 'Preço x patrimônio', weight: 25, score: Math.round(assetScore) },
        { label: 'Qualidade da carteira', weight: 25, score: Math.round(avg(quality)) },
        { label: 'Facilidade de negociar', weight: 10, score: Math.round(scale(Math.log10(q.liquidity), 5.5, 7)) },
      ];

      const reasons: string[] = [];
      const cautions: string[] = [];
      const kind = share === 0 ? 'nominal' : share === 1 ? 'acima da inflação' : 'média entre imóveis e papéis';
      if (income >= required) reasons.push(`Renda de ${p(income)} ao ano, acima dos ${p(required)} (${kind}) exigidos para o risco.`);
      else cautions.push(`Renda de ${p(income)} ao ano, abaixo dos ${p(required)} (${kind}) exigidos para o risco.`);
      if (q.pvp < 0.95) reasons.push(`Negociado a ${n(q.pvp, 2)} do valor patrimonial.`);
      else if (q.pvp > 1.05) cautions.push(`Negociado acima do valor patrimonial (P/VP ${n(q.pvp, 2)}).`);
      if (!paper && vacancy <= 5) reasons.push(`Vacância baixa, de ${p(vacancy)}.`);
      if (!paper && vacancy > 12) cautions.push(`Vacância de ${p(vacancy)}.`);
      if (!paper && q.properties > 0 && q.properties <= 2) cautions.push('Depende de um ou dois imóveis.');
      if (ffoGap) cautions.push('Distribuiu mais do que gerou de caixa (FFO): o rendimento pode cair.');
      if (trap) cautions.push('Rendimento ou desconto fora do normal costuma indicar problema na carteira, por isso a nota foi limitada.');
      if (q.pvp < 0.65) cautions.push('Desconto grande sobre o patrimônio: o mercado pode ver um problema ou duvidar da avaliação dos bens.');
      if (q.propertyShare !== undefined && share < 1) cautions.push(`${p((1 - exact) * 100, 0)} da carteira está em papéis de crédito ou cotas de outros fundos, em que parte da renda só repõe a inflação.`);
      if (unverified) cautions.push('Não foi possível confirmar na CVM se o fundo tem imóveis ou papéis.');
      if (paper && q.propertyShare === undefined) cautions.push('Sem imóveis informados na fonte: tratado como fundo de papel, em que parte da renda só repõe a inflação.');

      const checks: Check[] = [
        { core: true, label: 'Renda paga o risco', why: 'O fundo precisa render mais que um título do Tesouro, que não tem risco de imóvel nem de inquilino.', actual: `${p(income)} ao ano`, target: `acima de ${p(required)}${share === 1 ? ' mais inflação' : ''}`, ok: income >= required },
        ...(q.ffoYield > 0 ? [{ core: true, label: 'Distribui só o que gera', why: 'Se paga mais do que gera, o rendimento atual não se mantém.', actual: `paga ${p(q.dy)}, gera ${p(q.ffoYield)}`, target: 'gerar pelo menos o que paga', ok: !ffoGap }] : []),
        { core: true, label: 'Preço até o valor patrimonial', why: 'P/VP abaixo de 1 é comprar os bens com desconto. Abaixo de 0,5 costuma ser sinal de problema.', actual: `P/VP ${n(q.pvp, 2)}`, target: 'de 0,50 a 1,00', ok: q.pvp >= 0.5 && q.pvp <= 1 },
        { core: true, label: 'Aguenta perder renda', why: paper ? 'Um devedor pode atrasar. O preço ainda precisa valer a pena com um pouco menos de renda.' : 'Um inquilino grande pode sair. O preço ainda precisa valer a pena sem a renda de um imóvel médio.', actual: `valeria ${money(fairValue * (1 - shock))} com ${p(shock * 100, 0)} a menos`, target: `${money(q.price)} ou mais`, ok: fairValue * (1 - shock) >= q.price },
        ...(paper ? [] : [
          { core: true, label: 'Imóveis ocupados', why: 'Imóvel vazio não paga aluguel e ainda gera despesa.', actual: `${p(vacancy)} vagos`, target: 'até 10%', ok: vacancy <= 10 },
          { label: 'Não depende de um imóvel só', why: 'Com vários imóveis, perder um inquilino pesa menos.', actual: `${q.properties} ${q.properties === 1 ? 'imóvel' : 'imóveis'}`, target: '5 ou mais', ok: q.properties >= 5 },
        ]),
        { core: true, label: 'Fácil de comprar e vender', why: 'Com pouca negociação, é difícil sair sem perder no preço.', actual: `${bigMoney(q.liquidity)} por dia`, target: 'R$ 1 mi ou mais', ok: q.liquidity >= 1_000_000 },
      ];

      return {
        checks,
        id: q.ticker, title: q.ticker, subtitle: `DY ${p(q.dy)} · ${q.segment}`, ...(unverified ? { unverified: 'Carteira não confirmada na CVM.' } : {}),
        score: total(parts), parts, reasons, cautions, price: q.price, fairValue, upside,
        metrics: [
          { label: 'Segmento', value: q.segment }, ...(q.propertyShare !== undefined ? [{ label: 'Carteira em imóveis', value: p(exact * 100, 0) }] : []), { label: 'Dividendos (12 meses)', value: p(q.dy) }, { label: 'FFO yield', value: q.ffoYield ? p(q.ffoYield) : '—' },
          { label: 'Renda exigida', value: `${p(required)} (${kind})` }, { label: 'P/VP', value: n(q.pvp, 2) },
          ...(paper ? [] : [{ label: 'Vacância', value: p(vacancy) }, { label: 'Imóveis', value: String(q.properties) }]),
          { label: 'Valor de mercado', value: bigMoney(q.marketValue) }, { label: 'Negociação por dia', value: bigMoney(q.liquidity) },
        ],
      };
    })
    .sort(byScore);
}

/* ------------------------------ Tesouro Direto ------------------------------ */

export const yearsBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / (365.25 * 86_400_000);

export function incomeTaxRate(years: number): number {
  const days = years * 365.25;
  return days <= 180 ? 22.5 : days <= 360 ? 20 : days <= 720 ? 17.5 : 15;
}

/** Retorno anual depois do imposto (cobrado no fim) e da taxa anual. */
export function netReturn(gross: number, years: number, taxRate: number, fee: number): number {
  const g = (1 + (gross - fee) / 100) ** years - 1;
  return ((1 + g * (1 - taxRate / 100)) ** (1 / years) - 1) * 100;
}
/** Retorno líquido no Tesouro Direto: imposto regressivo e custódia. */
export const netAnnualReturn = (gross: number, years: number) => netReturn(gross, years, incomeTaxRate(years), A.custodyFee);

export function rankBonds(quotes: BondQuote[], macro: Macro, today: string): Ranked[] {
  return quotes
    .map((q) => ({ q, years: yearsBetween(today, q.maturity) }))
    .filter(({ years }) => years > 0.25)
    .map(({ q, years }): Ranked => {
      const indexer = q.kind === 'selic' ? macro.selic : q.kind === 'ipca' ? macro.expectedInflation : 0;
      const gross = ((1 + q.rate / 100) * (1 + indexer / 100) - 1) * 100;
      const net = netAnnualReturn(gross, years);
      const selicNet = netAnnualReturn(macro.selic, years);
      const spread = net - selicNet;
      const realNet = ((1 + net / 100) / (1 + macro.expectedInflation / 100) - 1) * 100;
      // Inflação média que faz o prefixado empatar com o IPCA+ longo.
      const breakeven = ((1 + q.rate / 100) / (1 + macro.longRealRate / 100) - 1) * 100;
      const swing = q.kind === 'selic' ? 0 : years * (q.coupons ? 0.6 : 0.9);

      const parts: Part[] = [
        { label: 'Retorno x Selic', weight: 45, score: Math.round(scale(spread, -3, 1.5)) },
        { label: 'Ganho acima da inflação', weight: 30, score: Math.round(scale(realNet, 0, 8)) },
        { label: 'Estabilidade até o vencimento', weight: 25, score: Math.round(scale(swing, 12, 0)) },
      ];

      const reasons: string[] = [];
      const cautions: string[] = [];
      if (q.kind === 'selic') {
        reasons.push('Oscila muito pouco e pode ser resgatado a qualquer dia útil: serve de referência para os demais.');
        cautions.push(`A conta supõe a Selic parada em ${p(macro.selic, 2)}; se ela cair, o retorno cai junto.`);
      } else {
        if (spread >= 0) reasons.push(`Rende ${n(spread)} ponto(s) ao ano a mais que a Selic atual, já sem imposto e custódia.`);
        else cautions.push(`Rende ${n(-spread)} ponto(s) ao ano a menos que a Selic atual. Só compensa se os juros caírem.`);
        if (q.kind === 'ipca') reasons.push(`Garante ${p(q.rate, 2)} ao ano acima da inflação, antes do imposto, para quem leva até ${q.maturity.slice(0, 4)}.`);
        if (q.kind === 'prefixado') {
          const msg = `Ganha do Tesouro IPCA+ se a inflação média ficar abaixo de ${p(breakeven)} ao ano (expectativa atual: ${p(macro.expectedInflation)}).`;
          (breakeven > macro.expectedInflation ? reasons : cautions).push(msg);
        }
        if (swing > 4) cautions.push(`Vendido antes do prazo, pode dar prejuízo: se o juro subir 1 ponto, o preço cai perto de ${n(swing, 0)}%.`);
      }
      const rateLabel = q.kind === 'selic' ? `Selic + ${p(q.rate, 2)}` : q.kind === 'ipca' ? `IPCA + ${p(q.rate, 2)}` : p(q.rate, 2);
      const checks: Check[] = [
        { label: 'Ganha bem da inflação', why: 'É o que sobra de verdade no poder de compra, já sem imposto e custódia.', actual: `${p(realNet)} ao ano`, target: '4% ou mais', ok: realNet >= 4 },
        { label: 'Compete com a Selic', why: 'O Tesouro Selic é a opção de menor risco. Sair dele precisa valer a pena.', actual: `${p(net)} líquidos`, target: `perto de ${p(selicNet)} ou mais`, ok: spread >= -0.5 },
        { label: 'Preço oscila pouco antes do prazo', why: 'Importa se você puder precisar do dinheiro antes do vencimento.', actual: swing ? `cerca de ${n(swing, 0)}% a cada ponto de juro` : 'quase não oscila', target: 'até 4%', ok: swing <= 4 },
        { label: 'Protege de surpresas', why: 'Prefixado perde se a inflação disparar. Selic e IPCA+ acompanham o cenário.', actual: q.kind === 'prefixado' ? 'taxa travada' : q.kind === 'ipca' ? 'acompanha a inflação' : 'acompanha os juros', target: 'corrigido pelo juro ou pela inflação', ok: q.kind !== 'prefixado' },
      ];

      return {
        checks,
        id: `${q.kind}-${q.coupons ? 'juros-' : ''}${q.maturity}`, title: q.name.replace(' com Juros Semestrais', ''), subtitle: `${rateLabel} ao ano${q.coupons ? ' · juros semestrais' : ''}`,
        bond: { kind: q.kind, rate: q.rate, maturity: q.maturity, coupons: q.coupons },
        score: total(parts), parts, reasons, cautions, price: q.unitPrice, fairValue: null, upside: null,
        metrics: [
          { label: 'Taxa', value: rateLabel }, { label: 'Vencimento', value: q.maturity.split('-').reverse().join('/') },
          { label: 'Retorno líquido estimado', value: `${p(net)} ao ano` }, { label: 'Selic líquida no mesmo prazo', value: `${p(selicNet)} ao ano` },
          { label: 'Líquido acima da inflação', value: `${p(realNet)} ao ano` }, { label: 'Paga juros a cada 6 meses', value: q.coupons ? 'Sim' : 'Não' },
        ],
      };
    })
    .sort(byScore);
}

/** Juros longos tirados dos títulos do Tesouro: o vencimento mais próximo de 10 anos. */
export function longRates(bonds: BondQuote[], today: string): { nominal: number; real: number } | null {
  const pick = (kind: 'prefixado' | 'ipca') =>
    bonds.filter((b) => b.kind === kind && yearsBetween(today, b.maturity) >= 3)
      .sort((a, b) => Math.abs(yearsBetween(today, a.maturity) - 10) - Math.abs(yearsBetween(today, b.maturity) - 10))[0];
  const nominal = pick('prefixado');
  const real = pick('ipca');
  return nominal && real ? { nominal: nominal.rate, real: real.rate } : null;
}
