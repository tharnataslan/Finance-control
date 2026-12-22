import { describe, expect, it } from 'vitest';
import { parseRate } from '../src/components/InvestmentTools';
import { blockers, pickHighlight } from '../src/domain/valuation/highlights';
import { compareOffer, offerTax, type Offer } from '../src/domain/valuation/offer';
import { bondForDeadline, financialPicture } from '../src/domain/valuation/personal';
import { rankBonds, rankFiis } from '../src/domain/valuation/rules';
import type { Macro, Ranked, Research } from '../src/domain/valuation/types';
import { newId } from '../src/domain/ids';
import { emptyState, ledger, tx, withInitial } from './factories';

const TODAY = '2026-12-22';
const macro: Macro = { selic: 13.75, ipca12m: 4.8, expectedInflation: 5.5, inflationSource: 'focus', longNominalRate: 14, longRealRate: 7.3, longRateSource: 'tesouro' };
const q = (kind: 'selic' | 'prefixado' | 'ipca', maturity: string, rate: number) => ({ name: `Tesouro ${kind} ${maturity.slice(0, 4)}`, kind, coupons: false, maturity, rate, unitPrice: 1000 });
const bonds = rankBonds([q('selic', '2031-03-01', 0.1), q('prefixado', '2029-01-01', 13.8), q('ipca', '2029-05-15', 7.8), q('ipca', '2035-05-15', 7.4)], macro, TODAY);
const offer = (o: Partial<Offer> = {}) => compareOffer({ product: 'cdb', kind: 'cdi', rate: 100, months: 24, amountCents: 0, ...o }, macro, bonds, TODAY);

describe('comparar CDB, LCI e LCA', () => {
  it('imposto: CDB pela tabela; LCI e LCA isentas até 31/12/2026 e 5% depois', () => {
    expect([0.4, 0.9, 1.5, 3].map((y) => offerTax('cdb', y, TODAY))).toEqual([22.5, 20, 17.5, 15]);
    expect(offerTax('lci', 1, '2026-12-31')).toBe(0);
    expect(offerTax('lca', 1, '2027-01-01')).toBe(5);
  });
  it('conta líquida do CDB confere à mão', () => {
    // 1 ano a 100% do CDI (13,65%), imposto de 17,5%: 13,65 × 0,825 = 11,26.
    expect(offer({ months: 12 }).net).toBeCloseTo(11.26, 2);
  });
  it('CDB de 100% do CDI não paga o risco; 115% paga; LCI de 95% ganha pelo imposto', () => {
    expect(offer().verdict).toBe('empate');
    expect(offer({ rate: 90 }).verdict).toBe('pior');
    expect(offer({ rate: 115 }).verdict).toBe('melhor');
    expect(offer({ product: 'lci', rate: 95 }).verdict).toBe('melhor');
  });
  it('a taxa mínima indicada é a que passa a valer a pena', () => {
    for (const kind of ['cdi', 'fixa', 'ipca'] as const) {
      const { minimum } = offer({ kind, rate: 1 });
      expect(offer({ kind, rate: minimum }).verdict).toBe('melhor');
      expect(offer({ kind, rate: minimum - 0.2 }).verdict).not.toBe('melhor');
    }
  });
  it('taxa fixa e IPCA+ usam o título do mesmo tipo só com prazo parecido', () => {
    expect(offer({ kind: 'fixa', rate: 14 }).rivals.map((r) => r.name)).toEqual(['Tesouro Selic', 'Tesouro prefixado 2029']);
    expect(offer({ kind: 'fixa', rate: 14, months: 6 }).rivals).toHaveLength(1);
    expect(offer({ kind: 'ipca', rate: 8 }).rivals.map((r) => r.name)).toContain('Tesouro ipca 2029');
  });
  it('avisa sobre limite do FGC, prazo mínimo e taxa alta demais', () => {
    expect(offer({ amountCents: 25_000_001 }).notes.join()).toMatch(/sem garantia/);
    expect(offer({ product: 'lca', months: 3 }).notes.join()).toMatch(/mínimo de 6 meses/);
    expect(offer({ product: 'lci', kind: 'ipca', months: 12 }).notes.join()).toMatch(/36 meses/);
    expect(offer({ rate: 140 }).notes.join()).toMatch(/mais risco/);
  });
  it('lê a taxa digitada e recusa o que não faz sentido', () => {
    expect([parseRate('110', 'cdi'), parseRate('13,5', 'fixa'), parseRate('7.25', 'ipca')]).toEqual([110, 13.5, 7.25]);
    for (const t of ['', 'abc', '0', '1,2,3', '-5']) expect(parseRate(t, 'cdi')).toBeNull();
    expect(parseRate('110', 'fixa')).toBeNull();
  });
});

