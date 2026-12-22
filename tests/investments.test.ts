import { afterEach, describe, expect, it, vi } from 'vitest';
import { scan } from '../server/market';
import { unzip } from '../server/zip';
import { retry } from '../server/http';
import { mergeScan } from '../src/app/investments';
import { finalScore, pace, pickHighlight, readResearch } from '../src/domain/valuation/highlights';
import { parseDetail, parseFiis, parseNumberBR, parseStocks, treasuryReader } from '../src/domain/valuation/parse';
import { costOfEquity, incomeTaxRate, intrinsicValue, netAnnualReturn, rankFiis, rankStocks, regression } from '../src/domain/valuation/rules';
import type { FiiQuote, Macro, StockQuote } from '../src/domain/valuation/types';
import { monthsBefore, quarter, summarize, type Period } from '../src/domain/valuation/statements';
import { portfolios } from '../server/cvm';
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
  it('pagar um pouco mais do que gera já reprova o critério', () => {
    const ok = (dy: number) => rankFiis([fii({ dy, ffoYield: 10 })], macro)[0].checks.find((c) => c.label === 'Distribui só o que gera')!.ok;
    expect([ok(10.4), ok(11)]).toEqual([true, false]);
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
  });
  it('sem Selic nenhuma não há conta', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(scan(fakeMarket(['selic', 'copom']), NOW)).rejects.toThrow(/Selic/);
  });
  it('Selic: o histórico do Copom cobre a queda da série', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // A série cai com frequência: o histórico do Copom, também do Banco Central, cobre a falta.
    expect((await scan(fakeMarket(['selic', 'ipca12m']), NOW)).macro.selic).toBe(14);
  });
  it('no aparelho, a lista que falhou mantém a versão anterior e a data dela', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const old = await scan(fakeMarket(), new Date('2026-12-20T15:00:00Z'));
    const merged = mergeScan(old, await scan(fakeMarket(['stocks']), NOW));
    expect(merged.rankings.acoes!.fetchedAt).toBe('2026-12-20T15:00:00.000Z');
    expect(merged.rankings.fiis!.fetchedAt).toBe(NOW.toISOString());
  });
});

