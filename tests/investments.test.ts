import { afterEach, describe, expect, it, vi } from 'vitest';
import { scan } from '../server/market';
import { mergeScan } from '../src/app/investments';
import { parseFiis, parseNumberBR, parseStocks, treasuryReader } from '../src/domain/valuation/parse';
import { costOfEquity, incomeTaxRate, intrinsicValue, netAnnualReturn, rankFiis, rankStocks, regression } from '../src/domain/valuation/rules';
import type { FiiQuote, Macro, StockQuote } from '../src/domain/valuation/types';
import { fakeMarket, fiisHtml, stocksHtml, treasuryCsv } from './marketFixtures';

const NOW = new Date('2026-12-22T15:00:00Z');
const macro: Macro = { selic: 14, ipca12m: 4.4, expectedInflation: 4, inflationSource: 'focus', longNominalRate: 13, longRealRate: 7, longRateSource: 'tesouro' };
const stock = (o: Partial<StockQuote> = {}): StockQuote => ({ ticker: 'AAAA3', price: 10, pl: 10, pvp: 2, dy: 5, evEbit: 6, evEbitda: 5, ebitMargin: 20, netMargin: 12, roic: 15, roe: 20, liquidity: 5e7, equity: 1e9, debtToEquity: 0, revenueGrowth5y: 8, ...o });
const fii = (o: Partial<FiiQuote> = {}): FiiQuote => ({ ticker: 'AAAA11', segment: 'Logística', price: 100, ffoYield: 9, dy: 9, pvp: 0.9, marketValue: 2e9, liquidity: 5e6, properties: 10, capRate: 9, vacancy: 3, ...o });

afterEach(() => vi.restoreAllMocks());

describe('leitura das fontes', () => {
  it('converte números brasileiros e recusa texto', () => {
    expect(parseNumberBR('1.605,65%')).toBe(1605.65);
    expect(parseNumberBR('-0,98%')).toBe(-0.98);
    expect(parseNumberBR('196.308.000')).toBe(196308000);
    expect(parseNumberBR('-')).toBeNull();
    expect(parseNumberBR('')).toBeNull();
    expect(parseNumberBR('n/d')).toBeNull();
  });
  it('lê ações e FIIs pelo nome da coluna', () => {
    const s = parseStocks(stocksHtml());
    expect(s).toHaveLength(126);
    expect(s[0]).toMatchObject({ ticker: 'BOAA3', price: 20, pl: 6, pvp: 1.2, dy: 8, liquidity: 8e7, debtToEquity: 0.3, revenueGrowth5y: 12 });
    expect(parseFiis(fiisHtml())[1]).toMatchObject({ ticker: 'PAPE11', segment: 'Títulos e Val. Mob.', dy: 12.5, properties: 0 });
  });
  it('acusa mudança de layout em vez de ler a coluna errada', () => {
    expect(() => parseStocks(stocksHtml().replace('>P/VP<', '>Outra<'))).toThrow(/coluna "pvp"/);
    expect(() => parseStocks('<html>Verificação de segurança</html>')).toThrow();
  });
  it('Tesouro: só a data mais recente, fora de ordem, sem títulos que não estão à venda', () => {
    const r = treasuryReader();
    const [head, ...rows] = treasuryCsv().split('\n');
    [head, ...rows.reverse()].forEach((l) => r.line(l));
    const { referenceDate, bonds } = r.result();
    expect(referenceDate).toBe('2026-12-21');
    expect(bonds.map((b) => b.name).sort()).toEqual(['Tesouro IPCA+ 2035', 'Tesouro IPCA+ com Juros Semestrais 2060', 'Tesouro Prefixado 2029', 'Tesouro Prefixado com Juros Semestrais 2037', 'Tesouro Selic 2031']);
    expect(bonds.find((b) => b.name === 'Tesouro Prefixado 2029')!.rate).toBe(13.1);
  });
});

