/**
 * Operações de alteração. Cada função é pura: recebe o estado e devolve a lista de mudanças
 * (registros a gravar ou excluir). A camada de dados aplica as mudanças de uma vez.
 */
import { addMonths, dateInMonth, monthOf, todayISO, type ISODate, type MonthKey } from '../lib/dates';
import { newId, occurrenceId, stableId } from './ids';
import type { EffectiveTx, Invoice } from './ledger';
import type { Cents, FinanceState, Recurrence, RecordMap, TableName, Transaction } from './types';

export interface Change<T extends TableName = TableName> {
  table: T;
  record: RecordMap[T];
  deleted?: boolean;
}

export const put = <T extends TableName>(table: T, record: RecordMap[T]): Change<T> => ({ table, record });
export const remove = <T extends TableName>(table: T, record: RecordMap[T]): Change<T> => ({ table, record, deleted: true });

const now = () => new Date().toISOString();

export function stripVirtual(t: EffectiveTx | Transaction): Transaction {
  const { virtual: _v, ...rest } = t as EffectiveTx;
  return rest;
}

export interface NewEntryInput {
  kind: 'income' | 'expense';
  amountCents: Cents;
  description: string;
  categoryId: string | null;
  method: 'cash' | 'card';
  cardId: string | null;
  installments: number;
  paidInstallments: number;
  date: ISODate;
  status: 'paid' | 'pending';
  notes: string;
  recurring: boolean;
  variable: boolean;
}

/**
 * Novo lançamento do formulário rápido.
 * Com recorrência: cria a recorrência (a partir do mês da data) e, se o primeiro lançamento
 * já foi pago/recebido, grava essa ocorrência como confirmada. Ocorrências futuras ficam
 * pendentes automaticamente (geradas de forma determinística, sem duplicar).
 */
export function createEntry(entry: NewEntryInput, today: ISODate = todayISO()): Change[] {
  // Lançamento com data futura nunca nasce pago/recebido: fica previsto até a confirmação.
  const input: NewEntryInput = entry.date > today ? { ...entry, status: 'pending' } : entry;
  const isCard = input.kind === 'expense' && input.method === 'card';
  if (input.recurring) {
    const rec: Recurrence = {
      id: newId(),
      createdAt: now(),
      kind: input.kind,
      description: input.description,
      amountCents: input.amountCents,
      variable: input.variable,
      categoryId: input.categoryId,
      method: isCard ? 'card' : 'cash',
      cardId: isCard ? input.cardId : null,
      day: Number(input.date.slice(8, 10)),
      startMonth: monthOf(input.date),
      endMonth: null,
      notes: input.notes,
    };
    const changes: Change[] = [put('recurrences', rec)];
    if (!isCard && input.status === 'paid') {
      changes.push(put('transactions', { ...occurrenceFromRec(rec, monthOf(input.date)), date: input.date, status: 'paid' }));
    }
    return changes;
  }
  const tx: Transaction = {
    id: newId(),
    createdAt: now(),
    kind: input.kind,
    description: input.description,
    amountCents: input.amountCents,
    date: input.date,
    categoryId: input.categoryId,
    method: isCard ? 'card' : 'cash',
    status: isCard ? 'paid' : input.status,
    cardId: isCard ? input.cardId : null,
    installments: isCard ? Math.max(1, input.installments) : 1,
    paidInstallments: isCard ? Math.max(0, Math.min(input.paidInstallments, input.installments - 1)) : 0,
    activeInstallments: null,
    notes: input.notes,
    recurrenceId: null,
    occurrenceMonth: null,
  };
  return [put('transactions', tx)];
}

function occurrenceFromRec(rec: Recurrence, m: MonthKey): Transaction {
  return {
    id: occurrenceId(rec.id, m),
    createdAt: now(),
    kind: rec.kind,
    description: rec.description,
    amountCents: rec.amountCents,
    date: dateInMonth(m, rec.day),
    categoryId: rec.categoryId,
    method: rec.method,
    status: 'pending',
    cardId: rec.cardId,
    installments: 1,
    paidInstallments: 0,
    activeInstallments: null,
    notes: rec.notes,
    recurrenceId: rec.id,
    occurrenceMonth: m,
  };
}

/** Confirma pagamento/recebimento corrigindo o valor efetivo. Ocorrência virtual é materializada. */
export function confirmTx(tx: EffectiveTx, amountCents: Cents, date: ISODate): Change[] {
  return [put('transactions', { ...stripVirtual(tx), amountCents, date, status: 'paid' })];
}

