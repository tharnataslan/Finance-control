/** Converte os registros locais no estado financeiro usado pelas telas. */
import type { LocalRecord } from '../sync/types';
import type { FinanceState, RecordMap, TableName } from '../domain/types';

export function buildState(records: LocalRecord[]): FinanceState {
  const s: FinanceState = {
    settings: null,
    categories: [],
    cards: [],
    transactions: [],
    recurrences: [],
    invoicePayments: [],
    investments: [],
    goals: [],
    deletedTransactionIds: new Set(),
    unsyncedIds: new Set(),
  };
  for (const r of records) {
    if (r.serverVersion === 0 && !r.deleted) s.unsyncedIds!.add(r.id);
    if (r.deleted) {
      if (r.table === 'transactions') s.deletedTransactionIds.add(r.id);
      continue;
    }
    const d = r.data as unknown;
    switch (r.table as TableName) {
      case 'settings': s.settings = d as RecordMap['settings']; break;
      case 'categories': s.categories.push(d as RecordMap['categories']); break;
      case 'cards': s.cards.push(d as RecordMap['cards']); break;
      case 'transactions': s.transactions.push(d as RecordMap['transactions']); break;
      case 'recurrences': s.recurrences.push(d as RecordMap['recurrences']); break;
      case 'invoice_payments': s.invoicePayments.push(d as RecordMap['invoice_payments']); break;
      case 'investments': s.investments.push(d as RecordMap['investments']); break;
      case 'goals': s.goals.push(d as RecordMap['goals']); break;
    }
  }
  s.categories.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'pt-BR'));
  s.cards.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return s;
}