describe('ações', () => {
  it('fluxo de caixa descontado confere com a conta feita à mão', () => {
    // Distribui todo o lucro: g = 0 por 5 anos; depois cresce 5% (4% + 1%) reinvestindo 5/ke do lucro.
    const q = stock({ dy: 10 });
    const ke = 13 + 0.8 * 5;
    let v = 0;
    for (let t = 1; t <= 5; t++) v += 1 / (1 + ke / 100) ** t;
    v += (1.05 * (1 - 5 / ke)) / ((ke - 5) / 100) / (1 + ke / 100) ** 5;
    const iv = intrinsicValue(q, macro)!;
    expect(iv.growth).toBe(0);
    expect(iv.ke).toBeCloseTo(ke, 10);
    expect(iv.value).toBeCloseTo(v, 10);
  });
  it('não se aplica a empresa com prejuízo', () => expect(intrinsicValue(stock({ pl: -5 }), macro)).toBeNull());
  it('juro maior reduz o valor; dívida maior eleva o custo de capital', () => {
    expect(intrinsicValue(stock(), { ...macro, longNominalRate: 15 })!.value).toBeLessThan(intrinsicValue(stock(), macro)!.value);
    expect(costOfEquity(stock({ debtToEquity: 2 }), macro)).toBeGreaterThan(costOfEquity(stock(), macro));
    expect(costOfEquity(stock({ debtToEquity: -1 }), macro)).toBe(costOfEquity(stock(), macro));
  });
  it('regressão recupera uma reta exata', () => {
    const r = regression([1, 2, 5].map((x) => ({ x, y: 3 + 2 * x })));
    expect(r.a).toBeCloseTo(3);
    expect(r.b).toBeCloseTo(2);
  });
  it('ranking: filtros, uma linha por empresa, barata e boa acima de cara', () => {
    const r = rankStocks(parseStocks(stocksHtml()), macro);
    const ids = r.map((x) => x.id);
    expect(ids).toContain('BOAA3');
    for (const out of ['BOAA4', 'PREJ3', 'PARA3']) expect(ids).not.toContain(out);
    expect(ids.indexOf('BOAA3')).toBeLessThan(ids.indexOf('CARA3'));
    expect(r.every((x) => x.score >= 0 && x.score <= 100 && Number.isFinite(x.fairValue!))).toBe(true);
    expect(r.map((x) => x.score)).toEqual([...r.map((x) => x.score)].sort((a, b) => b - a));
    // Banco: sem EV/EBITDA nem ROIC, que a fonte não publica.
    expect(r.find((x) => x.id === 'BANC4')!.metrics.map((m) => m.label)).not.toContain('ROIC');
  });
  it('lucro fora do normal tem a nota de preço limitada e avisada', () => {
    const r = rankStocks([stock({ pl: 1.5 }), stock({ ticker: 'BBBB3' }), stock({ ticker: 'CCCC3', pl: 14 })], macro).find((x) => x.id === 'AAAA3')!;
    expect(r.parts[0].score).toBeLessThanOrEqual(40);
    expect(r.cautions.join()).toMatch(/fora do normal/);
    expect(rankStocks([stock({ pl: 3.8 }), stock({ ticker: 'BBBB3' })], macro).find((x) => x.id === 'AAAA3')!.cautions.join()).toMatch(/pico do ciclo/);
  });
});

describe('fundos imobiliários', () => {
  it('imóveis comparam com o juro real e papéis com o nominal', () => {
    const [t] = rankFiis([fii()], macro);
    expect(t.fairValue).toBeCloseTo(100, 10); // 9% = 7% real + 2% de prêmio
    const [papel] = rankFiis([fii({ segment: 'Títulos e Val. Mob.', properties: 0, capRate: 0, dy: 14.5, ffoYield: 14.5 })], macro);
    expect(papel.fairValue).toBeCloseTo(100, 10); // 14,5% = 13% + 1,5%
  });
  it('usa o que o fundo gerou quando distribuiu mais do que isso', () => {
    const [r] = rankFiis([fii({ dy: 12, ffoYield: 9 })], macro);
    expect(r.upside).toBeCloseTo(0, 10);
    expect(r.cautions.join()).toMatch(/Distribuiu mais/);
  });
  it('rendimento de armadilha não vai para o topo; vacância acima de 100% não quebra', () => {
    const r = rankFiis([fii(), fii({ ticker: 'ARMA11', dy: 27, ffoYield: 30, pvp: 0.14, vacancy: 100.03 })], macro);
    expect(r[0].id).toBe('AAAA11');
    expect(r[1].metrics.find((m) => m.label === 'Vacância')!.value).toBe('100,0%');
  });
});

describe('renda fixa', () => {
  it('imposto regressivo e retorno líquido', () => {
    expect([0.4, 0.9, 1.5, 3].map(incomeTaxRate)).toEqual([22.5, 20, 17.5, 15]);
    // 1 ano a 10,2% com custódia de 0,2% = 10% bruto, 17,5% de imposto = 8,25%.
    expect(netAnnualReturn(10.2, 1)).toBeCloseTo(8.25, 10);
  });
});

describe('busca completa', () => {
  it('monta as três listas com fonte e data', async () => {
    const s = await scan(fakeMarket(), NOW);
    expect(Object.keys(s.rankings).sort()).toEqual(['acoes', 'fiis', 'renda-fixa']);
    expect(s.macro).toEqual({ selic: 14, ipca12m: 4.4, expectedInflation: 4.1, inflationSource: 'focus', longNominalRate: 13.5, longRealRate: 7.2, longRateSource: 'tesouro' });
    expect(s.rankings['renda-fixa']!.referenceDate).toBe('2026-12-21');
    expect(s.warnings).toEqual([]);
    expect(JSON.stringify(s)).not.toMatch(/NaN|Infinity/);
  });
  it('fonte fora do ar vira aviso e lista ausente, sem número inventado', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = await scan(fakeMarket(['stocks', 'treasury']), NOW);
    expect(s.rankings.acoes).toBeUndefined();
    expect(s.rankings.fiis!.items.length).toBeGreaterThan(0);
    expect(s.macro.longRateSource).toBe('selic');
    expect(s.warnings).toHaveLength(3);
    await expect(scan(fakeMarket(['selic']), NOW)).rejects.toThrow(/Selic/);
  });
  it('no aparelho, a lista que falhou mantém a versão anterior e a data dela', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const old = await scan(fakeMarket(), new Date('2026-12-20T15:00:00Z'));
    const merged = mergeScan(old, await scan(fakeMarket(['stocks']), NOW));
    expect(merged.rankings.acoes!.fetchedAt).toBe('2026-12-20T15:00:00.000Z');
    expect(merged.rankings.fiis!.fetchedAt).toBe(NOW.toISOString());
  });
});
