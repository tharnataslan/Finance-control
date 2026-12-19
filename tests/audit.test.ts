/** Reproduções das 4 falhas apontadas pela auditoria independente. */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { openLocalDB } from '../src/sync/localdb';
import { SyncEngine } from '../src/sync/engine';
import type { Data, LocalRecord } from '../src/sync/types';
import { createBackup, parseBackup, restoreChanges } from '../src/app/backup';
import { buildState } from '../src/app/state';
import { buildLedger, getInvoice } from '../src/domain/ledger';
import { balanceAt, currentBalance } from '../src/domain/finance';
import { deleteTx, payInvoice, undoInvoicePayment } from '../src/domain/operations';
import { FakeServer } from './fakeRemote';
import { apply, card, emptyState, ledger, rec, tx, withInitial } from './factories';

async function device(server: FakeServer) {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  const db = await openLocalDB('user-a');
  const remote = server.forUser('user-a');
  return { db, remote, engine: new SyncEngine(db, remote) };
}

const toLocal = (changes: { table: LocalRecord['table']; record: { id: string }; deleted?: boolean }[]): LocalRecord[] =>
  changes.map((c) => ({ key: `${c.table}:${c.record.id}`, table: c.table, id: c.record.id, data: c.record as Data, deleted: !!c.deleted, serverVersion: 1, serverData: null, serverDeleted: false }));

describe('auditoria', () => {
  it('1) edição feita enquanto o envio está em andamento não se perde (marcação de tentativa e mesclagem)', async () => {
    const server = new FakeServer();
    const a = await device(server);
    const b = await device(server);
    const r = tx({ amountCents: 100, description: 'x' }) as unknown as Data;
    await a.engine.apply([{ table: 'transactions', record: r }]);
    await a.engine.sync();
    await b.engine.sync();

    // B altera a descrição; A altera o valor e, durante a busca da versão do servidor, edita de novo.
    await b.engine.apply([{ table: 'transactions', record: { ...r, description: 'B' } }]);
    await b.engine.sync();
    await a.engine.apply([{ table: 'transactions', record: { ...r, amountCents: 200 } }]);
    const origGet = a.remote.get.bind(a.remote);
    let once = true;
    a.remote.get = async (t, id) => {
      const row = await origGet(t, id);
      if (once) {
        once = false;
        await a.engine.apply([{ table: 'transactions', record: { ...r, amountCents: 300 } }]);
      }
      return row;
    };
    await a.engine.sync();
    await a.engine.sync();
    await b.engine.sync();
    for (const d of [a, b]) {
      const t = (await d.engine.loadRecords()).find((x) => x.id === r.id)!;
      expect(t.data).toMatchObject({ amountCents: 300, description: 'B' });
    }
    expect(await a.engine.pendingCount()).toBe(0);

    // edição feita enquanto o envio está em andamento (entre marcar como tentada e a resposta) não pode ser descartada
    const origUpdate = a.remote.update.bind(a.remote);
    const cur = (await a.engine.loadRecords()).find((x) => x.id === r.id)!.data;
    await a.engine.apply([{ table: 'transactions', record: { ...cur, amountCents: 400 } }]);
    let injected = false;
    a.remote.update = async (t, row) => {
      if (!injected) {
        injected = true;
        await a.engine.apply([{ table: 'transactions', record: { ...cur, amountCents: 500 } }]);
      }
      return origUpdate(t, row);
    };
    await a.engine.sync();
    await a.engine.sync();
    const row = [...server.rows.values()].find((x) => x.id === r.id)!;
    expect(row.data.amountCents).toBe(500);
  });

  it('2) recorrência com ocorrência excluída não reaparece após restaurar o backup', () => {
    let s = emptyState();
    const r = rec({});
    s.recurrences.push(r);
    const jan = ledger(s).txs.find((t) => t.recurrenceId === r.id && t.date.startsWith('2027-01'))!;
    const del = deleteTx(s, jan, 'one');
    s = apply(s, del);
    const records = [...toLocal([{ table: 'recurrences', record: r }]), ...toLocal(del)];
    const parsed = parseBackup(JSON.stringify(createBackup(records)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    // restaurando num aparelho/conta sem dados
    const restored = toLocal(restoreChanges(parsed.backup, []));
    const l = buildLedger(buildState(restored), new Date(2026, 11, 18));
    expect(l.txs.some((t) => t.id === jan.id)).toBe(false);
    expect(l.txs.some((t) => t.recurrenceId === r.id && t.date.startsWith('2027-02'))).toBe(true);
  });

  it('3) pagamentos parciais em meses diferentes preservam o saldo histórico', () => {
    let s = withInitial(emptyState(), 100000);
    const c = card({ closingDay: 3, dueDay: 10 });
    s.cards.push(c);
    s.transactions.push(tx({ method: 'card', cardId: c.id, amountCents: 30000, date: '2026-11-01' })); // fatura 2026-11
    s = apply(s, payInvoice(s, getInvoice(ledger(s), c.id, '2026-11'), 10000, '2026-11-10'));
    s = apply(s, payInvoice(s, getInvoice(ledger(s), c.id, '2026-11'), 20000, '2026-12-05'));
    const l = ledger(s);
    expect(balanceAt(l, '2026-11-30')).toBe(90000);
    expect(balanceAt(l, '2026-12-31')).toBe(70000);
    expect(getInvoice(l, c.id, '2026-11').status).toBe('paid');
    expect(currentBalance(l)).toBe(70000);
    // pagar duas vezes no mesmo dia (ou nos dois celulares) continua sendo um registro só
    const same1 = payInvoice(s, getInvoice(l, c.id, '2026-11'), 0, '2026-12-05');
    expect(same1[0].record.id).toBe(s.invoicePayments.find((p) => p.date === '2026-12-05')!.id);
    // desfazer remove todos os pagamentos da fatura
    s = apply(s, undoInvoicePayment(s, getInvoice(l, c.id, '2026-11')));
    expect(currentBalance(ledger(s))).toBe(100000);
  });

  it('4) backup sem alguma seção é recusado', () => {
    const b = createBackup([]) as unknown as { data: Record<string, unknown> };
    delete b.data.transactions;
    const r = parseBackup(JSON.stringify(b));
    expect(r.ok).toBe(false);
    const b2 = createBackup([]) as unknown as Record<string, unknown>;
    delete b2.exportedAt;
    expect(parseBackup(JSON.stringify(b2)).ok).toBe(false);
  });
});