describe('balanços e carteiras da CVM', () => {
  const per = (start: string, end: string, revenue: number, profit: number): Period => ({ start, end, revenue, profit });
  // Formato real: ITR traz o trimestre e o acumulado; o 4º trimestre só existe como ano menos nove meses.
  const base = [
    per('2026-07-01', '2026-09-30', 100, 20), per('2026-04-01', '2026-06-30', 100, 30), per('2026-01-01', '2026-03-31', 100, 25),
    per('2025-07-01', '2025-09-30', 80, 16), per('2025-01-01', '2025-09-30', 240, 48), per('2025-01-01', '2025-12-31', 340, 73),
    per('2024-01-01', '2024-12-31', 300, 30), per('2023-01-01', '2023-12-31', 300, 30), per('2022-01-01', '2022-12-31', 300, 30),
  ];
  it('trimestre isolado, 4º trimestre por diferença e fim de mês', () => {
    expect(monthsBefore('2026-05-31', 3)).toBe('2026-02-28');
    expect(quarter(base, '2025-12-31', 'profit')).toBe(25);
    expect(quarter(base, '2024-12-31', 'profit')).toBeNull();
  });
  it('compara com o trimestre anterior e com o ano passado, e mede o lucro normal pela margem', () => {
    const s = summarize(base, 'https://x')!;
    expect(s.profit).toEqual({ now: 20, previous: 30, yearAgo: 16 });
    // 12 meses: lucro 100 sobre receita 400 = 25%. Anos: 21,47%, 10%, 10%, 10%.
    expect(s.normalProfit).toBeCloseTo((0.25 + 73 / 340 + 0.3) / 5 / 0.25, 10);
    // Um trimestre com a venda de um ativo não vira lucro permanente: valem os outros três.
    const sale = base.map((x) => (x.end === '2025-12-31' ? { ...x, profit: 248 } : x));
    expect(summarize(sale, 'https://x')!.normalProfit).toBeCloseTo(Math.min((275 / 400 + 248 / 340 + 0.3) / 5 / (275 / 400), 100 / 275), 10);
    expect(summarize(base.slice(0, 7), 'https://x')!.normalProfit).toBeUndefined();
  });
  it('lucro de pico derruba o valor estimado; lucro abaixo do normal não o aumenta', () => {
    const value = (normalProfit?: number) => rankStocks([stock({ normalProfit }), stock({ ticker: 'BBBB3', pl: 12 })], macro).find((r) => r.id === 'AAAA3')!;
    expect(value(0.5).fairValue!).toBeLessThan(value(1).fairValue! * 0.6);
    expect(value(3).fairValue).toBe(value(1).fairValue);
    expect(value(0.5).checks.find((c) => c.label === 'Lucro dentro do normal')).toMatchObject({ ok: false, actual: '100% acima do normal' });
  });
  it('lucro não cresce no modelo mais do que a receita cresceu', () => {
    expect(intrinsicValue(stock({ revenueGrowth5y: 3 }), macro)!.growth).toBe(3);
    expect(intrinsicValue(stock({ revenueGrowth5y: -2 }), macro)!.growth).toBe(0);
  });
  it('fundo com imóvel informado, mas cheio de CRI, é avaliado como papel; misto fica no meio', () => {
    const required = (o: Partial<FiiQuote>) => { const [r] = rankFiis([fii(o)], macro); return (100 * 9) / r.fairValue!; };
    expect(required({ segment: 'Multicategoria', properties: 1, propertyShare: 0.02, fundShare: 0.2 })).toBeCloseTo(14.5);
    expect(required({ segment: 'Multicategoria', propertyShare: 0.6, fundShare: 0 })).toBeCloseTo(0.6 * 9 + 0.4 * 14.5);
    expect(required({ segment: 'Logística', propertyShare: 0.2, fundShare: 0.75 })).toBeCloseTo(9);
    expect(rankFiis([fii({ segment: 'Multicategoria' })], macro)[0].unverified).toBeTruthy();
  });
  it('lê carteira e vacância ponderada pela área', async () => {
    const m = await portfolios(fakeMarket(), ['TIJO11', 'PAPE11', 'NADA11'], NOW);
    expect(m.get('TIJO11')).toEqual({ date: '2026-11-01', propertyShare: 0.95, fundShare: 0.05, vacancy: [{ date: '2026-09-30', value: 2 }, { date: '2026-06-30', value: 40 }] });
    expect(m.get('PAPE11')!.propertyShare).toBeCloseTo(0.07);
    expect(m.has('NADA11')).toBe(false);
  });
  it('queda contra o trimestre anterior impede "promissor", mesmo acima do ano passado', () => {
    const detail = parseDetail(detailHtml([['Cotação', '10,00', 'Data últ cot', '21/12/2026'], ['Últ balanço processado', '30/09/2026', '12 meses', '50,00%']]));
    const trio = (now: number, previous: number, yearAgo: number) => ({ end: '2026-09-30', url: 'https://x', revenue: null, profit: { now, previous, yearAgo } });
    const r = readResearch('acoes', 'PETR4', detail, 'https://x', '2026-12-22', { statements: trio(39.75e9, 52.445e9, 32.705e9) });
    expect(r.facts[0]).toMatchObject({ tone: 'bad', source: 'CVM', text: 'Lucro de R$ 39,8 bi no trimestre: caiu 24% contra o trimestre anterior e subiu 22% contra o mesmo trimestre do ano passado.' });
    expect(r.outlook).toBe('estavel');
    expect(readResearch('acoes', 'PETR4', detail, 'https://x', '2026-12-22', { statements: trio(40e9, 38e9, 32e9) }).outlook).toBe('promissor');
  });
  it('mudança brusca de vacância aparece como ponto fraco do fundo', async () => {
    const s = await scan(fakeMarket(), NOW);
    const t = s.rankings.fiis!.items.find((r) => r.id === 'TIJO11')!;
    expect(t.research!.facts.map((f) => f.text).join()).toMatch(/2,0% da área em 30\/09\/2026, contra 40,0% em 30\/06\/2026/);
    for (const k of ['acoes', 'fiis'] as const) expect(s.rankings[k]!.highlight!.risk).toBeTruthy();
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
    expect(unzip(zip({ 'outro.csv': 'x', 'a.csv': 'ação;1' }), (n) => n === 'a.csv').toString('latin1')).toBe('ação;1');
    expect(() => unzip(Buffer.from('<html>'), () => true)).toThrow(/ZIP/);
  });
  it('primeiro do ranking em queda perde o destaque, com a explicação', async () => {
    const s = await scan(fakeMarket(), NOW);
    const { items, highlight } = s.rankings.acoes!;
    expect(items[0].id).toBe('BOAA3');
    expect(items[0].research!.outlook).toBe('atencao');
    expect(highlight!.id).not.toBe('BOAA3');
    expect(highlight!.why[0]).toMatch(/BOAA3 tem nota maior.*caiu 55% contra o trimestre anterior.*caiu 69%/);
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
