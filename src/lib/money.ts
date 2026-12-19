/**
 * Valores monetários são sempre inteiros em centavos (R$ 12,34 = 1234).
 * Nunca usamos ponto flutuante para somar ou subtrair dinheiro.
 */

export type Cents = number;

/** Limite de segurança: R$ 999.999.999,99 (bem abaixo de Number.MAX_SAFE_INTEGER). */
export const MAX_CENTS = 99_999_999_999;

const formatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Formata centavos como "R$ 1.234,56". */
export function formatBRL(cents: Cents): string {
  assertSafe(cents);
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const reais = Math.trunc(abs / 100);
  const cent = abs % 100;
  // Monta a partir de inteiros: o Intl só formata reais inteiros + centavos já exatos.
  const intPart = formatter.format(reais).replace(/,00$/, '');
  return `${negative ? '-' : ''}${intPart},${String(cent).padStart(2, '0')}`;
}

/** Formata de forma compacta para eixos de gráficos (1,2 mil). */
export function formatCompactBRL(cents: Cents): string {
  const reais = cents / 100;
  const abs = Math.abs(reais);
  if (abs >= 1_000_000) return `${(reais / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (abs >= 1_000) return `${(reais / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return Math.round(reais).toLocaleString('pt-BR');
}

/** Centavos para string editável "1234,56" (sem símbolo nem milhar). */
export function centsToInput(cents: Cents): string {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  return `${negative ? '-' : ''}${Math.trunc(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

export type ParseResult = { ok: true; cents: Cents } | { ok: false; error: string };

/**
 * Converte texto digitado em centavos, sem ponto flutuante.
 * Aceita "1234", "1234,5", "1.234,56", "1234.56", "R$ 1.234,56".
 */
export function parseBRL(input: string): ParseResult {
  let s = input.trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
  if (!s) return { ok: false, error: 'Informe um valor.' };
  let negative = false;
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1);
  }
  let intPart: string;
  let fracPart = '';
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  const thousands = /^\d{1,3}(\.\d{3})+$/; // "1.234" ou "1.234.567"
  if (lastComma >= 0) {
    // Vírgula é o separador decimal; pontos são milhar (em grupos de 3 dígitos).
    intPart = s.slice(0, lastComma);
    if (intPart.includes('.')) {
      if (!thousands.test(intPart)) return { ok: false, error: 'Valor inválido. Use o formato 1.234,56.' };
      intPart = intPart.replace(/\./g, '');
    }
    fracPart = s.slice(lastComma + 1);
  } else if (lastDot >= 0) {
    const after = s.slice(lastDot + 1);
    const dots = (s.match(/\./g) ?? []).length;
    if (dots === 1 && after.length <= 2) {
      intPart = s.slice(0, lastDot);
      fracPart = after;
    } else {
      // "1.234" ou "1.234.567": pontos de milhar.
      if (!thousands.test(s)) return { ok: false, error: 'Valor inválido. Use o formato 1.234,56.' };
      intPart = s.replace(/\./g, '');
    }
  } else {
    intPart = s;
  }
  if (intPart === '') intPart = '0';
  if (!/^\d+$/.test(intPart) || !/^\d*$/.test(fracPart)) {
    return { ok: false, error: 'Valor inválido. Use o formato 1.234,56.' };
  }
  if (fracPart.length > 2) return { ok: false, error: 'Use no máximo 2 casas decimais.' };
  if (intPart.length > 12) return { ok: false, error: 'Valor muito alto.' };
  const cents = Number(intPart) * 100 + Number(fracPart.padEnd(2, '0') || '0');
  if (cents > MAX_CENTS) return { ok: false, error: 'Valor muito alto.' };
  return { ok: true, cents: negative ? -cents : cents };
}

/** Soma inteira segura. */
export function sum(values: Iterable<Cents>): Cents {
  let total = 0;
  for (const v of values) total += v;
  assertSafe(total);
  return total;
}

/**
 * Percentual (a / b × 100) com 1 casa, calculado a partir de inteiros.
 * Retorna null quando b é zero (evita divisão por zero).
 */
export function percent(a: Cents, b: Cents): number | null {
  if (b === 0) return null;
  // Arredonda para 1 casa decimal usando aritmética inteira.
  return Math.round((a * 1000) / b) / 10;
}

export function formatPercent(p: number | null): string {
  if (p === null) return '—';
  return `${p.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

function assertSafe(n: number) {
  if (!Number.isSafeInteger(n)) throw new Error(`Valor monetário inválido: ${n}`);
}
