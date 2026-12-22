/**
 * Notícias pelo RSS de busca do Bing, que a Microsoft libera para leitor pessoal e não comercial.
 * Só título, site, data e link, como vêm no feed.
 */
import { isArticle, sortNews, type Article, type NewsAsset } from '../src/domain/valuation/news.js';
import type { NewsItem } from '../src/domain/valuation/types.js';
import { get, pool, type Fetch } from './http.js';

export const MAX_ASSETS = 26;
const DAYS = 30;
const TICKER = /^[A-Z]{4}\d{1,2}$/;

/** Lê "CURY3:CURY S/A ON NM|RBVA11:RIO BRAVO". Null se vier algo fora do formato. */
export function readAssets(text: string | null): NewsAsset[] | null {
  const list = (text ?? '').split('|').map((s) => {
    const i = s.indexOf(':');
    return { id: i < 0 ? s : s.slice(0, i), name: i < 0 ? '' : s.slice(i + 1).slice(0, 120) };
  });
  return list.length <= MAX_ASSETS && list.every((a) => TICKER.test(a.id)) ? list : null;
}

export const newsUrl = (ticker: string) => `https://www.bing.com/news/search?${new URLSearchParams({ q: ticker, format: 'rss', mkt: 'pt-BR', setlang: 'pt-BR', cc: 'br', qft: 'sortbydate="1"' })}`;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1')
  .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => (dec || hex ? String.fromCodePoint(Math.min(0x10ffff, dec ? Number(dec) : parseInt(hex, 16))) : ENTITIES[name] ?? all)).trim();

/** Itens do RSS com data e link seguros. Página que não é RSS é erro, não "sem notícias". */
export function readFeed(xml: string): (Article & { target: string })[] {
  if (!/<rss[\s>]/i.test(xml)) throw new Error('resposta não é RSS');
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].flatMap(([, item]) => {
    const tag = (name: string) => decode(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(item)?.[1] ?? '');
    const url = tag('link').replace(/^http:/i, 'https:');
    const at = Date.parse(tag('pubDate'));
    if (!tag('title') || !/^https:\/\//i.test(url) || !URL.canParse(url) || Number.isNaN(at)) return [];
    const link = new URL(url);
    // O link passa pelo Bing; o endereço final vem no parâmetro "url".
    const target = link.searchParams.get('url') ?? url;
    const host = (URL.canParse(target) ? new URL(target) : link).hostname.replace(/^www\./, '');
    return [{ title: tag('title'), url, target, domain: tag('News:Source') || host, date: new Date(at).toISOString().slice(0, 10) }];
  });
}

/** Ativo sem resposta fica fora do resultado. Se nenhum responder, é erro. */
export async function news(f: Fetch, assets: NewsAsset[], now = new Date()): Promise<Record<string, NewsItem[]>> {
  const since = new Date(now.getTime() - DAYS * 86_400_000).toISOString().slice(0, 10);
  const out: Record<string, NewsItem[]> = {};
  let reason = '';
  await pool(assets, 4, async (asset) => {
    try {
      const items = readFeed(await (await get(f, newsUrl(asset.id), 10_000)).text());
      out[asset.id] = sortNews(items.filter((a) => a.date >= since && isArticle(a.title, a.target)), asset);
    } catch (e) {
      reason = e instanceof Error ? e.message : String(e);
      console.error(`[noticias] ${asset.id}: ${reason}`);
    }
  });
  if (!Object.keys(out).length) throw new Error(`nenhum ativo respondeu: ${reason}`);
  return out;
}
