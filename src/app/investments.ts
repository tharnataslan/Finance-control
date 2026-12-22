/** Triagem de investimentos no aparelho: busca na função do servidor e guarda o último resultado para uso offline. */
import type { AssetClass, InvestmentScan } from '../domain/valuation/types';
import { getMeta, openLocalDB, setMeta } from '../sync/localdb';

const KEY = 'investmentScan';

// O banco é aberto e fechado a cada uso para não bloquear a exclusão feita ao sair da conta.
export async function loadScan(userId: string): Promise<InvestmentScan | null> {
  const db = await openLocalDB(userId);
  try {
    const s = await getMeta<InvestmentScan>(db, KEY);
    return s?.version === 2 ? s : null;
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
  return { ...next, rankings };
}

export async function refreshScan(userId: string, previous: InvestmentScan | null): Promise<InvestmentScan> {
  let res: Response;
  try {
    res = await fetch('/api/investimentos', { signal: AbortSignal.timeout(65_000) });
  } catch {
    throw new Error(navigator.onLine ? 'A busca demorou demais. Tente de novo.' : 'Sem internet. Mostrando a última atualização.');
  }
  const body = (await res.json().catch(() => null)) as (InvestmentScan & { error?: string }) | null;
  if (!res.ok || body?.version !== 2) throw new Error(body?.error ?? 'Não foi possível buscar os dados agora.');
  const merged = mergeScan(previous, body);
  await saveScan(userId, merged);
  return merged;
}
