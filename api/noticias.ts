/**
 * GET /api/noticias?ativos=CURY3:CURY S/A ON NM|...: notícias recentes dos finalistas.
 * Separado do ranking para que uma fonte lenta não atrase nem derrube a triagem. Não recebe dado pessoal.
 */
import { news, readAssets } from '../server/news.js';

export async function GET(req: Request): Promise<Response> {
  const assets = readAssets(new URL(req.url).searchParams.get('ativos'));
  if (!assets) return Response.json({ error: 'Lista de ativos inválida.' }, { status: 400 });
  try {
    const items = await news(fetch, assets);
    return Response.json({ fetchedAt: new Date().toISOString(), items }, { headers: { 'Cache-Control': 'public, max-age=0, must-revalidate', 'CDN-Cache-Control': 'max-age=3600' } });
  } catch (e) {
    console.error('[noticias]', e instanceof Error ? e.message : e);
    return Response.json({ error: 'A busca de notícias não respondeu.' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
