/** Leitura das páginas e arquivos públicos. Formato inesperado gera erro: nunca se adivinha um número. */
import type { BondKind, BondQuote, FiiQuote, StockQuote } from './types.js';

/** "1.234,56%" → 1234.56. Retorna null para vazio, traço ou texto. */
export function parseNumberBR(text: string): number | null {
  const s = text.replace(/[%\s]/g, '').replace(/\./g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

const ENTITIES: Record<string, string> = { amp: '&', nbsp: ' ', lt: '<', gt: '>', quot: '"' };
function cellText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&([a-z]+);/gi, (all, n) => ENTITIES[n.toLowerCase()] ?? all)
    .replace(/\s+/g, ' ')
    .trim();
}

export const headerKey = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

function parseTable(html: string): { headers: string[]; rows: string[][] } {
  const headers: string[] = [];
  const rows: string[][] = [];
  for (const [, tr] of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    if (!headers.length) {
      const th = [...tr.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => headerKey(cellText(m[1])));
      if (th.length) headers.push(...th);
      continue;
    }
    const td = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => cellText(m[1]));
    if (td.length) rows.push(td);
  }
  return { headers, rows };
}

export function columns<K extends string>(headers: string[], wanted: Record<K, string[]>): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const key of Object.keys(wanted) as K[]) {
    const i = headers.findIndex((h) => wanted[key].includes(h));
    if (i < 0) throw new Error(`A tabela da fonte mudou: coluna "${wanted[key][0]}" não encontrada.`);
    out[key] = i;
  }
  return out;
}

const TICKER = /^[A-Z][A-Z0-9]{3}\d{1,2}$/;

function readRows<K extends string>(html: string, wanted: Record<K, string[]>) {
  const { headers, rows } = parseTable(html);
  const col = columns(headers, wanted);
  return rows
    .filter((r) => TICKER.test(r[0] ?? ''))
    .map((r) => ({ ticker: r[0], text: (k: K) => r[col[k]] ?? '', num: (k: K) => parseNumberBR(r[col[k]] ?? '') }));
}

export function parseStocks(html: string): StockQuote[] {
  const rows = readRows(html, {
    price: ['cotacao'], pl: ['pl'], pvp: ['pvp'], dy: ['divyield', 'dividendyield'], evEbit: ['evebit'], evEbitda: ['evebitda'],
    ebitMargin: ['mrgebit'], netMargin: ['mrgliq'], roic: ['roic'], roe: ['roe'], liquidity: ['liq2meses'], equity: ['patrimliq'],
    debtToEquity: ['divliqpatrim', 'divbrutpatrim', 'divbrutapatrim'], revenueGrowth5y: ['crescrec5a'],
  });
  const out: StockQuote[] = [];
  for (const { ticker, num } of rows) {
    const q = {
      ticker, price: num('price'), pl: num('pl'), pvp: num('pvp'), dy: num('dy'), evEbit: num('evEbit'), evEbitda: num('evEbitda'),
      ebitMargin: num('ebitMargin'), netMargin: num('netMargin'), roic: num('roic'), roe: num('roe'), liquidity: num('liquidity'),
      equity: num('equity'), debtToEquity: num('debtToEquity'), revenueGrowth5y: num('revenueGrowth5y'),
    };
    if (Object.values(q).every((v) => v !== null)) out.push(q as StockQuote);
  }
  return out;
}

export function parseFiis(html: string): FiiQuote[] {
  const rows = readRows(html, {
    segment: ['segmento'], price: ['cotacao'], ffoYield: ['ffoyield'], dy: ['dividendyield', 'divyield'], pvp: ['pvp'],
    marketValue: ['valordemercado'], liquidity: ['liquidez'], properties: ['qtddeimoveis'], capRate: ['caprate'], vacancy: ['vacanciamedia'],
  });
  const out: FiiQuote[] = [];
  for (const { ticker, num, text } of rows) {
    const q = {
      ticker, price: num('price'), ffoYield: num('ffoYield'), dy: num('dy'), pvp: num('pvp'), marketValue: num('marketValue'),
      liquidity: num('liquidity'), properties: num('properties'), capRate: num('capRate'), vacancy: num('vacancy'),
    };
    if (Object.values(q).every((v) => v !== null)) out.push({ ...(q as Omit<FiiQuote, 'segment'>), segment: text('segment') || 'Não informado' });
  }
  return out;
}