/** Volta um lançamento para pendente (ex.: confirmado por engano). */
export function unconfirmTx(tx: EffectiveTx): Change[] {
  return [put('transactions', { ...stripVirtual(tx), status: 'pending' })];
}

export type Scope = 'one' | 'future';

type EditablePatch = Partial<Pick<Transaction, 'description' | 'amountCents' | 'categoryId' | 'date' | 'notes' | 'status' | 'cardId' | 'method'>>;

/** Edita um lançamento. Para ocorrência de recorrência: somente esta ou esta e as próximas. */
export function editTx(state: FinanceState, tx: EffectiveTx, patch: EditablePatch, scope: Scope = 'one'): Change[] {
  const updated: Transaction = { ...stripVirtual(tx), ...patch };
  // Mudou a data ou o cartão: a fatura volta a ser calculada pela nova data.
  if (updated.firstInvoiceMonth && (updated.date !== tx.date || updated.cardId !== tx.cardId || updated.method !== tx.method)) updated.firstInvoiceMonth = null;
  if (!tx.recurrenceId || scope === 'one') return [put('transactions', updated)];

  const rec = state.recurrences.find((r) => r.id === tx.recurrenceId);
  if (!rec) return [put('transactions', updated)];
  const m = tx.occurrenceMonth ?? monthOf(tx.date);
  const recPatch: Partial<Recurrence> = {
    description: updated.description,
    amountCents: updated.amountCents,
    categoryId: updated.categoryId,
    notes: updated.notes,
    day: Number(updated.date.slice(8, 10)),
  };
  if (updated.kind === 'expense') {
    recPatch.method = updated.method;
    recPatch.cardId = updated.method === 'card' ? updated.cardId : null;
  }
  const changes: Change[] = [];
  const futureMaterialized = state.transactions.filter((t) => t.recurrenceId === rec.id && t.occurrenceMonth !== null && t.occurrenceMonth >= m);

  if (m <= rec.startMonth) {
    changes.push(put('recurrences', { ...rec, ...recPatch }));
    for (const t of futureMaterialized) {
      if (t.status === 'paid' && t.id !== tx.id) continue; // não altera silenciosamente o que já foi pago
      changes.push(put('transactions', t.id === tx.id ? updated : { ...t, ...patchFromRec(recPatch, t) }));
    }
    if (tx.virtual) changes.push(put('transactions', updated));
    return dedupe(changes);
  }

  // Divide: a recorrência antiga termina no mês anterior; uma nova começa neste mês.
  // Id determinístico: a mesma edição feita nos dois celulares gera uma única nova série.
  const next: Recurrence = { ...rec, ...recPatch, id: stableId(`split:${rec.id}:${m}`), createdAt: now(), startMonth: m, endMonth: rec.endMonth, splitFrom: rec.id };
  changes.push(put('recurrences', { ...rec, endMonth: addMonths(m, -1) }));
  changes.push(put('recurrences', next));
  for (const t of futureMaterialized) {
    if (t.status === 'paid' && t.id !== tx.id) {
      // Mantém o pago e impede que a nova recorrência gere outra ocorrência no mesmo mês.
      changes.push(remove('transactions', { ...occurrenceFromRec(next, t.occurrenceMonth!) }));
    } else if (t.id !== tx.id) {
      changes.push(remove('transactions', t));
    }
  }
  if (updated.status !== 'paid') {
    if (!tx.virtual) changes.push(remove('transactions', stripVirtual(tx)));
    // a ocorrência deste mês passa a vir da nova recorrência (virtual), já com os novos dados.
  } else {
    changes.push(put('transactions', updated));
    changes.push(remove('transactions', occurrenceFromRec(next, m)));
  }
  return dedupe(changes);
}

function patchFromRec(p: Partial<Recurrence>, t: Transaction): Partial<Transaction> {
  return {
    description: p.description ?? t.description,
    amountCents: p.amountCents ?? t.amountCents,
    categoryId: p.categoryId !== undefined ? p.categoryId : t.categoryId,
    notes: p.notes ?? t.notes,
    date: p.day ? dateInMonth(t.date.slice(0, 7), p.day) : t.date,
    method: p.method ?? t.method,
    cardId: p.method !== undefined ? (p.cardId ?? null) : t.cardId,
  };
}

function dedupe(changes: Change[]): Change[] {
  const map = new Map<string, Change>();
  for (const c of changes) map.set(`${c.table}:${c.record.id}`, c);
  return [...map.values()];
}

