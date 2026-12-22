/** Dados abertos da CVM: balanços das empresas e informes dos fundos imobiliários. */
import { cvmRows } from '../src/domain/valuation/parse.js';
import { summarize, type Period, type Portfolio, type Statements } from '../src/domain/valuation/statements.js';
import { get, type Fetch } from './http.js';
import { unzip } from './zip.js';

const BASE = 'https://dados.cvm.gov.br/dados';
const FII_FILES = { INF_MENSAL: 'inf_mensal_fii', INF_TRIMESTRAL: 'inf_trimestral_fii' };
type Doc = 'FCA' | 'IPE' | 'ITR' | 'DFP' | keyof typeof FII_FILES;
export const cvmUrl = (doc: Doc, year: number) =>
  doc in FII_FILES ? `${BASE}/FII/DOC/${doc}/DADOS/${FII_FILES[doc as keyof typeof FII_FILES]}_${year}.zip` : `${BASE}/CIA_ABERTA/DOC/${doc}/DADOS/${doc.toLowerCase()}_cia_aberta_${year}.zip`;

/** Baixa um ou mais anos e devolve, para cada um, um leitor dos arquivos de dentro. Ano que faltar é ignorado. */
export async function cvmYears(f: Fetch, doc: Doc, years: number[]): Promise<((part: string) => string)[]> {
  const all = await Promise.allSettled(years.map(async (year) => {
    const url = cvmUrl(doc, year);
    const zip = Buffer.from(await (await get(f, url, 30_000)).arrayBuffer());
    const stem = url.slice(url.lastIndexOf('/') + 1).replace(/_\d{4}\.zip$/, '');
    return (part: string) => unzip(zip, (n) => n.endsWith(`${stem}${part}_${year}.csv`)).toString('latin1');
  }));
  const ok = all.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (!ok.length) throw (all[0] as PromiseRejectedResult).reason;
  return ok;
}

const CNPJ = ['cnpjcompanhia', 'cnpjcia', 'cnpjfundoclasse', 'cnpjfundo'];
const number = (s: string) => (s === '' || !Number.isFinite(Number(s)) ? null : Number(s));

/** Código de negociação → CNPJ. */
export async function tickers(f: Fetch, now: Date): Promise<Map<string, string>> {
  const y = now.getUTCFullYear();
  const out = new Map<string, string>();
  // No começo do ano o arquivo novo ainda está quase vazio.
  for (const read of await cvmYears(f, 'FCA', now.getUTCMonth() < 5 ? [y - 1, y] : [y])) {
    for (const r of cvmRows(read('_valor_mobiliario'), { cnpj: CNPJ, ticker: ['codigonegociacao'] })) if (r.ticker) out.set(r.ticker, r.cnpj);
  }
  return out;
}

const PROFIT = /^atribu[ií]do a(os)? s[oó]cios da empresa controladora/i;

/** Balanços por CNPJ: resultado trimestral (ITR) e anual (DFP), consolidados. */
export async function statements(f: Fetch, wanted: Set<string>, now: Date): Promise<Map<string, Statements>> {
  const y = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const [itr, dfp] = await Promise.all([
    cvmYears(f, 'ITR', month <= 8 ? [y - 1, y] : [y]),
    // Cada DFP traz dois anos.
    cvmYears(f, 'DFP', month <= 4 ? [y - 4, y - 2, y - 1] : [y - 3, y - 1]),
  ]);
  const periods = new Map<string, Map<string, Period>>();
  const links = new Map<string, { date: string; url: string }>();
  for (const read of [...dfp, ...itr]) {
    for (const r of cvmRows(read(''), { cnpj: CNPJ, date: ['dtrefer'], url: ['linkdoc'] })) {
      if (wanted.has(r.cnpj) && r.date >= (links.get(r.cnpj)?.date ?? '')) links.set(r.cnpj, { date: r.date, url: r.url.replace(/^http:/i, 'https:') });
    }
    for (const r of cvmRows(read('_DRE_con'), { cnpj: CNPJ, scale: ['escalamoeda'], start: ['dtiniexerc'], end: ['dtfimexerc'], code: ['cdconta'], name: ['dsconta'], value: ['vlconta'] })) {
      const key = r.code === '3.01' ? 'revenue' : /^3\.\d\d\.01$/.test(r.code) && PROFIT.test(r.name) ? 'profit' : null;
      const value = number(r.value);
      if (!key || value === null || !wanted.has(r.cnpj)) continue;
      const mine = periods.get(r.cnpj) ?? new Map<string, Period>();
      periods.set(r.cnpj, mine);
      const id = `${r.start}|${r.end}`;
      const p = mine.get(id) ?? { start: r.start, end: r.end, revenue: null, profit: null };
      p[key] = value * (/^mil$/i.test(r.scale) ? 1000 : 1);
      mine.set(id, p);
    }
  }
  const out = new Map<string, Statements>();
  for (const [cnpj, map] of periods) {
    const url = links.get(cnpj)?.url;
    const s = url && /^https:\/\/[^/]*\.gov\.br\//i.test(url) ? summarize([...map.values()], url) : null;
    if (s) out.set(cnpj, s);
  }
  return out;
}

