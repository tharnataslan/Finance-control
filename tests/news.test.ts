import { afterEach, describe, expect, it, vi } from 'vitest';
import { news, newsUrl, readAssets, readFeed } from '../server/news';
import { mergeScan } from '../src/app/investments';
import { brandName, isArticle, mentions, riskTopic, sortNews } from '../src/domain/valuation/news';
import type { InvestmentScan } from '../src/domain/valuation/types';

const CURY = { id: 'CURY3', name: 'CURY S/A ON NM' };
const PINE = { id: 'PINE4', name: 'Pine PN' };
const RBVA = { id: 'RBVA11', name: 'RIO BRAVO RENDA VAREJO FUNDO DE INVESTIMENTO IMOBILIÁRIO DE RESPONSABILIDADE LIMITADA' };
const NOW = new Date('2026-12-22T15:00:00Z');
const item = (title: string, date = 'Sun, 20 Dec 2026 10:15:00 GMT', link = 'http://www.bing.com/news/apiclick.aspx?ref=x&amp;url=https%3a%2f%2fwww.site.com.br%2fnoticia') => `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate><News:Source>Site</News:Source></item>`;
const feed = (...items: string[]) => `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items.join('')}</channel></rss>`;
const reply = (body: string) => (async () => new Response(body)) as unknown as typeof fetch;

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
      ['BTG rebaixa Vulcabras', 'recomendação ou preço-alvo cortado'],
      ['Petrobras: BBA corta preço-alvo, mas mantém compra', 'recomendação ou preço-alvo cortado'],
      ['RZTR11 alerta para possível redução dos dividendos', 'corte de dividendos'],
      ['Marcopolo (POMO4) tem maior queda após balanço', 'mercado reagiu mal'],
      ['RBVA11 aluga imóvel em Recife e reduz vacância', null],
      ['Dólar cai a R$ 5,65 e Petrobras sobe', null],
      ['Inquilina deixa galpão do fundo', 'saída de inquilino'],
      ['Presidente da Petrobras deixa o cargo', 'troca no comando'],
      ['Cury paga dividendos e lucro sobe 23%', null],
      ['Petrobras anuncia dividendos maiores', null],
    ];
    for (const [t, topic] of cases) expect([t, riskTopic(t)]).toEqual([t, topic]);
  });
  it('páginas de cotação não são notícia', () => {
    expect(isArticle('Cury (CURY3)', 'https://finance.yahoo.com/quote/CURY3.SA/')).toBe(false);
    expect(isArticle('Cury (CURY3)', 'https://br.advfn.com/bolsa-de-valores/bovespa/x-CURY3/cotacao')).toBe(false);
    expect(isArticle('CURY3 Share News Today', 'https://x.com/a')).toBe(false);
    expect(isArticle('Banco Pine stock: Board authorizes buyback', 'https://x.com/a')).toBe(false);
    expect(isArticle('Cury (CURY3) lucra mais', 'https://www.site.com.br/mercados/cury-lucra-mais/')).toBe(true);
  });
  it('mais novas primeiro, sem repetidas, no máximo 5', () => {
    const a = (title: string, date: string) => ({ title, date, url: `https://x/${date}`, domain: 'x' });
    const r = sortNews([a('Cury sobe', '2026-12-01'), a('Cury sobe!', '2026-12-02'), ...Array.from({ length: 6 }, (_, i) => a(`Cury notícia ${i}`, `2026-12-1${i}`))], CURY);
    expect(r).toHaveLength(5);
    expect(r[0].date).toBe('2026-12-15');
    const old = sortNews([a('Cury sofre calote', '2026-11-25'), ...Array.from({ length: 6 }, (_, i) => a(`Cury notícia ${i}`, `2026-12-1${i}`))], CURY);
    expect(old).toHaveLength(5);
    expect(old[4].topic).toBe('calote ou atraso');
  });
  it('recusa pedido fora do formato', () => {
    expect(readAssets('CURY3:CURY S/A|RBVA11:RIO')).toEqual([{ id: 'CURY3', name: 'CURY S/A' }, { id: 'RBVA11', name: 'RIO' }]);
    for (const t of [null, '', 'x', 'CURY3) OR (a', Array(27).fill('CURY3:x').join('|')]) expect(readAssets(t)).toBeNull();
    expect(new URL(newsUrl('CURY3')).searchParams.get('q')).toBe('CURY3');
  });
  it('lê o RSS e descarta notícia antiga, sem data ou com link inseguro', async () => {
    const xml = feed(item('Cury (CURY3) &amp; Plano t&#234;m lucro'), item('Cury A', 'Thu, 10 Aug 2023 01:07:00 GMT'), item('Cury B', 'ontem'), item('Cury C', undefined, 'javascript:alert(1)'));
    expect(await news(reply(xml), [CURY], NOW)).toEqual({ CURY3: [{ title: 'Cury (CURY3) & Plano têm lucro', url: expect.stringMatching(/^https:\/\/www\.bing\.com\//), source: 'Site', date: '2026-12-20', topic: null }] });
  });
  it('sem resultado é lista vazia; ativo sem resposta fica fora; tudo fora do ar é erro', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await news(reply(feed()), [CURY], NOW)).toEqual({ CURY3: [] });
    const half = (async (u: string) => (u.includes('PINE4') ? new Response('', { status: 503 }) : new Response(feed()))) as unknown as typeof fetch;
    expect(await news(half, [CURY, PINE], NOW)).toEqual({ CURY3: [] });
    expect(() => readFeed('<html>bloqueado</html>')).toThrow(/RSS/);
    await expect(news(reply('<html>'), [CURY], NOW)).rejects.toThrow(/nenhum ativo/);
  });
  it('atualizar o ranking mantém as notícias anteriores até as novas chegarem', () => {
    const s = { version: 4, generatedAt: '', macro: {}, rankings: {}, warnings: [] } as unknown as InvestmentScan;
    const batch = { fetchedAt: 'a', items: {} };
    expect(mergeScan({ ...s, news: batch }, s).news).toBe(batch);
    expect('news' in mergeScan(null, s)).toBe(false);
  });
});
