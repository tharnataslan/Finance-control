/** Tipos da triagem de investimentos. Percentuais em pontos (12,5% = 12.5); preços em reais. */

export interface StockQuote {
  ticker: string;
  price: number;
  pl: number;
  pvp: number;
  dy: number;
  evEbit: number;
  evEbitda: number;
  ebitMargin: number;
  netMargin: number;
  roic: number;
  roe: number;
  /** Negócios por dia (média de 2 meses), em reais. */
  liquidity: number;
  equity: number;
  /** Dívida sobre patrimônio, em número de vezes (pode ser negativa quando a fonte informa dívida líquida). */
  debtToEquity: number;
  revenueGrowth5y: number;
}

export interface FiiQuote {
  ticker: string;
  segment: string;
  price: number;
  ffoYield: number;
  dy: number;
  pvp: number;
  marketValue: number;
  liquidity: number;
  properties: number;
  capRate: number;
  vacancy: number;
}

export type BondKind = 'selic' | 'prefixado' | 'ipca';

export interface BondQuote {
  name: string;
  kind: BondKind;
  coupons: boolean;
  /** AAAA-MM-DD */
  maturity: string;
  /** Taxa de compra ao ano: total no prefixado, acima do índice nos demais. */
  rate: number;
  unitPrice: number;
}

export interface Macro {
  selic: number;
  ipca12m: number;
  /** Inflação esperada para os próximos 12 meses (Focus); usa o IPCA passado se a pesquisa falhar. */
  expectedInflation: number;
  inflationSource: 'focus' | 'ipca12m';
  /** Juro nominal longo (Tesouro Prefixado); usa a Selic se o Tesouro falhar. */
  longNominalRate: number;
  /** Juro real longo (Tesouro IPCA+); estimado pela Selic descontada a inflação se o Tesouro falhar. */
  longRealRate: number;
  longRateSource: 'tesouro' | 'selic';
}

export type AssetClass = 'acoes' | 'fiis' | 'renda-fixa';

export interface Part {
  label: string;
  weight: number;
  /** 0 a 100. */
  score: number;
}

export interface Metric {
  label: string;
  value: string;
}

export interface Ranked {
  id: string;
  title: string;
  subtitle: string;
  score: number;
  parts: Part[];
  metrics: Metric[];
  reasons: string[];
  cautions: string[];
  price: number | null;
  /** Valor estimado pelo modelo (ações e FIIs). */
  fairValue: number | null;
  /** Diferença do valor estimado para o preço, em %. */
  upside: number | null;
}

export interface Ranking {
  /** Momento em que os dados foram buscados na fonte. */
  fetchedAt: string;
  source: string;
  /** Data de referência informada pela própria fonte, quando existe. */
  referenceDate: string | null;
  items: Ranked[];
  /** Quantos ativos a fonte trouxe e quantos passaram pelos filtros mínimos. */
  considered: number;
}

export interface InvestmentScan {
  version: 1;
  generatedAt: string;
  macro: Macro;
  rankings: Partial<Record<AssetClass, Ranking>>;
  warnings: string[];
}
