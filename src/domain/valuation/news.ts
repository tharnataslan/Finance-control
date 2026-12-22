/** Notícias dos finalistas: a que ativo cada título pertence e que tema de risco ele cita. Regras fixas, sem IA. */
import type { NewsItem } from './types.js';

export interface NewsAsset { id: string; name: string }
export interface Article { title: string; url: string; domain: string; date: string }

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "CURY S/A ON NM" vira "CURY"; "RIO BRAVO RENDA VAREJO FUNDO DE..." vira "RIO BRAVO RENDA VAREJO". */
export function brandName(name: string): string {
  return plain(name).toUpperCase()
    .replace(/\bFUNDO DE INVESTIMENTOS? IMOBILIARIOS?\b/g, ' ')
    .replace(/\b(DE )?(RESPONSABILIDADE|RESP\.?) LIMITADA\b/g, ' ')
    .replace(/\bS\/A\b\.?|\bS\.A\.?/g, ' ')
    .replace(/\b(ON|PN[A-D]?|UNT|N1|N2|NM|MA|PART|FII)\b/g, ' ')
    .replace(/[^A-Z0-9 &]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** A notícia é do ativo se o título traz o código ou o nome, com inicial maiúscula (Pine, não "pine"). */
export function mentions(title: string, asset: NewsAsset): boolean {
  const t = plain(title);
  if (new RegExp(`\\b${escape(asset.id)}\\b`, 'i').test(t)) return true;
  const brand = brandName(asset.name);
  if (brand.length < 3) return false;
  const found = new RegExp(`(?<![A-Za-z0-9])${escape(brand)}(?![A-Za-z0-9])`, 'i').exec(t);
  return !!found && /[A-Z]/.test(found[0][0]);
}

const TOPICS: [string, RegExp][] = [
  ['recuperação judicial ou falência', /recuperacao (extra)?judicial|falencia|insolvencia/],
  ['investigação ou fraude', /investiga|fraude|policia federal|operacao da pf|irregularidade|processo (administrativo )?da cvm|cvm (abre|apura|acusa)/],
  ['calote ou atraso', /calote|inadimplen|default|atras\w* (de |do |no |nos |o |os )?(pagamento|alugue)/],
  ['corte de dividendos', /(reducao|corte|suspensao) (d[eoa]s? )(\w+ )?(dividendo|provento|rendimento)|(cort|suspend|reduz|cancel|diminu)\w*( \w+){0,3} (dividendo|provento|rendimento)|(dividendo|provento|rendimento)s?( \w+){0,2} (menor|cai|caem|suspens|cortad|reduzid)/],
  ['resultado pior', /prejuizo|lucro( \w+){0,4} (cai|recua|encolhe|despenca|tomba)|(queda|recuo|tombo) (de \S+ )?(no|do|de) lucro/],
  ['recomendação ou preço-alvo cortado', /rebaix|(cort|reduz)\w* (o )?preco alvo/],
  ['mercado reagiu mal', /(maior queda|despenca|desaba|derrete|tomba)|\bcai\w* (forte|[1-9]\d)/],
  ['saída de inquilino', /(inquilin|locatari)\w*( \w+){0,4} (deix|sai|desocup|rescind|devolv)|rescisao|desocupacao|vacancia( \w+){0,2} (sobe|aumenta|cresce|dispara)/],
  ['troca no comando', /renuncia|(troca|saida) (de|do|da) (ceo|presidente|cfo|diretor)|(ceo|presidente|cfo)( \w+){0,3} (deixa|sai)/],
];

/** Tema de risco citado no título, ou null. É só um aviso para ler: não muda a nota. */
export function riskTopic(title: string): string | null {
  const t = plain(title).toLowerCase().replace(/[^a-z0-9%, ]/g, ' ').replace(/\s+/g, ' ');
  return TOPICS.find(([, re]) => re.test(t))?.[0] ?? null;
}

/** A busca mistura cotações, indicadores e textos em outras línguas. Só notícias em português interessam. */
export function isArticle(title: string, url: string): boolean {
  return !/\/(quotes?|equities|market-data|cotac(ao|oes)|cotahist|symbols?|stocks?\/[A-Z]{4}\d{1,2}|acoes\/[a-z]{4}\d{1,2}|fiis\/[a-z]{4}\d{1,2}|fundos-imobiliarios\/[a-z]{4}\d{1,2})(\/|$|\?)/i.test(url)
    && !/\b(the|stock|shares|board|annonce|annuncia|aktie|beschlossen|dividende|pagabile)\b/i.test(title)
    && !/share news today|stock (forecast|price)|cotacao (de )?hoje|^[^a-z]*cotacao\b|historico de cotacoes/i.test(plain(title));
}

export const NEWS_PER_ASSET = 5;

/** As notícias do ativo: as mais novas primeiro, sem títulos repetidos em sites diferentes. */
export function sortNews(articles: Article[], asset: NewsAsset): NewsItem[] {
  const seen = new Set<string>();
  const newest = (a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date);
  const own = [...articles].sort(newest).filter((a) => {
    const key = plain(a.title).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
    if (!mentions(a.title, asset) || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map((a) => ({ title: a.title, url: a.url, source: a.domain, date: a.date, topic: riskTopic(a.title) }));
  // Um alerta mais antigo não pode sumir atrás de notícias comuns mais novas.
  return [...own.filter((n) => n.topic), ...own.filter((n) => !n.topic)].slice(0, NEWS_PER_ASSET).sort(newest);
}