export const isoFromBR = (s: string): string | null => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};

const BOND_KINDS: Record<string, { kind: BondKind; coupons: boolean }> = {
  'tesouro selic': { kind: 'selic', coupons: false },
  'tesouro prefixado': { kind: 'prefixado', coupons: false },
  'tesouro prefixado com juros semestrais': { kind: 'prefixado', coupons: true },
  'tesouro ipca+': { kind: 'ipca', coupons: false },
  'tesouro ipca+ com juros semestrais': { kind: 'ipca', coupons: true },
};

/**
 * Leitor do CSV histórico do Tesouro (todas as datas desde 2002, sem ordem garantida).
 * Recebe linha a linha e guarda só as da data mais recente, para não manter o arquivo na memória.
 */
export function treasuryReader() {
  let col: Record<'type' | 'maturity' | 'base' | 'rate' | 'price', number> | null = null;
  let latest = '';
  let bonds: BondQuote[] = [];
  return {
    line(raw: string) {
      const cells = raw.replace(/^\uFEFF/, '').trim().split(';');
      if (cells.length < 6) return;
      if (!col) {
        col = columns(cells.map(headerKey), {
          type: ['tipotitulo'], maturity: ['datavencimento'], base: ['database'], rate: ['taxacompramanha'], price: ['pucompramanha'],
        });
        return;
      }
      const base = isoFromBR(cells[col.base]);
      if (!base || base < latest) return;
      if (base > latest) {
        latest = base;
        bonds = [];
      }
      const type = BOND_KINDS[cells[col.type].trim().toLowerCase()];
      const maturity = isoFromBR(cells[col.maturity]);
      const rate = parseNumberBR(cells[col.rate]);
      const unitPrice = parseNumberBR(cells[col.price]);
      // Preço de compra zerado = título que não está à venda, só pode ser resgatado.
      if (!type || !maturity || rate === null || !unitPrice || unitPrice <= 0) return;
      bonds.push({ name: `${cells[col.type].trim()} ${maturity.slice(0, 4)}`, ...type, maturity, rate, unitPrice });
    },
    result() {
      if (!col || !latest) throw new Error('O arquivo do Tesouro veio vazio ou em outro formato.');
      return { referenceDate: latest, bonds };
    },
  };
}

/**
 * Página de detalhe de um papel: pares rótulo/valor. Um rótulo pode repetir (resultado de 12 meses e
 * depois de 3 meses), por isso cada um guarda a lista de valores na ordem da página.
 */
export function parseDetail(html: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let label = '';
  for (const [, attrs, body] of html.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)) {
    if (/class="[^"]*\blabel\b/i.test(attrs)) label = headerKey(cellText(body));
    else if (label && /class="[^"]*\bdata\b/i.test(attrs)) {
      out.set(label, [...(out.get(label) ?? []), cellText(body)]);
      label = '';
    }
  }
  if (!out.has('cotacao')) throw new Error('Página de detalhe em outro formato.');
  return out;
}

/** Linhas de um CSV da CVM (separado por ";") como objetos com as colunas pedidas. */
export function* cvmRows<K extends string>(csv: string, wanted: Record<K, string[]>): Generator<Record<K, string>> {
  let col: Record<K, number> | null = null;
  for (const raw of csv.split('\n')) {
    const cells = raw.replace(/\r$/, '').split(';');
    if (!col) {
      col = columns(cells.map(headerKey), wanted);
      continue;
    }
    const row = {} as Record<K, string>;
    for (const k of Object.keys(wanted) as K[]) row[k] = (cells[col[k]] ?? '').trim().replace(/^"|"$/g, '');
    yield row;
  }
}
