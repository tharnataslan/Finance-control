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
  /** Lucro normal ÷ lucro de 12 meses, pela margem média dos últimos anos (CVM). Abaixo de 1 = lucro acima do normal. */
  normalProfit?: number;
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
  /** Parte da carteira em imóveis, de 0 a 1, pelo informe mensal da CVM. */
  propertyShare?: number;
  /** Parte em cotas de outros FIIs. */
  fundShare?: number;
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

/** Um critério que um bom ativo deve cumprir e como este ativo se sai nele. */
export interface Check {
  label: string;
  /** Por que isso importa, em linguagem simples. */
  why: string;
  actual: string;
  target: string;
  ok: boolean;
  /** Essencial: sem ele o ativo não passa com folga. */
  core?: boolean;
}

export interface Fact {
  text: string;
  tone: 'good' | 'bad' | 'neutral';
  source: string;
  /** Data do dado, AAAA-MM-DD. */
  date: string;
  url: string;
}

export type Outlook = 'promissor' | 'estavel' | 'atencao';

/** Situação recente de um finalista: último balanço, preço em 12 meses e comunicados oficiais. */
export interface Research {
  name: string;
  sector: string;
  outlook: Outlook;
  /** Pontos somados à nota para escolher o destaque (negativo = piora recente). */
  adjustment: number;
  facts: Fact[];
  filings: Fact[];
}

export interface Highlight {
  id: string;
  /** Passou com folga em tudo que é essencial. Se não, é só o que chegou mais perto. */
  solid: boolean;
  /** O que faltou para passar com folga. */
  missing: string[];
  /** Frase curta com a conclusão. */
  headline: string;
  /** Principal ponto fraco, ou null. */
  risk: string | null;
  why: string[];
  /** Os outros finalistas e o motivo de terem ficado atrás, ou para que objetivo servem. */
  others: { id: string; title: string; text: string }[];
}

export interface Ranked {
  id: string;
  title: string;
  subtitle: string;
  score: number;
  parts: Part[];
  metrics: Metric[];
  checks: Check[];
  research?: Research;
  /** Falta um dado essencial: aparece na lista, mas não pode ser destaque. */
  unverified?: string;
  reasons: string[];
  cautions: string[];
  price: number | null;
  /** Valor estimado pelo modelo (ações e FIIs). */
  fairValue: number | null;
  /** Diferença do valor estimado para o preço, em %. */
  upside: number | null;
  /** Dados do título, na renda fixa. */
  bond?: Pick<BondQuote, 'kind' | 'rate' | 'maturity' | 'coupons'>;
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
  highlight: Highlight | null;
}

export interface NewsItem {
  title: string;
  url: string;
  /** Site que publicou. */
  source: string;
  /** Dia em que o índice encontrou a notícia, AAAA-MM-DD. */
  date: string;
  /** Tema de risco citado no título, ou null. */
  topic: string | null;
}

export interface NewsBatch {
  fetchedAt: string;
  items: Record<string, NewsItem[]>;
}

export interface InvestmentScan {
  version: 4;
  generatedAt: string;
  macro: Macro;
  rankings: Partial<Record<AssetClass, Ranking>>;
  warnings: string[];
  /** Buscadas depois do ranking. Ausente = a fonte de notícias não respondeu. */
  news?: NewsBatch;
}
