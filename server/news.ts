/** Notícias pelo índice aberto do GDELT, que permite qualquer uso com citação e link. Só título, site, data e link. */
import { sortNews, tidyTitle, type Article, type NewsAsset } from '../src/domain/valuation/news.js';
import type { NewsItem } from '../src/domain/valuation/types.js';
import { get, type Fetch } from './http.js';

export const MAX_ASSETS = 26;
const TICKER = /^[A-Z]{4}\d{1,2}$/;

/** Lê "CURY3:CURY S/A ON NM|RBVA11:RIO BRAVO". Null se vier algo fora do formato. */
export function readAssets(text: string | null): NewsAsset[] | null {
  const list = (text ?? '').split('|').map((s) => {
    const i = s.indexOf(':');
    return { id: i < 0 ? s : s.slice(0, i), name: i < 0 ? '' : s.slice(i + 1).slice(0, 120) };
  });
  return list.length <= MAX_ASSETS && list.every((a) => TICKER.test(a.id)) ? list : null;
}

/** Uma consulta para todos: o GDELT pede no máximo uma a cada 5 segundos. */
export function newsUrl(assets: NewsAsset[]): string {
  const terms = assets.map((a) => a.id);
  const q = new URLSearchParams({
    query: `${terms.length > 1 ? `(${terms.join(' OR ')})` : terms[0]} sourcelang:portuguese`,
    mode: 'artlist', format: 'json', maxrecords: '250', timespan: '1month', sort: 'datedesc',
  });
  return `https://api.gdeltproject.org/api/v2/doc/doc?${q}`;
}

export async function news(f: Fetch, assets: NewsAsset[], wait = 6000): Promise<Record<string, NewsItem[]>> {
  const read = async () => {
    const text = await (await get(f, newsUrl(assets), 25_000)).text();
    // Consulta recusada volta como texto comum, com status 200.
    if (!text.trimStart().startsWith('{')) throw new Error(`GDELT recusou: ${text.trim().slice(0, 120)}`);
    return JSON.parse(text) as { articles?: { url?: unknown; title?: unknown; domain?: unknown; seendate?: unknown }[] };
  };
  const body = await read().catch(async () => {
    await new Promise((r) => setTimeout(r, wait));
    return read();
  });
  const articles = (body.articles ?? []).flatMap((a): Article[] => {
    const date = /^(\d{4})(\d\d)(\d\d)/.exec(String(a.seendate ?? ''));
    if (typeof a.title !== 'string' || typeof a.url !== 'string' || !/^https?:\/\//i.test(a.url) || !date) return [];
    return [{ title: tidyTitle(a.title), url: a.url, domain: String(a.domain ?? new URL(a.url).hostname).replace(/^www\./, ''), date: `${date[1]}-${date[2]}-${date[3]}` }];
  });
  return sortNews(articles, assets);
}
