export type Fetch = typeof fetch;

export async function get(f: Fetch, url: string, timeoutMs: number): Promise<Response> {
  const res = await f(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; personal-finance-app)', 'Accept-Language': 'pt-BR,pt;q=0.9' },
  });
  if (!res.ok) throw new Error(`${new URL(url).hostname} respondeu ${res.status}`);
  return res;
}

/** As páginas do Fundamentus usam ISO-8859-1. */
export async function html(f: Fetch, url: string, timeoutMs = 20_000) {
  return new TextDecoder('latin1').decode(await (await get(f, url, timeoutMs)).arrayBuffer());
}

/** Tenta de novo em falha passageira. O Banco Central devolve 503 com frequência e volta em segundos. */
export async function retry<T>(task: () => Promise<T>, waits = [700, 2000]): Promise<T> {
  for (const ms of waits) {
    try {
      return await task();
    } catch {
      await new Promise((r) => setTimeout(r, ms));
    }
  }
  return task();
}

/** Roda no máximo `size` tarefas ao mesmo tempo, para não pesar no site da fonte. */
export async function pool<T>(items: T[], size: number, task: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) await task(next);
  }));
}
