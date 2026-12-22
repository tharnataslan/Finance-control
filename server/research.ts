/** Pesquisa atual dos finalistas: página de detalhe de cada papel e comunicados oficiais na CVM. */
import { FINALISTS, pickHighlight, readResearch } from '../src/domain/valuation/highlights.js';
import { cvmRows, parseDetail } from '../src/domain/valuation/parse.js';
import type { Fact, InvestmentScan, Ranked } from '../src/domain/valuation/types.js';
import { get, html, type Fetch } from './http.js';
import { unzip } from './zip.js';

const CVM = 'https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC';
export const detailUrl = (ticker: string) => `https://www.fundamentus.com.br/detalhes.php?papel=${ticker}`;
export const cvmUrl = (doc: 'FCA' | 'IPE', year: number) => `${CVM}/${doc}/DADOS/${doc.toLowerCase()}_cia_aberta_${year}.zip`;

async function cvmCsv(f: Fetch, doc: 'FCA' | 'IPE', year: number): Promise<string> {
  const zip = Buffer.from(await (await get(f, cvmUrl(doc, year), 25_000)).arrayBuffer());
  const file = doc === 'FCA' ? `fca_cia_aberta_valor_mobiliario_${year}.csv` : `ipe_cia_aberta_${year}.csv`;
  return unzip(zip, (n) => n.endsWith(file)).toString('latin1');
}

const FILING_TYPES = /^(fato relevante|comunicado ao mercado)/i;
const FILING_DAYS = 90;

/** Fatos relevantes e comunicados dos últimos 90 dias, por código de negociação. */
export async function filings(f: Fetch, tickers: string[], now: Date): Promise<Map<string, Fact[]>> {
  const year = now.getUTCFullYear();
  const since = new Date(now.getTime() - FILING_DAYS * 86_400_000).toISOString().slice(0, 10);
  // No começo do ano os arquivos novos ainda estão quase vazios: usa também os do ano anterior.
  const years = [...new Set([Number(since.slice(0, 4)), year])];
  const load = async (doc: 'FCA' | 'IPE', ys: number[]) => {
    const all = await Promise.allSettled(ys.map((y) => cvmCsv(f, doc, y)));
    const ok = all.filter((r) => r.status === 'fulfilled').map((r) => r.value);
    if (!ok.length) throw (all[0] as PromiseRejectedResult).reason;
    return ok;
  };
  const [fca, ipe] = await Promise.all([load('FCA', years), load('IPE', years)]);

  const byCnpj = new Map<string, string>();
  for (const csv of fca) for (const r of cvmRows(csv, { cnpj: ['cnpjcompanhia'], ticker: ['codigonegociacao'] })) if (tickers.includes(r.ticker)) byCnpj.set(r.cnpj, r.ticker);

  const out = new Map<string, Fact[]>();
  for (const csv of ipe) {
    for (const r of cvmRows(csv, { cnpj: ['cnpjcompanhia'], category: ['categoria'], subject: ['assunto'], date: ['dataentrega'], url: ['linkdownload'] })) {
      const ticker = byCnpj.get(r.cnpj);
      const date = r.date.slice(0, 10);
      if (!ticker || date < since || !FILING_TYPES.test(r.category) || !/^https?:\/\/[^/]*\.gov\.br\//i.test(r.url)) continue;
      const list = out.get(ticker) ?? [];
      list.push({ text: `${r.category}: ${r.subject || 'sem assunto informado'}`, tone: 'neutral', source: 'CVM', date, url: r.url.replace(/^http:/i, 'https:') });
      out.set(ticker, list);
    }
  }
  for (const [k, v] of out) out.set(k, v.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5));
  return out;
}

/** Roda no máximo `size` tarefas ao mesmo tempo, para não pesar no site da fonte. */
async function pool<T>(items: T[], size: number, task: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) await task(next);
  }));
}

/** Pesquisa os finalistas e define os destaques de ações e FIIs. Falhas viram aviso, nunca palpite. */
export async function research(f: Fetch, scan: InvestmentScan, now: Date): Promise<void> {
  const today = now.toISOString().slice(0, 10);
  const jobs = (['acoes', 'fiis'] as const).flatMap((kind) => (scan.rankings[kind]?.items ?? []).slice(0, FINALISTS[kind]).map((item) => ({ kind, item })));
  const stocks = jobs.filter((j) => j.kind === 'acoes').map((j) => j.item.id);
  const official = stocks.length ? filings(f, stocks, now).catch((e: unknown) => {
    console.error('[investimentos] CVM:', e instanceof Error ? e.message : e);
    return null;
  }) : null;

  let failed = 0;
  await pool(jobs, 4, async ({ kind, item }: { kind: 'acoes' | 'fiis'; item: Ranked }) => {
    try {
      const url = detailUrl(item.id);
      item.research = readResearch(kind, item.id, parseDetail(await html(f, url, 12_000)), url, today);
    } catch (e) {
      failed++;
      console.error(`[investimentos] detalhe ${item.id}:`, e instanceof Error ? e.message : e);
    }
  });
  const found = await official;
  if (found) for (const { item } of jobs) if (item.research) item.research.filings = found.get(item.id) ?? [];
  if (official && !found) scan.warnings.push('Comunicados das empresas: a CVM não respondeu.');
  if (failed) scan.warnings.push(`Pesquisa recente indisponível para ${failed} finalista(s), que ficaram fora da disputa pelo destaque.`);
  for (const kind of ['acoes', 'fiis'] as const) {
    const r = scan.rankings[kind];
    if (r) r.highlight = pickHighlight(r.items);
  }
}
