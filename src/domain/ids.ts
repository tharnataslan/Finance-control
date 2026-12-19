/** Identificadores. UUID v4 aleatório para registros novos; UUID determinístico para registros
 * que os dois celulares poderiam criar ao mesmo tempo (ocorrências de recorrência, pagamento
 * de uma fatura, categorias padrão). Assim os dois geram o MESMO id e não há duplicidade. */

export function newId(): string {
  const c = globalThis.crypto as Crypto;
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return toUuid(b);
}

function toUuid(b: Uint8Array): string {
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** Hash de 128 bits (cyrb128) — não criptográfico, apenas para ids estáveis. */
function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0, k; i < str.length; i++) {
    k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

export function stableId(key: string): string {
  const parts = cyrb128(key);
  const b = new Uint8Array(16);
  parts.forEach((p, i) => {
    b[i * 4] = p >>> 24;
    b[i * 4 + 1] = (p >>> 16) & 255;
    b[i * 4 + 2] = (p >>> 8) & 255;
    b[i * 4 + 3] = p & 255;
  });
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  return toUuid(b);
}

export const occurrenceId = (recurrenceId: string, month: string) => stableId(`occ:${recurrenceId}:${month}`);
/** Um pagamento de fatura por cartão + mês da fatura + data do pagamento (sem data: formato antigo, um por fatura). */
export const invoicePaymentId = (cardId: string, month: string, date?: string) =>
  stableId(date ? `inv:${cardId}:${month}:${date}` : `inv:${cardId}:${month}`);

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
