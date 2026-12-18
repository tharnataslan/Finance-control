import { formatBRL, formatPercent } from '../lib/money';
import { formatDate, monthTitle, parseMonth, type ISODate, type MonthKey } from '../lib/dates';

export const brl = formatBRL;
export const pct = formatPercent;
export const dateBR = formatDate;
export const monthName = monthTitle;

const SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export function monthShortLabel(m: MonthKey, withYear = true) {
  const { year, month } = parseMonth(m);
  return withYear ? `${SHORT[month - 1]}/${String(year).slice(2)}` : SHORT[month - 1];
}

const WEEK = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
export function dayLabel(d: ISODate, today: ISODate) {
  if (d === today) return 'Hoje';
  const dt = new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  const t = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10)));
  const diff = Math.round((dt.getTime() - t.getTime()) / 86400000);
  if (diff === -1) return 'Ontem';
  if (diff === 1) return 'Amanhã';
  return `${WEEK[dt.getDay()]}, ${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

export function shortDate(d: ISODate) {
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
}
