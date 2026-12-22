/**
 * Busca dos dados públicos de mercado (roda só no servidor, na Vercel).
 * Cada fonte falha sozinha: o que não veio fica de fora com aviso, nunca é preenchido com número inventado.
 */
import { parseFiis, parseStocks, treasuryReader } from '../src/domain/valuation/parse.js';
import { longRates, rankBonds, rankFiis, rankStocks } from '../src/domain/valuation/rules.js';
import { pickBond } from '../src/domain/valuation/highlights.js';
import { get, html, retry, type Fetch } from './http.js';
import { portfolios, statements, tickers } from './cvm.js';
import { research, type Official } from './research.js';
import type { BondQuote, InvestmentScan, Macro } from '../src/domain/valuation/types.js';

export const SOURCES = {
  stocks: 'https://www.fundamentus.com.br/resultado.php',
  fiis: 'https://www.fundamentus.com.br/fii_resultado.php',
  selic: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados/ultimos/1?formato=json',
  copom: 'https://www.bcb.gov.br/api/servico/sitebcb/historicotaxasjuros',
  ipca12m: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.13522/dados/ultimos/1?formato=json',
  focus: "https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/ExpectativasMercadoInflacao12Meses?$top=1&$filter=Indicador%20eq%20'IPCA'%20and%20Suavizada%20eq%20'S'%20and%20baseCalculo%20eq%200&$orderby=Data%20desc&$format=json&$select=Data,Mediana",
  treasury: 'https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3/resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/precotaxatesourodireto.csv',
};

async function bcbSeries(f: Fetch, url: string): Promise<number> {
  const rows = (await (await get(f, url, 12_000)).json()) as { valor?: string }[];
  const v = Number(rows?.[0]?.valor);
  if (!rows?.[0]?.valor || !Number.isFinite(v)) throw new Error('Banco Central respondeu sem valor');
  return v;
}

/** Reserva oficial da Selic: histórico das reuniões do Copom, da mais recente para a mais antiga. */
async function copomSelic(f: Fetch, today: string): Promise<number> {
  const body = (await (await get(f, SOURCES.copom, 12_000)).json()) as { conteudo?: unknown } | unknown[];
  const rows = (Array.isArray(body) ? body : body.conteudo) as { DataInicioVigencia?: string | null; MetaSelic?: number | null }[] | undefined;
  const valid = (Array.isArray(rows) ? rows : []).filter((r) => typeof r.MetaSelic === 'number' && r.DataInicioVigencia && r.DataInicioVigencia.slice(0, 10) <= today);
  const last = valid.sort((a, b) => b.DataInicioVigencia!.localeCompare(a.DataInicioVigencia!))[0];
  if (!last) throw new Error('Copom respondeu sem a Selic');
  return last.MetaSelic!;
}

async function focusInflation(f: Fetch): Promise<number> {
  const body = (await (await get(f, SOURCES.focus, 12_000)).json()) as { value?: { Mediana?: number }[] };
  const v = body.value?.[0]?.Mediana;
  if (typeof v !== 'number') throw new Error('Pesquisa Focus sem valor');
  return v;
}

async function treasury(f: Fetch): Promise<{ referenceDate: string; bonds: BondQuote[] }> {
  const res = await get(f, SOURCES.treasury, 40_000);
  if (!res.body) throw new Error('Tesouro respondeu vazio');
  const reader = treasuryReader();
  const decoder = new TextDecoder('latin1');
  let rest = '';
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
    rest = lines.pop()!;
    for (const l of lines) reader.line(l);
  }
  if (rest) reader.line(rest);
  return reader.result();
}

/** Poucas linhas válidas = página de bloqueio ou layout novo, não um mercado pequeno. */
function atLeast<T>(rows: T[], min: number): T[] {
  if (rows.length < min) throw new Error(`só ${rows.length} linhas legíveis`);
  return rows;
}

const reason = (r: PromiseRejectedResult) => (r.reason instanceof Error ? r.reason.message : String(r.reason));

/** Balanços e carteiras oficiais. Sem eles a triagem continua, com aviso e mais conservadora no destaque. */
async function officialData(f: Fetch, stocks: string[], fiis: string[], now: Date, warnings: string[]): Promise<Official> {
  const fail = (what: string) => (e: unknown) => {
    console.error(`[investimentos] CVM, ${what}:`, e instanceof Error ? e.message : e);
    warnings.push(`CVM sem resposta: ${what} fora da conta.`);
    return null;
  };
  const companies = async () => {
    const cnpj = await tickers(f, now);
    const byCnpj = await statements(f, new Set(stocks.map((t) => cnpj.get(t)).filter((c): c is string => !!c)), now).catch(fail('balanços das empresas'));
    return { cnpj, statements: byCnpj && new Map(stocks.flatMap((t) => { const s = byCnpj.get(cnpj.get(t) ?? ''); return s ? [[t, s] as const] : []; })) };
  };
  const [c, p] = await Promise.all([
    stocks.length ? companies().catch(fail('cadastro das empresas')) : null,
    fiis.length ? portfolios(f, fiis, now).catch(fail('carteira dos fundos')) : null,
  ]);
  return { cnpj: c?.cnpj ?? null, statements: c?.statements ?? null, portfolios: p };
}

