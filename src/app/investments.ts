/** Triagem de investimentos no aparelho: busca na função do servidor e guarda o último resultado para uso offline. */
import type { AssetClass, InvestmentScan, NewsBatch } from '../domain/valuation/types';
import { getMeta, openLocalDB, setMeta } from '../sync/localdb';

const KEY = 'investmentScan';

// O banco é aberto e fechado a cada uso para não bloquear a exclusão feita ao sair da conta.
export async function loadScan(userId: string): Promise<InvestmentScan | null> {
  const db = await openLocalDB(userId);
  try {
    const s = await getMeta<InvestmentScan>(db, KEY);
    return s?.version === 4 ? s : null;
  } finally {
    db.close();
  }
}

async function saveScan(userId: string, scan: InvestmentScan) {
  const db = await openLocalDB(userId);
  try {
    await setMeta(db, KEY, scan);
  } finally {
    db.close();
  }
}

/** Se uma fonte falhou agora, mantém a lista anterior dela (cada lista guarda a própria data). */
export function mergeScan(previous: InvestmentScan | null, next: InvestmentScan): InvestmentScan {
  const rankings = { ...next.rankings };
  for (const k of Object.keys(previous?.rankings ?? {}) as AssetClass[]) rankings[k] ??= previous!.rankings[k];
  return { ...next, rankings, ...(next.news ?? previous?.news ? { news: next.news ?? previous!.news } : {}) };
}

export async function refreshScan(userId: string, previous: InvestmentScan | null): Promise<InvestmentScan> {
  let res: Response;
  try {
    res = await fetch('/api/investimentos', { signal: AbortSignal.timeout(65_000) });
  } catch {
    throw new Error(navigator.onLine ? 'A busca demorou demais. Tente de novo.' : 'Sem internet. Mostrando a última atualização.');
  }
  const body = (await res.json().catch(() => null)) as (InvestmentScan & { error?: string }) | null;
  if (!res.ok || body?.version !== 4) throw new Error(body?.error ?? 'Não foi possível buscar os dados agora.');
  const merged = mergeScan(previous, body);
  await saveScan(userId, merged);
  return merged;
}

/** Notícias dos ativos pesquisados. Se a busca falha, a lista anterior continua, com a data dela. */
export async function refreshNews(userId: string, scan: InvestmentScan): Promise<InvestmentScan> {
  const assets = (['acoes', 'fiis'] as const).flatMap((k) => (scan.rankings[k]?.items ?? []).filter((r) => r.research).map((r) => `${r.id}:${r.research!.name.replace(/[|:]/g, ' ')}`)).slice(0, 26);
  if (!assets.length) return scan;
  const res = await fetch(`/api/noticias?ativos=${encodeURIComponent(assets.join('|'))}`, { signal: AbortSignal.timeout(62_000) });
  const body = (await res.json()) as NewsBatch;
  if (!res.ok || !body.items) throw new Error('Notícias indisponíveis');
  const next = { ...scan, news: { fetchedAt: body.fetchedAt, items: body.items } };
  await saveScan(userId, next);
  return next;
}
