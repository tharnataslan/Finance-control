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
