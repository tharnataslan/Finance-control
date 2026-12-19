import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { openLocalDB } from '../src/sync/localdb';
import { SyncEngine } from '../src/sync/engine';
import { FakeServer } from './fakeRemote';
import { tx, rec, emptyState, ledger, apply, card, withInitial } from './factories';
import { buildState } from '../src/app/state';
import { createBackup, parseBackup, restoreChanges } from '../src/app/backup';
import { virtualOccurrence, getInvoice } from '../src/domain/ledger';
import { balanceAt } from '../src/domain/finance';
import { payInvoice } from '../src/domain/operations';
import type { Data, LocalRecord } from '../src/sync/types';

const lr = (table: LocalRecord['table'], data: Data, deleted=false): LocalRecord => ({
 key: table+':'+data.id, table,id:data.id,data,deleted,serverVersion:1,serverData:data,serverDeleted:deleted
});

describe('revisão independente', () => {
 it('preserva edição feita durante busca de versão após conflito', async () => {
   const server = new FakeServer();
   globalThis.indexedDB = new IDBFactory();
   const dbA = await openLocalDB('couple');
   const a = new SyncEngine(dbA,server.forUser('couple'));
   globalThis.indexedDB = new IDBFactory();
   const dbB = await openLocalDB('couple');
   const rB = server.forUser('couple');
   const b = new SyncEngine(dbB,rB);
   const base = tx({ amountCents:1000, description:'Original' }) as unknown as Data;
   await a.apply([{ table:'transactions', record:base }]); await a.sync(); await b.sync();
   await a.apply([{ table:'transactions', record:{...base,amountCents:2000} }]); await a.sync();
   const first = {...base,description:'Editado no B'};
   await b.apply([{ table:'transactions', record:first }]);
   const originalGet = rB.get.bind(rB);
   let changed = false;
   rB.get = async (table,id) => {
     const remote = await originalGet(table,id);
     if (!changed) {
       changed=true;
       await b.apply([{ table:'transactions', record:{...first,notes:'Nova nota enquanto sincroniza'} }]);
     }
     return remote;
   };
   await b.sync(); await a.sync();
   const [result] = await a.loadRecords();
   expect(await b.pendingCount()).toBe(0);
   expect(await b.conflicts()).toEqual([]);
   expect(result.data).toMatchObject({amountCents:2000,description:'Editado no B',notes:'Nova nota enquanto sincroniza'});
 });
 it('restauração em banco novo mantém ocorrência recorrente excluída', () => {
   const r=rec({startMonth:'2026-12'});
   const occ=virtualOccurrence(r,'2026-12');
   const {virtual: _virtual,...saved}=occ;
   const active=lr('recurrences',r as unknown as Data);
   const tomb=lr('transactions',saved as unknown as Data,true);
   const before=ledger(buildState([active,tomb]));
   expect(before.txs.find(t=>t.id===occ.id)).toBeUndefined();
   const backup=createBackup([active,tomb]);
   const after=ledger(apply(emptyState(),restoreChanges(backup,[])));
   expect(after.txs.find(t=>t.id===occ.id)).toBeUndefined();
 });
 it('pagamentos parciais em meses distintos preservam fluxo histórico',()=>{
   let s=withInitial(emptyState(),100000);
   const c=card({closingDay:3,dueDay:10});
   s.cards=[c];
   s.transactions=[tx({method:'card',cardId:c.id,amountCents:20000,date:'2026-11-25'})];
   const inv=getInvoice(ledger(s),c.id,'2026-12');
   s=apply(s,payInvoice(s,inv,10000,'2026-12-08'));
   expect(balanceAt(ledger(s),'2026-12-31')).toBe(90000);
   s=apply(s,payInvoice(s,getInvoice(ledger(s),c.id,'2026-12'),10000,'2027-01-05'));
   expect(balanceAt(ledger(s),'2026-12-31')).toBe(90000);
 });
 it('recusa backup truncado com seções obrigatórias ausentes',()=>{
   const valid=createBackup([]);
   const invalid={...valid,data:{}};
   expect(parseBackup(JSON.stringify(invalid)).ok).toBe(false);
 });
});
