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

const headerKey = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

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

function columns<K extends string>(headers: string[], wanted: Record<K, string[]>): Record<K, number> {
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

const isoFromBR = (s: string): string | null => {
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
