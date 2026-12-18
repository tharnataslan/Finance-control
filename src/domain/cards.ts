/** Regras de cartão de crédito: em qual fatura cai uma compra e como dividir parcelas. */
import { addMonths, dateInMonth, monthOf, type ISODate, type MonthKey } from '../lib/dates';
import type { Card, Cents } from './types';

type CardDays = Pick<Card, 'closingDay' | 'dueDay'>;

/**
 * Mês da fatura (mês de VENCIMENTO) em que uma compra feita em `date` é cobrada.
 * - Compras feitas ANTES do dia de fechamento entram na fatura que fecha naquele mês.
 * - Compras feitas NO dia do fechamento ou depois entram na fatura seguinte.
 * - Se o vencimento é depois do fechamento no mês (ex.: fecha 3, vence 10), a fatura vence no
 *   mesmo mês do fechamento; caso contrário (ex.: fecha 25, vence 5), vence no mês seguinte.
 * Dias inexistentes (ex.: 31 em fevereiro) viram o último dia do mês.
 */
export function invoiceMonthFor(date: ISODate, card: CardDays): MonthKey {
  const m = monthOf(date);
  const day = Number(date.slice(8, 10));
  const closing = Number(dateInMonth(m, card.closingDay).slice(8, 10));
  const closingMonth = day < closing ? m : addMonths(m, 1);
  return dueSameMonth(card) ? closingMonth : addMonths(closingMonth, 1);
}

function dueSameMonth(card: CardDays) {
  return card.dueDay > card.closingDay;
}

export function invoiceClosingDate(invoiceMonth: MonthKey, card: CardDays): ISODate {
  const closingMonth = dueSameMonth(card) ? invoiceMonth : addMonths(invoiceMonth, -1);
  return dateInMonth(closingMonth, card.closingDay);
}

export function invoiceDueDate(invoiceMonth: MonthKey, card: CardDays): ISODate {
  return dateInMonth(invoiceMonth, card.dueDay);
}

/**
 * Divide o total em n parcelas inteiras em centavos. A soma é exatamente o total:
 * a diferença de arredondamento vai para a primeira parcela (ex.: 100,00 em 3x = 33,34 + 33,33 + 33,33).
 */
export function splitInstallments(total: Cents, n: number): Cents[] {
  if (!Number.isInteger(n) || n < 1) throw new Error('Quantidade de parcelas inválida');
  if (!Number.isSafeInteger(total)) throw new Error('Valor inválido');
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const base = Math.floor(abs / n);
  const rest = abs - base * n;
  return Array.from({ length: n }, (_, i) => sign * (base + (i === 0 ? rest : 0)));
}
