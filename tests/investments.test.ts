import { afterEach, describe, expect, it, vi } from 'vitest';
import { scan } from '../server/market';
import { unzip } from '../server/zip';
import { retry } from '../server/http';
import { mergeScan } from '../src/app/investments';
import { finalScore, pace, pickHighlight, readResearch } from '../src/domain/valuation/highlights';
import { parseDetail, parseFiis, parseNumberBR, parseStocks, treasuryReader } from '../src/domain/valuation/parse';
import { costOfEquity, incomeTaxRate, intrinsicValue, netAnnualReturn, rankFiis, rankStocks, regression } from '../src/domain/valuation/rules';
import type { FiiQuote, Macro, StockQuote } from '../src/domain/valuation/types';
import { detailHtml, fakeMarket, fiisHtml, stocksHtml, treasuryCsv, zip } from './marketFixtures';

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

describe('pesquisa recente e destaques', () => {
  const page = (o: Partial<Record<'lucro' | 'ano' | 'balanco', string>> = {}) => parseDetail(detailHtml([
    ['Papel', 'AAAA3', 'Cotação', '10,00'], ['Empresa', 'AAAA ON NM', 'Data últ cot', '21/12/2026'], ['Setor', 'Bancos', 'Últ balanço processado', o.balanco ?? '30/09/2026'],
    ['12 meses', o.ano ?? '15,00%', 'P/L', '8'], ['Receita Líquida', '1.000.000.000', 'Receita Líquida', '260.000.000'], ['Lucro Líquido', '100.000.000', 'Lucro Líquido', o.lucro ?? '30.000.000'],
  ]));
  const read = (o = {}) => readResearch('acoes', 'AAAA3', page(o), 'https://x', '2026-12-22');

  it('ritmo do trimestre contra 12 meses; prejuízo no ano não gera percentual sem sentido', () => {
    expect(pace(100, 20)).toBeCloseTo(-20);
    expect(pace(-50, 20)).toBeNull();
    expect(pace(null, 20)).toBeNull();
  });
  it('melhora vira promissor; queda forte de lucro ou preço, ou balanço velho, vira atenção', () => {
    expect(read()).toMatchObject({ name: 'AAAA ON NM', sector: 'Bancos', outlook: 'promissor' });
    expect(read({ lucro: '10.000.000' }).outlook).toBe('atencao');
    expect(read({ ano: '-69,01%' }).outlook).toBe('atencao');
    expect(read({ balanco: '30/09/2025' }).outlook).toBe('atencao');
    for (const f of read().facts) expect(f).toMatchObject({ source: 'Fundamentus', date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) });
  });
  it('falha passageira da fonte é tentada de novo, até o limite', async () => {
    let calls = 0;
    expect(await retry(async () => { if (++calls < 3) throw new Error('503'); return 'ok'; }, [0, 0])).toBe('ok');
    await expect(retry(async () => { throw new Error('503'); }, [0, 0])).rejects.toThrow('503');
  });
  it('página em outro formato é recusada', () => expect(() => parseDetail('<html>bloqueado</html>')).toThrow());
  it('lê o ZIP da CVM e recusa arquivo inválido', () => {
    expect(unzip(zip('a.csv', 'ação;1'), (n) => n === 'a.csv').toString('latin1')).toBe('ação;1');
    expect(() => unzip(Buffer.from('<html>'), () => true)).toThrow(/ZIP/);
  });
  it('primeiro do ranking em queda perde o destaque, com a explicação', async () => {
    const s = await scan(fakeMarket(), NOW);
    const { items, highlight } = s.rankings.acoes!;
    expect(items[0].id).toBe('BOAA3');
    expect(items[0].research!.outlook).toBe('atencao');
    expect(highlight!.id).not.toBe('BOAA3');
    expect(highlight!.why[0]).toMatch(/BOAA3 tem nota maior.*caiu 69%/);
    expect(items[0].research!.filings).toEqual([{ text: 'Fato Relevante: Revisão das projeções', tone: 'neutral', source: 'CVM', date: '2026-12-01', url: 'https://www.rad.cvm.gov.br/ENET/x?1' }]);
    const finalists = items.filter((r) => r.research);
    expect(finalists).toHaveLength(10);
    const winner = items.find((r) => r.id === highlight!.id)!;
    expect(finalists.filter((r) => r.research!.outlook !== 'atencao').every((r) => finalScore(r) <= finalScore(winner))).toBe(true);
  });
  it('destaque mostra o próprio ponto fraco e explica quem tem nota maior', () => {
    const [a] = rankStocks([stock()], macro);
    const fail = { label: 'Dívida sob controle', why: '', actual: '3 vezes', target: 'até 1 vez', ok: false };
    const win = { ...a, id: 'WIN3', title: 'WIN3', score: 80, checks: [fail, ...a.checks.map((c) => ({ ...c, ok: true }))], research: read() };
    const rival = { ...a, id: 'RIV3', title: 'RIV3', score: 81, checks: win.checks, research: read({ lucro: '25.000.000' }) };
    const h = pickHighlight([rival, win])!;
    expect(h).toMatchObject({ id: 'WIN3', risk: 'não cumpre “dívida sob controle” (3 vezes).' });
    expect(h.others[0].text).toMatch(/situação recente melhorou menos/);
  });
  it('sem pesquisa não há destaque; sem CVM o destaque continua, com aviso', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const a = await scan(fakeMarket(['detail']), NOW);
    expect(a.rankings.acoes!.highlight).toBeNull();
    expect(a.warnings.join()).toMatch(/18 finalista/);
    const b = await scan(fakeMarket(['cvm']), NOW);
    expect(b.rankings.acoes!.highlight).not.toBeNull();
    expect(b.warnings.join()).toMatch(/CVM/);
  });
  it('se todos os finalistas estão mal, o destaque diz isso', () => {
    const items = rankStocks([stock(), stock({ ticker: 'BBBB3', pl: 12 })], macro).map((r) => ({ ...r, research: read({ ano: '-60,00%' }) }));
    expect(pickHighlight(items)!.headline).toMatch(/Vale esperar/);
  });
  it('renda fixa: destaque e opções por objetivo', async () => {
    const h = (await scan(fakeMarket(), NOW)).rankings['renda-fixa']!.highlight!;
    expect(h.id).toMatch(/^selic/);
    expect(h.others.map((o) => o.id.split('-')[0])).toEqual(['prefixado', 'ipca']);
  });
});
