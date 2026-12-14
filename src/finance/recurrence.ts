import type { ISODate, MonthKey } from '../lib/dates';
import { addDays, addMonths, dateInMonth, monthOf } from '../lib/dates';
import type { Recurrence } from '../data/types';

/** Dia da semana (0 = domingo) de uma data local AAAA-MM-DD. */
export function weekday(d: ISODate): number {
  return new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)))).getUTCDay();
}

/**
 * Datas de ocorrência de uma recorrência no intervalo [from, until], respeitando
 * início e fim. Puro e determinístico: a mesma entrada gera sempre as mesmas datas.
 */
export function occurrences(
  rec: Pick<Recurrence, 'frequency' | 'due_day' | 'start_date' | 'end_date'>,
  from: ISODate,
  until: ISODate,
): ISODate[] {
  const lo = from > rec.start_date ? from : rec.start_date;
  const hi = rec.end_date && rec.end_date < until ? rec.end_date : until;
  if (lo > hi) return [];
  const out: ISODate[] = [];
  if (rec.frequency === 'weekly') {
    let d = lo;
    const shift = (rec.due_day - weekday(d) + 7) % 7;
    d = addDays(d, shift);
    while (d <= hi) {
      out.push(d);
      d = addDays(d, 7);
    }
    return out;
  }
  const step = rec.frequency === 'yearly' ? 12 : 1;
  // Mês âncora: o mês de início; para anual, ocorre no mês de início de cada ano.
  let m: MonthKey = monthOf(rec.start_date);
  const lastMonth = monthOf(hi);
  // Avança até o primeiro mês que pode cair no intervalo.
  while (m < monthOf(lo)) m = addMonths(m, step);
  for (; m <= lastMonth; m = addMonths(m, step)) {
    const d = dateInMonth(m, rec.due_day);
    if (d >= lo && d <= hi) out.push(d);
  }
  return out;
}

/** Até quando gerar lançamentos futuros: fim do mês seguinte ao atual. */
export function generationHorizon(today: ISODate): ISODate {
  const next = addMonths(monthOf(today), 1);
  return dateInMonth(next, 31);
}

/**
 * Próximas datas a gerar para uma recorrência: a partir do dia seguinte ao
 * último gerado (ou do início), até o horizonte. Nunca repete datas já geradas,
 * mesmo que o lançamento tenha sido excluído pelo usuário.
 */
export function pendingOccurrences(rec: Recurrence, today: ISODate): ISODate[] {
  if (!rec.active) return [];
  const from = rec.generated_until ? addDays(rec.generated_until, 1) : rec.start_date;
  return occurrences(rec, from, generationHorizon(today));
}

