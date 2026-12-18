import { describe, expect, it } from 'vitest';
import { createBackup, parseBackup, restoreChanges } from '../src/app/backup';
import { buildState } from '../src/app/state';
import type { LocalRecord } from '../src/sync/types';
import { tx, card } from './factories';

const lr = (table: LocalRecord['table'], data: object & { id: string }, deleted = false): LocalRecord => ({
  key: `${table}:${data.id}`, table, id: data.id, data: data as LocalRecord['data'], deleted, serverVersion: 1, serverData: null, serverDeleted: false,
});

describe('backup e restauração', () => {
  const t1 = tx({ amountCents: 100 });
  const t2 = tx({ amountCents: 200 });
  const c = card({});
  const records = [lr('transactions', t1), lr('transactions', t2, true), lr('cards', c)];

  it('exporta somente registros ativos em JSON versionado', () => {
    const b = createBackup(records, new Date('2026-12-18T10:00:00Z'));
    expect(b).toMatchObject({ format: 'finance-control-backup', version: 1, exportedAt: '2026-12-18T10:00:00.000Z' });
    expect(b.data.transactions).toHaveLength(1);
    expect(b.data.cards).toHaveLength(1);
    const parsed = parseBackup(JSON.stringify(b));
    expect(parsed.ok && parsed.counts.transactions).toBe(1);
  });

  it('rejeita arquivos inválidos sem alterar nada', () => {
    expect(parseBackup('não é json')).toMatchObject({ ok: false });
    expect(parseBackup('{"format":"outro"}')).toMatchObject({ ok: false });
    const b = createBackup(records);
    (b.data.transactions[0] as { amountCents: unknown }).amountCents = 'abc';
    expect(parseBackup(JSON.stringify(b))).toMatchObject({ ok: false });
    const v = { ...createBackup(records), version: 99 };
    expect(parseBackup(JSON.stringify(v))).toMatchObject({ ok: false });
  });

  it('restauração recria o backup e exclui o que não existia nele', () => {
    const b = createBackup(records);
    const t3 = tx({ amountCents: 300 });
    const current = [lr('transactions', { ...t1, amountCents: 999 } as typeof t1), lr('transactions', t3), lr('cards', c)];
    const changes = restoreChanges(b, current);
    const after = new Map(current.map((r) => [r.key, r]));
    for (const ch of changes) after.set(`${ch.table}:${ch.record.id}`, lr(ch.table, ch.record, !!ch.deleted));
    const state = buildState([...after.values()]);
    expect(state.transactions.map((t) => t.amountCents)).toEqual([100]);
    expect(state.cards).toHaveLength(1);
    expect(state.deletedTransactionIds.has(t3.id)).toBe(true);
  });
});