export async function scan(f: Fetch = fetch, now = new Date()): Promise<InvestmentScan> {
  const [selic, ipca, focus, bonds, stocks, fiis] = await Promise.allSettled([
    retry(() => bcbSeries(f, SOURCES.selic).catch(() => copomSelic(f, now.toISOString().slice(0, 10)))),
    retry(() => bcbSeries(f, SOURCES.ipca12m)),
    retry(() => focusInflation(f)),
    treasury(f),
    html(f, SOURCES.stocks).then((t) => atLeast(parseStocks(t), 100)),
    html(f, SOURCES.fiis).then((t) => atLeast(parseFiis(t), 50)),
  ]);
  for (const [name, r] of Object.entries({ selic, ipca, focus, bonds, stocks, fiis })) if (r.status === 'rejected') console.error(`[investimentos] ${name}: ${reason(r)}`);

  // Sem Selic ou sem inflação não há referência para comparar nada.
  if (selic.status === 'rejected') throw new Error('O Banco Central não respondeu com a Selic.');
  if (focus.status === 'rejected' && ipca.status === 'rejected') throw new Error('O Banco Central não respondeu com a inflação.');

  const warnings: string[] = [];
  const today = now.toISOString().slice(0, 10);
  const generatedAt = now.toISOString();
  const expectedInflation = focus.status === 'fulfilled' ? focus.value : (ipca as PromiseFulfilledResult<number>).value;
  if (focus.status === 'rejected') warnings.push('Pesquisa Focus indisponível: usada a inflação dos últimos 12 meses.');
  const long = bonds.status === 'fulfilled' ? longRates(bonds.value.bonds, today) : null;
  if (!long) warnings.push('Juro longo do Tesouro indisponível: usada a Selic como referência.');

  const macro: Macro = {
    selic: selic.value,
    ipca12m: ipca.status === 'fulfilled' ? ipca.value : expectedInflation,
    expectedInflation,
    inflationSource: focus.status === 'fulfilled' ? 'focus' : 'ipca12m',
    longNominalRate: long?.nominal ?? selic.value,
    longRealRate: long?.real ?? ((1 + selic.value / 100) / (1 + expectedInflation / 100) - 1) * 100,
    longRateSource: long ? 'tesouro' : 'selic',
  };

  const result: InvestmentScan = { version: 4, generatedAt, macro, rankings: {}, warnings };
  const official = await officialData(f, stocks.status === 'fulfilled' ? stocks.value.map((q) => q.ticker) : [], fiis.status === 'fulfilled' ? fiis.value.map((q) => q.ticker) : [], now, warnings);
  const base = { fetchedAt: generatedAt, referenceDate: null, highlight: null };
  if (stocks.status === 'fulfilled') {
    const items = rankStocks(stocks.value.map((q) => ({ ...q, normalProfit: official.statements?.get(q.ticker)?.normalProfit })), macro);
    if (official.statements) for (const r of items) if (official.statements.get(r.id)?.normalProfit === undefined) r.unverified = 'Sem histórico de balanços na CVM para conferir se o lucro atual é normal.';
    result.rankings.acoes = { ...base, source: 'Fundamentus e CVM', items, considered: stocks.value.length };
  }
  else warnings.push('Ações: a fonte (Fundamentus) não respondeu.');
  if (fiis.status === 'fulfilled') {
    const items = rankFiis(fiis.value.map((q) => ({ ...q, propertyShare: official.portfolios?.get(q.ticker)?.propertyShare, fundShare: official.portfolios?.get(q.ticker)?.fundShare })), macro);
    if (official.portfolios) for (const r of items) if (!official.portfolios.has(r.id)) r.unverified = 'Carteira não encontrada nos dados da CVM para conferir.';
    result.rankings.fiis = { ...base, source: 'Fundamentus e CVM', items, considered: fiis.value.length };
  }
  else warnings.push('Fundos imobiliários: a fonte (Fundamentus) não respondeu.');
  if (bonds.status === 'fulfilled') {
    const items = rankBonds(bonds.value.bonds, macro, today);
    result.rankings['renda-fixa'] = { ...base, source: 'Tesouro Transparente', referenceDate: bonds.value.referenceDate, items, highlight: pickBond(items), considered: bonds.value.bonds.length };
  } else warnings.push('Renda fixa: o Tesouro não respondeu.');
  await research(f, result, official, now);
  return result;
}
