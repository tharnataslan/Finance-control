/**
 * Busca dos dados públicos de mercado (roda só no servidor, na Vercel).
 * Cada fonte falha sozinha: o que não veio fica de fora com aviso, nunca é preenchido com número inventado.
 */
import { parseFiis, parseStocks, treasuryReader } from '../src/domain/valuation/parse.js';
import { longRates, rankBonds, rankFiis, rankStocks } from '../src/domain/valuation/rules.js';
import type { BondQuote, InvestmentScan, Macro } from '../src/domain/valuation/types.js';

export const SOURCES = {
  stocks: 'https://www.fundamentus.com.br/resultado.php',
  fiis: 'https://www.fundamentus.com.br/fii_resultado.php',
  selic: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados/ultimos/1?formato=json',
  ipca12m: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.13522/dados/ultimos/1?formato=json',
  focus: "https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/ExpectativasMercadoInflacao12Meses?$top=1&$filter=Indicador%20eq%20'IPCA'%20and%20Suavizada%20eq%20'S'%20and%20baseCalculo%20eq%200&$orderby=Data%20desc&$format=json&$select=Data,Mediana",
  treasury: 'https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3/resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/precotaxatesourodireto.csv',
};

type Fetch = typeof fetch;

async function get(f: Fetch, url: string, timeoutMs: number): Promise<Response> {
  const res = await f(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; personal-finance-app)', 'Accept-Language': 'pt-BR,pt;q=0.9' },
  });
  if (!res.ok) throw new Error(`${new URL(url).hostname} respondeu ${res.status}`);
  return res;
}

async function html(f: Fetch, url: string) {
  return new TextDecoder('latin1').decode(await (await get(f, url, 20_000)).arrayBuffer());
}

async function bcbSeries(f: Fetch, url: string): Promise<number> {
  const rows = (await (await get(f, url, 12_000)).json()) as { valor?: string }[];
  const v = Number(rows?.[0]?.valor);
  if (!rows?.[0]?.valor || !Number.isFinite(v)) throw new Error('Banco Central respondeu sem valor');
  return v;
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

export async function scan(f: Fetch = fetch, now = new Date()): Promise<InvestmentScan> {
  const [selic, ipca, focus, bonds, stocks, fiis] = await Promise.allSettled([
    bcbSeries(f, SOURCES.selic),
    bcbSeries(f, SOURCES.ipca12m),
    focusInflation(f),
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

  const result: InvestmentScan = { version: 1, generatedAt, macro, rankings: {}, warnings };
  const base = { fetchedAt: generatedAt, referenceDate: null };
  if (stocks.status === 'fulfilled') result.rankings.acoes = { ...base, source: 'Fundamentus', items: rankStocks(stocks.value, macro), considered: stocks.value.length };
  else warnings.push('Ações: a fonte (Fundamentus) não respondeu.');
  if (fiis.status === 'fulfilled') result.rankings.fiis = { ...base, source: 'Fundamentus', items: rankFiis(fiis.value, macro), considered: fiis.value.length };
  else warnings.push('Fundos imobiliários: a fonte (Fundamentus) não respondeu.');
  if (bonds.status === 'fulfilled') {
    result.rankings['renda-fixa'] = { ...base, source: 'Tesouro Transparente', referenceDate: bonds.value.referenceDate, items: rankBonds(bonds.value.bonds, macro, today), considered: bonds.value.bonds.length };
  } else warnings.push('Renda fixa: o Tesouro não respondeu.');
  return result;
}