describe('situação para investir', () => {
  const month = (m: string, income: number, expense: number) => [tx({ kind: 'income', amountCents: income, date: `${m}-05` }), tx({ amountCents: expense, date: `${m}-06` })];
  const base = (initial: number) => {
    const s = withInitial(emptyState(), initial);
    s.transactions.push(...month('2026-10', 500_000, 300_000), ...month('2026-11', 500_000, 400_000));
    return s;
  };
  const goal = (deadline: string | null) => ({ id: newId(), createdAt: '2026-01-01T00:00:00Z', name: 'Casa', targetCents: 1_000_000, savedCents: 200_000, deadline, monthlyCents: null, archived: false });

  it('média dos meses fechados, sem o mês atual', () => {
    const f = financialPicture(ledger(base(0)), bonds);
    expect(f).toMatchObject({ months: ['2026-11', '2026-10'], leftoverCents: 150_000, freeCents: 300_000, reserveTargetCents: 2_100_000, reserveGapCents: 1_800_000, step: 'reserva' });
  });
  it('conta futura reduz o que está livre; previsão negativa pede para organizar antes', () => {
    const s = base(0);
    s.transactions.push(tx({ amountCents: 250_000, date: '2027-01-10', status: 'pending' }));
    expect(financialPicture(ledger(s), bonds).freeCents).toBe(50_000);
    s.transactions.push(tx({ amountCents: 90_000, date: '2027-02-10', status: 'pending' }));
    expect(financialPicture(ledger(s), bonds)).toMatchObject({ freeCents: 0, step: 'sem-folga' });
  });
  it('valor já investido conta para a reserva', () => {
    const s = base(0);
    s.investments.push({ id: newId(), createdAt: '2026-01-01T00:00:00Z', type: 'valuation', amountCents: 1_900_000, date: '2026-12-01', affectsBalance: false, notes: '' });
    expect(financialPicture(ledger(s), bonds)).toMatchObject({ investedCents: 1_900_000, reserveGapCents: 0, step: 'livre' });
  });
  it('sem lançamentos não inventa número', () => {
    expect(financialPicture(ledger(emptyState()), bonds)).toMatchObject({ leftoverCents: null, reserveTargetCents: null, step: 'sem-dados', goals: [] });
  });
  it('só lê: o estado continua igual', () => {
    const s = base(0);
    s.goals.push(goal('2030-01-01'));
    const before = structuredClone(s);
    financialPicture(ledger(s), bonds);
    expect(s).toEqual(before);
  });
  it('meta curta pede Selic; meta longa, IPCA+ que vence antes da data', () => {
    expect(bondForDeadline(bonds, '2027-12-01', TODAY).bond!.id).toMatch(/^selic/);
    expect(bondForDeadline(bonds, '2030-01-01', TODAY).bond!.id).toBe('ipca-2029-05-15');
    expect(bondForDeadline([], '2030-01-01', TODAY).bond).toBeNull();
    const s = base(0);
    s.goals.push(goal('2030-01-01'), goal(null), { ...goal('2028-01-01'), archived: true });
    expect(financialPicture(ledger(s), bonds).goals).toMatchObject([{ name: 'Casa', remainingCents: 800_000 }]);
  });
});

describe('passar com folga', () => {
  const research = (o: Partial<Research> = {}): Research => ({ name: 'X', sector: '', outlook: 'estavel', adjustment: 0, facts: [], filings: [], ...o });
  const check = (ok: boolean, core = true) => ({ label: 'Aguenta um lucro menor', why: '', actual: 'valeria R$ 5,00', target: 'R$ 10,00 ou mais', ok, core });
  const item = (id: string, score: number, checks: Ranked['checks'], r = research()): Ranked => ({ id, title: id, subtitle: '', score, parts: [], metrics: [], checks, reasons: [], cautions: [], price: 10, fairValue: 12, upside: 20, research: r });

  it('quem passa em tudo vence quem tem nota maior e falha no essencial', () => {
    expect(pickHighlight([item('AAA3', 95, [check(false)]), item('BBB3', 70, [check(true), check(false, false)])])).toMatchObject({ id: 'BBB3', solid: true, missing: [] });
  });
  it('se ninguém passa, diz isso e mostra o que faltou', () => {
    const h = pickHighlight([item('AAA3', 95, [check(false)])])!;
    expect(h).toMatchObject({ id: 'AAA3', solid: false });
    expect(h.headline).toMatch(/não passou com folga/);
    expect(h.missing).toEqual(['Não cumpre “aguenta um lucro menor”: valeria R$ 5,00 (o ideal é R$ 10,00 ou mais).']);
  });
  it('sinal recente ruim e nota baixa também impedem', () => {
    const bad = research({ facts: [{ text: 'Lucro caiu.', tone: 'bad', source: 'CVM', date: TODAY, url: '' }] });
    expect(blockers(item('A', 90, [check(true)], bad))).toEqual(['Lucro caiu.']);
    expect(blockers(item('A', 50, [check(true)]))).toHaveLength(1);
  });
  it('fundo difícil de vender não passa com folga', () => {
    const [r] = rankFiis([{ ticker: 'AAAA11', segment: 'Logística', price: 100, ffoYield: 14, dy: 14, pvp: 0.8, marketValue: 2e9, liquidity: 8e5, properties: 20, capRate: 9, vacancy: 0 }], macro);
    expect(blockers(r)).toEqual([expect.stringMatching(/fácil de comprar e vender/)]);
  });
  it('fundo com poucos imóveis precisa valer a pena sem um deles', () => {
    const fii = (properties: number) => rankFiis([{ ticker: 'AAAA11', segment: 'Logística', price: 100, ffoYield: 11, dy: 11, pvp: 0.9, marketValue: 2e9, liquidity: 5e6, properties, capRate: 9, vacancy: 3 }], macro)[0].checks.find((c) => c.label === 'Aguenta perder renda')!.ok;
    expect([fii(20), fii(3)]).toEqual([true, false]);
  });
});
