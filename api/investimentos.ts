/**
 * GET /api/investimentos: busca os dados públicos e devolve o ranking pronto.
 * Não recebe nem devolve dado pessoal. O resultado vale 10 minutos para não sobrecarregar as fontes.
 */
import { scan } from '../server/market.js';
import type { InvestmentScan } from '../src/domain/valuation/types.js';

const TTL_MS = 10 * 60_000;
let last: { at: number; body: InvestmentScan } | null = null;
let running: Promise<InvestmentScan> | null = null;

const complete = (s: InvestmentScan) => Object.keys(s.rankings).length === 3;

export async function GET(): Promise<Response> {
  try {
    if (!last || Date.now() - last.at > TTL_MS) {
      running ??= scan().finally(() => { running = null; });
      const body = await running;
      last = complete(body) ? { at: Date.now(), body } : null;
      return reply(body);
    }
    return reply(last.body);
  } catch (e) {
    console.error('[investimentos]', e);
    return Response.json({ error: 'As fontes de dados não responderam. Tente de novo em alguns minutos.' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}

function reply(body: InvestmentScan) {
  const ttl = complete(body) ? TTL_MS / 1000 : 60;
  return Response.json(body, { headers: { 'Cache-Control': 'public, max-age=0, must-revalidate', 'CDN-Cache-Control': `max-age=${ttl}` } });
}