/** Exclui um lançamento. Para recorrências: somente esta ocorrência ou esta e as próximas. */
export function deleteTx(state: FinanceState, tx: EffectiveTx, scope: Scope = 'one'): Change[] {
  if (!tx.recurrenceId || scope === 'one') return [remove('transactions', stripVirtual(tx))];
  const rec = state.recurrences.find((r) => r.id === tx.recurrenceId);
  if (!rec) return [remove('transactions', stripVirtual(tx))];
  const m = tx.occurrenceMonth ?? monthOf(tx.date);
  return endRecurrence(state, rec, m, tx);
}

/**
 * Encerra uma recorrência a partir do mês `m` (inclusive). Ocorrências pendentes a partir de m
 * são removidas; as já pagas/recebidas são preservadas.
 */
export function endRecurrence(state: FinanceState, rec: Recurrence, m: MonthKey, selected?: EffectiveTx): Change[] {
  const changes: Change[] = [];
  if (m <= rec.startMonth) changes.push(remove('recurrences', rec));
  else changes.push(put('recurrences', { ...rec, endMonth: addMonths(m, -1) }));
  for (const t of state.transactions) {
    if (t.recurrenceId !== rec.id || !t.occurrenceMonth || t.occurrenceMonth < m) continue;
    if (t.status === 'paid' && t.id !== selected?.id) continue;
    changes.push(remove('transactions', t));
  }
  if (selected) changes.push(remove('transactions', stripVirtual(selected)));
  return dedupe(changes);
}

/** Encerra as parcelas de uma compra a partir da parcela `installment` (inclusive). */
export function endInstallmentsFrom(tx: EffectiveTx, installment: number): Change[] {
  const keep = installment - 1;
  if (keep <= tx.paidInstallments) return [remove('transactions', stripVirtual(tx))];
  return [put('transactions', { ...stripVirtual(tx), activeInstallments: keep })];
}

/**
 * Pagamento de fatura. Cada pagamento é um registro próprio (id aleatório) que sai do saldo na
 * própria data; pagamentos feitos nos dois celulares nunca se sobrepõem. Só soma num registro
 * existente do mesmo dia se ele foi criado neste aparelho e ainda não chegou ao servidor (ninguém
 * mais o alterou); num estado sem informação de sincronização (um único aparelho), soma no do dia. Não aceita valor acima do que falta pagar. As compras da fatura ficam fixadas
 * nela, para que mudar o ciclo do cartão não altere faturas já pagas.
 * Reduz o saldo disponível, mas NÃO é despesa (as despesas são as parcelas).
 */
export function payInvoice(state: FinanceState, inv: Invoice, amountCents: Cents, date: ISODate): Change[] {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw new Error('Informe um valor maior que zero.');
  if (amountCents > inv.openCents) throw new Error('O valor é maior que o saldo em aberto da fatura.');
  const existing = state.invoicePayments.find(
    (p) => p.cardId === inv.cardId && p.invoiceMonth === inv.month && p.date === date && (!state.unsyncedIds || state.unsyncedIds.has(p.id)),
  );
  const pins: Change[] = [];
  for (const item of inv.items) {
    const t = item.purchase;
    const first = addMonths(item.invoiceMonth, -(item.installment - 1));
    if (t.firstInvoiceMonth !== first) pins.push(put('transactions', { ...stripVirtual(t), firstInvoiceMonth: first }));
  }
  return [
    ...dedupe(pins),
    put('invoice_payments', {
      id: existing?.id ?? newId(),
      createdAt: existing?.createdAt ?? now(),
      cardId: inv.cardId,
      invoiceMonth: inv.month,
      amountCents: (existing?.amountCents ?? 0) + amountCents,
      date,
    }),
  ];
}

/** Desfaz todos os pagamentos daquela fatura. */
export function undoInvoicePayment(state: FinanceState, inv: Invoice): Change[] {
  return state.invoicePayments
    .filter((p) => p.cardId === inv.cardId && p.invoiceMonth === inv.month)
    .map((p) => remove('invoice_payments', p));
}

/** Ajuste para que o saldo disponível passe a ser `target`. */
export function adjustBalance(current: Cents, target: Cents, date: ISODate, notes = ''): Change[] {
  const diff = target - current;
  if (diff === 0) return [];
  return [
    put('transactions', {
      id: newId(),
      createdAt: now(),
      kind: 'adjustment',
      description: 'Ajuste de saldo',
      amountCents: diff,
      date,
      categoryId: null,
      method: 'cash',
      status: 'paid',
      cardId: null,
      installments: 1,
      paidInstallments: 0,
      activeInstallments: null,
      notes,
      recurrenceId: null,
      occurrenceMonth: null,
    }),
  ];
}