/** Fundos que trocaram de código e mantiveram o ISIN antigo. */
const OLD_LETTERS: Record<string, string> = { BBPO: 'TVRI' };

/** Carteira dos fundos por código de negociação. A ligação é pelo ISIN, que contém as quatro letras do código. */
export async function portfolios(f: Fetch, wanted: string[], now: Date): Promise<Map<string, Portfolio>> {
  const y = now.getUTCFullYear();
  const years = now.getUTCMonth() < 5 ? [y - 1, y] : [y];
  const [monthly, quarterly] = await Promise.all([cvmYears(f, 'INF_MENSAL', years), cvmYears(f, 'INF_TRIMESTRAL', years)]);

  const roots = new Map<string, Set<string>>();
  const letters = new Set(wanted.map((t) => t.slice(0, 4)));
  for (const read of monthly) {
    for (const r of cvmRows(read('_geral'), { cnpj: CNPJ, isin: ['codigoisin'], listed: ['mercadonegociacaobolsa'] })) {
      const root = OLD_LETTERS[r.isin.slice(2, 6)] ?? r.isin.slice(2, 6);
      if (r.listed === 'S' && letters.has(root)) roots.set(root, (roots.get(root) ?? new Set()).add(r.cnpj));
    }
  }
  // Mesmas letras em dois fundos listados: melhor ficar sem o dado do que usar o do fundo errado.
  const byCnpj = new Map<string, string>();
  for (const [root, set] of roots) if (set.size === 1) byCnpj.set([...set][0], root);

  const share = new Map<string, { date: string; value: number; funds: number }>();
  for (const read of monthly) {
    for (const r of cvmRows(read('_ativo_passivo'), {
      cnpj: CNPJ, date: ['datareferencia'], total: ['totalinvestido'], direct: ['direitosbensimoveis'], shares: ['acoessociedadesatividadesfii'], quotas: ['cotassociedadesatividadesfii'], funds: ['fii'],
    })) {
      const root = byCnpj.get(r.cnpj);
      const total = number(r.total);
      if (!root || !total || total <= 0 || r.date < (share.get(root)?.date ?? '')) continue;
      const property = (number(r.direct) ?? 0) + (number(r.shares) ?? 0) + (number(r.quotas) ?? 0);
      share.set(root, { date: r.date, value: Math.max(0, Math.min(1, property / total)), funds: Math.max(0, Math.min(1, (number(r.funds) ?? 0) / total)) });
    }
  }
  const areas = new Map<string, Map<string, { area: number; empty: number }>>();
  for (const read of quarterly) {
    for (const r of cvmRows(read('_imovel'), { cnpj: CNPJ, date: ['datareferencia'], type: ['classe'], area: ['area'], vacancy: ['percentualvacancia'] })) {
      const root = byCnpj.get(r.cnpj);
      const area = number(r.area);
      const vacancy = number(r.vacancy);
      if (!root || !area || vacancy === null || vacancy < 0 || vacancy > 1 || !/renda acabados/i.test(r.type)) continue;
      const mine = areas.get(root) ?? new Map<string, { area: number; empty: number }>();
      areas.set(root, mine);
      const sum = mine.get(r.date) ?? { area: 0, empty: 0 };
      mine.set(r.date, { area: sum.area + area, empty: sum.empty + area * vacancy });
    }
  }
  const out = new Map<string, Portfolio>();
  for (const [root, s] of share) {
    const vacancy = [...(areas.get(root) ?? [])].map(([date, a]) => ({ date, value: (a.empty / a.area) * 100 })).sort((a, b) => b.date.localeCompare(a.date));
    out.set(`${root}11`, { date: s.date, propertyShare: s.value, fundShare: s.funds, vacancy });
  }
  return out;
}
