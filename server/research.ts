/** Pesquisa atual dos finalistas: página de detalhe de cada papel e comunicados oficiais na CVM. */
import { FINALISTS, passesEssentials, pickHighlight, readResearch } from '../src/domain/valuation/highlights.js';
import { cvmRows, parseDetail } from '../src/domain/valuation/parse.js';
import type { Fact, InvestmentScan, Ranked } from '../src/domain/valuation/types.js';
import { html, type Fetch } from './http.js';
import type { Portfolio, Statements } from '../src/domain/valuation/statements.js';
import { cvmYears } from './cvm.js';

export const detailUrl = (ticker: string) => `https://www.fundamentus.com.br/detalhes.php?papel=${ticker}`;

/** O que a CVM informou, por código de negociação. Null = a CVM não respondeu. */
export interface Official {
  cnpj: Map<string, string> | null;
  statements: Map<string, Statements> | null;
  portfolios: Map<string, Portfolio> | null;
}

const FILING_TYPES = /^(fato relevante|comunicado ao mercado)/i;
const FILING_DAYS = 90;

/** Fatos relevantes e comunicados dos últimos 90 dias, por código de negociação. */
export async function filings(f: Fetch, tickers: string[], cnpj: Map<string, string>, now: Date): Promise<Map<string, Fact[]>> {
  const year = now.getUTCFullYear();
  const since = new Date(now.getTime() - FILING_DAYS * 86_400_000).toISOString().slice(0, 10);
  const byCnpj = new Map(tickers.filter((t) => cnpj.has(t)).map((t) => [cnpj.get(t)!, t]));
  const out = new Map<string, Fact[]>();
  // No começo do ano o arquivo novo ainda está quase vazio: usa também o anterior.
  for (const read of await cvmYears(f, 'IPE', [...new Set([Number(since.slice(0, 4)), year])])) {
    for (const r of cvmRows(read(''), { cnpj: ['cnpjcompanhia'], category: ['categoria'], subject: ['assunto'], date: ['dataentrega'], url: ['linkdownload'] })) {
      const ticker = byCnpj.get(r.cnpj);
      const date = r.date.slice(0, 10);
      if (!ticker || date < since || !FILING_TYPES.test(r.category) || !/^https?:\/\/[^/]*\.gov\.br\//i.test(r.url)) continue;
      const list = out.get(ticker) ?? [];
      list.push({ text: r.subject ? `${r.category}: ${r.subject}` : r.category, tone: 'neutral', source: 'CVM', date, url: r.url.replace(/^http:/i, 'https:') });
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

/** Os de maior nota e até 4 que cumprem todos os critérios essenciais fora do topo. */
const finalist = (top: number) => {
  let extra = 4;
  return (r: Ranked, i: number) => i < top || (passesEssentials(r) && extra-- > 0);
};

/** Pesquisa os finalistas e define os destaques de ações e FIIs. Falhas viram aviso, nunca palpite. */
export async function research(f: Fetch, scan: InvestmentScan, official: Official, now: Date): Promise<void> {
  const today = now.toISOString().slice(0, 10);
  const jobs = (['acoes', 'fiis'] as const).flatMap((kind) => (scan.rankings[kind]?.items ?? []).filter(finalist(FINALISTS[kind])).map((item) => ({ kind, item })));
  const stocks = jobs.filter((j) => j.kind === 'acoes').map((j) => j.item.id);
  const letters = stocks.length && official.cnpj ? filings(f, stocks, official.cnpj, now).catch((e: unknown) => {
    console.error('[investimentos] CVM:', e instanceof Error ? e.message : e);
    return null;
  }) : null;

  let failed = 0;
  await pool(jobs, 4, async ({ kind, item }: { kind: 'acoes' | 'fiis'; item: Ranked }) => {
    try {
      const url = detailUrl(item.id);
      item.research = readResearch(kind, item.id, parseDetail(await html(f, url, 12_000)), url, today, { statements: official.statements?.get(item.id), portfolio: official.portfolios?.get(item.id) });
    } catch (e) {
      failed++;
      console.error(`[investimentos] detalhe ${item.id}:`, e instanceof Error ? e.message : e);
    }
  });
  const found = await letters;
  if (found) for (const { item } of jobs) if (item.research) item.research.filings = found.get(item.id) ?? [];
  if (letters && !found) scan.warnings.push('Comunicados das empresas: a CVM não respondeu.');
  if (failed) scan.warnings.push(`Pesquisa recente indisponível para ${failed} finalista(s), que ficaram fora da disputa pelo destaque.`);
  for (const kind of ['acoes', 'fiis'] as const) {
    const r = scan.rankings[kind];
    if (r) r.highlight = pickHighlight(r.items);
  }
}
