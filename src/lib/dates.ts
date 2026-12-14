/**
 * Datas são strings locais "AAAA-MM-DD" e meses "AAAA-MM".
 * Evitamos objetos Date com fuso horário para não errar viradas de dia/mês/ano.
 */

export type ISODate = string; // AAAA-MM-DD
export type MonthKey = string; // AAAA-MM

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

export function pad(n: number, size = 2) {
  return String(n).padStart(size, '0');
}

export function todayISO(now = new Date()): ISODate {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function currentMonth(now = new Date()): MonthKey {
  return todayISO(now).slice(0, 7);
}

export function monthOf(date: ISODate): MonthKey {
  return date.slice(0, 7);
}

export function yearOf(date: ISODate | MonthKey): number {
  return Number(date.slice(0, 4));
}

export function makeMonth(year: number, month1to12: number): MonthKey {
  return `${pad(year, 4)}-${pad(month1to12)}`;
}

export function parseMonth(m: MonthKey): { year: number; month: number } {
  return { year: Number(m.slice(0, 4)), month: Number(m.slice(5, 7)) };
}

/** Soma (ou subtrai) meses, tratando virada de ano. */
export function addMonths(m: MonthKey, delta: number): MonthKey {
  const { year, month } = parseMonth(m);
  const idx = year * 12 + (month - 1) + delta;
  return makeMonth(Math.floor(idx / 12), (idx % 12) + 1);
}

export function daysInMonth(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

export function monthStart(m: MonthKey): ISODate {
  return `${m}-01`;
}

export function monthEnd(m: MonthKey): ISODate {
  const { year, month } = parseMonth(m);
  return `${m}-${pad(daysInMonth(year, month))}`;
}

export function monthsOfYear(year: number): MonthKey[] {
  return Array.from({ length: 12 }, (_, i) => makeMonth(year, i + 1));
}

/** Últimos n meses terminando em `end` (inclusive), em ordem cronológica. */
export function lastMonths(end: MonthKey, n: number): MonthKey[] {
  return Array.from({ length: n }, (_, i) => addMonths(end, i - (n - 1)));
}

export function monthLabel(m: MonthKey): string {
  const { year, month } = parseMonth(m);
  return `${MONTHS[month - 1]} de ${year}`;
}

/** "Dezembro de 2026" (só a primeira letra maiúscula). */
export function monthTitle(m: MonthKey): string {
  const s = monthLabel(m);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function monthShort(m: MonthKey, withYear = false): string {
  const { year, month } = parseMonth(m);
  return withYear ? `${MONTHS_SHORT[month - 1]}/${String(year).slice(2)}` : MONTHS_SHORT[month - 1];
}

export function formatDate(d: ISODate): string {
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
}

export function isValidISODate(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7));
  const day = Number(d.slice(8, 10));
  return y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && day >= 1 && day <= daysInMonth(y, m);
}

/** Dia do mês limitado ao último dia (ex.: dia 31 em fevereiro vira 28/29). */
export function dateInMonth(m: MonthKey, day: number): ISODate {
  const { year, month } = parseMonth(m);
  return `${m}-${pad(Math.min(Math.max(day, 1), daysInMonth(year, month)))}`;
}

export function addDays(d: ISODate, days: number): ISODate {
  const dt = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)) + days));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
