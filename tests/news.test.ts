import { afterEach, describe, expect, it, vi } from 'vitest';
import { news, newsUrl, readAssets } from '../server/news';
import { mergeScan } from '../src/app/investments';
import { brandName, mentions, riskTopic, sortNews, tidyTitle } from '../src/domain/valuation/news';
import type { InvestmentScan } from '../src/domain/valuation/types';

const CURY = { id: 'CURY3', name: 'CURY S/A ON NM' };
const PINE = { id: 'PINE4', name: 'Pine PN' };
const RBVA = { id: 'RBVA11', name: 'RIO BRAVO RENDA VAREJO FUNDO DE INVESTIMENTO IMOBILIÁRIO DE RESPONSABILIDADE LIMITADA' };
const art = (title: string, date = '20261220T101500Z', o = {}) => ({ title, url: `https://www.site.com.br/${encodeURIComponent(title)}`, domain: 'site.com.br', seendate: date, ...o });
const reply = (body: unknown) => (async () => (typeof body === 'string' ? new Response(body) : Response.json(body))) as unknown as typeof fetch;

afterEach(() => vi.restoreAllMocks());

describe('notícias dos finalistas', () => {
  it('nome da empresa sem os códigos de bolsa', () => {
    expect([CURY, PINE, RBVA, { name: 'VULCABRAS S/A. ON' }, { name: 'FUNDO DE INVESTIMENTO IMOBILIÁRIO GREEN TOWERS RESPONSABILIDADE LIMITADA' }].map((a) => brandName(a.name)))
      .toEqual(['CURY', 'PINE', 'RIO BRAVO RENDA VAREJO', 'VULCABRAS', 'GREEN TOWERS']);
  });
  it('só liga a notícia ao ativo quando o título traz o código ou o nome', () => {
    expect(mentions('Cury (CURY3) sobe 3%', CURY)).toBe(true);
    expect(mentions('Lucro da Cury cresce', CURY)).toBe(true);
    expect(mentions('Curyoso caso', CURY)).toBe(false);
    expect(mentions('Móveis de pine em alta', PINE)).toBe(false);
    expect(mentions('CURY33 dispara', CURY)).toBe(false);
  });
  it('sinaliza temas de risco e deixa o resto sem alerta', () => {
    const cases: [string, string | null][] = [
      ['Empresa entra com pedido de recuperação judicial', 'recuperação judicial ou falência'],
      ['CVM abre processo contra diretores', 'investigação ou fraude'],
      ['Fundo sofre calote de inquilino', 'calote ou atraso'],
      ['Petrobras corta dividendos', 'corte de dividendos'],
      ['Lucro líquido da Marcopolo cai 31%', 'resultado pior'],
      ['BTG rebaixa Vulcabras', 'recomendação ou nota rebaixada'],
      ['Inquilina deixa galpão do fundo', 'saída de inquilino'],
      ['Presidente da Petrobras deixa o cargo', 'troca no comando'],
      ['Cury paga dividendos e lucro sobe 23%', null],
      ['Petrobras anuncia dividendos maiores', null],
    ];
    for (const [t, topic] of cases) expect([t, riskTopic(t)]).toEqual([t, topic]);
  });
  it('arruma a pontuação separada do índice', () => expect(tidyTitle('Cury ( CURY3 ) sobe 3 , 5 % : veja')).toBe('Cury (CURY3) sobe 3,5%: veja'));
  it('mais novas primeiro, sem repetidas, no máximo 5', () => {
    const a = (title: string, date: string) => ({ title, date, url: `https://x/${date}`, domain: 'x' });
    const r = sortNews([a('Cury sobe', '2026-12-01'), a('Cury sobe!', '2026-12-02'), ...Array.from({ length: 6 }, (_, i) => a(`Cury notícia ${i}`, `2026-12-1${i}`))], [CURY, PINE]);
    expect(r.CURY3).toHaveLength(5);
    expect(r.CURY3[0].date).toBe('2026-12-15');
    expect(r.PINE4).toEqual([]);
  });
  it('recusa pedido fora do formato e monta uma só consulta', () => {
    expect(readAssets('CURY3:CURY S/A|RBVA11:RIO')).toEqual([{ id: 'CURY3', name: 'CURY S/A' }, { id: 'RBVA11', name: 'RIO' }]);
    for (const t of [null, '', 'x', 'CURY3) OR (a', Array(27).fill('CURY3:x').join('|')]) expect(readAssets(t)).toBeNull();
    expect(new URL(newsUrl([CURY, RBVA])).searchParams.get('query')).toBe('(CURY3 OR RBVA11) sourcelang:portuguese');
  });
  it('lê a resposta e descarta link que não é da web ou sem data', async () => {
    const r = await news(reply({ articles: [art('Cury ( CURY3 ) tem lucro'), art('Cury A', '20261221T000000Z', { url: 'javascript:alert(1)' }), art('Cury B', 'ontem')] }), [CURY], 0);
    expect(r.CURY3).toEqual([{ title: 'Cury (CURY3) tem lucro', url: expect.stringMatching(/^https:/), source: 'site.com.br', date: '2026-12-20', topic: null }]);
  });
  it('sem resultado devolve lista vazia; recusa em texto vira erro depois de tentar de novo', async () => {
    expect(await news(reply({}), [CURY], 0)).toEqual({ CURY3: [] });
    const f = vi.fn(reply('Please limit requests to one every 5 seconds.'));
    await expect(news(f, [CURY], 0)).rejects.toThrow(/GDELT recusou/);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('atualizar o ranking mantém as notícias anteriores até as novas chegarem', () => {
    const s = { version: 4, generatedAt: '', macro: {}, rankings: {}, warnings: [] } as unknown as InvestmentScan;
    const batch = { fetchedAt: 'a', items: {} };
    expect(mergeScan({ ...s, news: batch }, s).news).toBe(batch);
    expect('news' in mergeScan(null, s)).toBe(false);
  });
});
