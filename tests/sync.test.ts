import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { openLocalDB, deleteLocalDB, type LocalDB } from '../src/sync/localdb';
import { SyncEngine, merge3 } from '../src/sync/engine';
import { FakeServer, type FakeRemote } from './fakeRemote';
import { tx } from './factories';
import type { Data } from '../src/sync/types';

const USER = 'user-a';

interface Device {
  name: string;
  factory: IDBFactory;
  db: LocalDB;
  remote: FakeRemote;
  engine: SyncEngine;
}

async function device(server: FakeServer, name: string, factory = new IDBFactory(), user = USER): Promise<Device> {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = factory;
  const db = await openLocalDB(user);
  const remote = server.forUser(user);
  return { name, factory, db, remote, engine: new SyncEngine(db, remote) };
}

/** Simula fechar o app (ou reiniciar o celular): fecha o banco e reabre do zero. */
async function reopen(server: FakeServer, d: Device): Promise<Device> {
  d.db.close();
  return device(server, d.name, d.factory);
}

async function visible(d: Device) {
  return (await d.engine.loadRecords()).filter((r) => r.table === 'transactions' && !r.deleted).map((r) => r.data as Data & { amountCents: number; description: string });
}

let server: FakeServer;
beforeEach(() => {
  server = new FakeServer();
});

const expense = (p: Parameters<typeof tx>[0] = {}) => tx(p) as unknown as Data;

describe('sincronização entre dois celulares', () => {
  it('1-2) dois aparelhos conectados criando despesas diferentes: ambas preservadas', async () => {
    const a = await device(server, 'A');
    const b = await device(server, 'B');
    await a.engine.apply([{ table: 'transactions', record: expense({ description: 'Mercado', amountCents: 1000 }) }]);
    await b.engine.apply([{ table: 'transactions', record: expense({ description: 'Farmácia', amountCents: 2000 }) }]);
    await Promise.all([a.engine.sync(), b.engine.sync()]);
    await a.engine.sync();
    await b.engine.sync();
    expect((await visible(a)).map((t) => t.description).sort()).toEqual(['Farmácia', 'Mercado']);
    expect((await visible(b)).map((t) => t.description).sort()).toEqual(['Farmácia', 'Mercado']);
    expect(server.count(USER, 'transactions')).toBe(2);
    expect(await a.engine.pendingCount()).toBe(0);
  });

  it('3-4) despesa criada offline fica salva e sincroniza quando a internet volta', async () => {
    const a = await device(server, 'A');
    const b = await device(server, 'B');
    a.remote.offline = true;
    await a.engine.apply([{ table: 'transactions', record: expense({ description: 'Padaria' }) }]);
    await a.engine.sync();
    expect(a.engine.getStatus().state).toBe('offline');
    expect(a.engine.getStatus().pending).toBe(1);
    expect(await visible(a)).toHaveLength(1);
    expect(server.count(USER, 'transactions')).toBe(0);
    a.remote.offline = false;
    await a.engine.sync();
    expect(a.engine.getStatus()).toMatchObject({ state: 'idle', pending: 0 });
    await b.engine.sync();
    expect((await visible(b)).map((t) => t.description)).toEqual(['Padaria']);
  });

  it('5) reenvio de operação já aplicada (resposta perdida) não duplica', async () => {
    const a = await device(server, 'A');
    a.remote.loseNextResponse = true;
    const rec = expense({ description: 'Luz', amountCents: 15000 });
    await a.engine.apply([{ table: 'transactions', record: rec }]);
    await a.engine.sync(); // servidor aplicou, resposta perdida
    expect(await a.engine.pendingCount()).toBe(1);
    await a.engine.sync(); // reenvia
    expect(await a.engine.pendingCount()).toBe(0);
    expect(server.count(USER, 'transactions')).toBe(1);
    // edição com resposta perdida também é idempotente
    a.remote.loseNextResponse = true;
    await a.engine.apply([{ table: 'transactions', record: { ...rec, amountCents: 16000 } }]);
    await a.engine.sync();
    await a.engine.sync();
    const row = [...server.rows.values()][0];
    expect(row.version).toBe(2);
    expect(row.data.amountCents).toBe(16000);
    expect(await a.engine.conflicts()).toEqual([]);
  });

  it('6a) edição simultânea de campos diferentes é mesclada automaticamente', async () => {
    const a = await device(server, 'A');
    const b = await device(server, 'B');
    const rec = expense({ description: 'Mercado', amountCents: 1000 });
    await a.engine.apply([{ table: 'transactions', record: rec }]);
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.apply([{ table: 'transactions', record: { ...rec, amountCents: 1500 } }]);
    await b.engine.apply([{ table: 'transactions', record: { ...rec, description: 'Mercado do mês' } }]);
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();
    for (const d of [a, b]) {
      const [t] = await visible(d);
      expect(t).toMatchObject({ amountCents: 1500, description: 'Mercado do mês' });
    }
    expect(await b.engine.conflicts()).toEqual([]);
  });

  it('6b) edição simultânea do mesmo campo gera conflito e não sobrescreve em silêncio', async () => {
    const a = await device(server, 'A');
    const b = await device(server, 'B');
    const rec = expense({ amountCents: 1000 });
    await a.engine.apply([{ table: 'transactions', record: rec }]);
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.apply([{ table: 'transactions', record: { ...rec, amountCents: 1100 } }]);
    await b.engine.apply([{ table: 'transactions', record: { ...rec, amountCents: 1200 } }]);
    await a.engine.sync();
    await b.engine.sync();
    const conflicts = await b.engine.conflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ reason: 'edited', fields: ['amountCents'] });
    expect([...server.rows.values()][0].data.amountCents).toBe(1100); // servidor mantém a primeira
    expect(b.engine.getStatus().conflicts).toBe(1);
    // decide manter a versão deste aparelho
    await b.engine.resolve(conflicts[0].key, 'mine');
    await b.engine.sync();
    await a.engine.sync();
    expect((await visible(a))[0].amountCents).toBe(1200);
    expect(await b.engine.conflicts()).toEqual([]);
  });

  it('6c) resolver conflito adotando a versão do outro aparelho', async () => {
    const a = await device(server, 'A');
    const b = await device(server, 'B');
    const rec = expense({ amountCents: 1000 });
    await a.engine.apply([{ table: 'transactions', record: rec }]);
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.apply([{ table: 'transactions', record: { ...rec, amountCents: 1100 } }]);
    await b.engine.apply([{ table: 'transactions', record: { ...rec, amountCents: 1200 } }]);
    await a.engine.sync();
    await b.engine.sync();
    const [c] = await b.engine.conflicts();
    await b.engine.resolve(c.key, 'theirs');
    await b.engine.sync();
    expect((await visible(b))[0].amountCents).toBe(1100);
    expect(await b.engine.pendingCount()).toBe(0);
  });

  it('7) exclusão em um aparelho enquanto o outro está offline: não reaparece', async () => {
    const a = await device(server, 'A');
    const b = await device(server, 'B');
    const r1 = expense({ description: 'Excluir' });
    const r2 = expense({ description: 'Manter' });
    await a.engine.apply([{ table: 'transactions', record: r1 }, { table: 'transactions', record: r2 }]);
    await a.engine.sync();
    await b.engine.sync();
    b.remote.offline = true;
    await a.engine.apply([{ table: 'transactions', record: r1, deleted: true }]);
    await a.engine.sync();
    // B, offline, cria outra coisa e depois volta
    await b.engine.apply([{ table: 'transactions', record: expense({ description: 'Nova offline' }) }]);
    await b.engine.sync();
    b.remote.offline = false;
    await b.engine.sync();
    await a.engine.sync();
    for (const d of [a, b]) expect((await visible(d)).map((t) => t.description).sort()).toEqual(['Manter', 'Nova offline']);
  });

  it('7b) excluído em um aparelho e editado no outro offline: conflito explícito', async () => {
    const a = await device(server, 'A');
    const b = await device(server, 'B');
    const r = expense({ amountCents: 500 });
    await a.engine.apply([{ table: 'transactions', record: r }]);
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.apply([{ table: 'transactions', record: r, deleted: true }]);
    await a.engine.sync();
    await b.engine.apply([{ table: 'transactions', record: { ...r, amountCents: 700 } }]);
    await b.engine.sync();
    const [c] = await b.engine.conflicts();
    expect(c.reason).toBe('deleted_remotely');
    await b.engine.resolve(c.key, 'theirs');
    expect(await visible(b)).toEqual([]);
  });

  it('8-9) fechar o app / reiniciar antes de sincronizar: pendências persistem e são enviadas', async () => {
    let a = await device(server, 'A');
    a.remote.offline = true;
    await a.engine.apply([{ table: 'transactions', record: expense({ description: 'Antes de fechar' }) }]);
    a = await reopen(server, a); // nova instância, mesmo IndexedDB
    expect(await a.engine.pendingCount()).toBe(1);
    expect((await visible(a)).map((t) => t.description)).toEqual(['Antes de fechar']);
    await a.engine.sync();
    expect(server.count(USER, 'transactions')).toBe(1);
  });

  it('10) sessão expirada com operações pendentes: nada se perde e envia após novo login', async () => {
    const a = await device(server, 'A');
    a.remote.authExpired = true;
    await a.engine.apply([{ table: 'transactions', record: expense({}) }]);
    await a.engine.sync();
    expect(a.engine.getStatus().state).toBe('auth');
    expect(await a.engine.pendingCount()).toBe(1);
    a.remote.authExpired = false; // entrou de novo
    await a.engine.sync();
    expect(await a.engine.pendingCount()).toBe(0);
    expect(server.count(USER, 'transactions')).toBe(1);
  });

  it('edição feita durante o envio não se perde', async () => {
    const a = await device(server, 'A');
    const rec = expense({ amountCents: 100 });
    await a.engine.apply([{ table: 'transactions', record: rec }]);
    const origInsert = a.remote.insert.bind(a.remote);
    a.remote.insert = async (t, row) => {
      const r = await origInsert(t, row);
      await a.engine.apply([{ table: 'transactions', record: { ...rec, amountCents: 999 } }]);
      return r;
    };
    await a.engine.sync();
    expect(await a.engine.pendingCount()).toBe(0);
    expect([...server.rows.values()][0].data.amountCents).toBe(999);
  });

  it('ocorrência de recorrência confirmada nos dois aparelhos ao mesmo tempo não duplica', async () => {
    const a = await device(server, 'A');
    const b = await device(server, 'B');
    const occ = expense({ id: '11111111-1111-5111-8111-111111111111', amountCents: 5000, status: 'paid' });
    await a.engine.apply([{ table: 'transactions', record: occ }]);
    await b.engine.apply([{ table: 'transactions', record: { ...occ, createdAt: 'outro' } }]);
    await a.engine.sync();
    await b.engine.sync();
    expect(server.count(USER, 'transactions')).toBe(1);
    expect(await b.engine.conflicts()).toEqual([]);
    expect(await b.engine.pendingCount()).toBe(0);
  });

  it('valores de confirmação diferentes para a mesma ocorrência viram conflito', async () => {
    const a = await device(server, 'A');
    const b = await device(server, 'B');
    const occ = expense({ id: '22222222-2222-5222-8222-222222222222', amountCents: 5000 });
    await a.engine.apply([{ table: 'transactions', record: occ }]);
    await b.engine.apply([{ table: 'transactions', record: { ...occ, amountCents: 5100 } }]);
    await a.engine.sync();
    await b.engine.sync();
    expect((await b.engine.conflicts())[0].fields).toEqual(['amountCents']);
  });

  it('erro permanente do servidor bloqueia só aquela pendência e pode ser descartado', async () => {
    const a = await device(server, 'A');
    const { RemoteError } = await import('../src/sync/types');
    a.remote.insert = async () => {
      throw new RemoteError('rejected', 'violates check constraint');
    };
    await a.engine.apply([{ table: 'transactions', record: expense({}) }]);
    await a.engine.sync();
    const [c] = await a.engine.conflicts();
    expect(c.reason).toBe('rejected');
    await a.engine.resolve(c.key, 'theirs');
    expect(await a.engine.pendingCount()).toBe(0);
    expect(await visible(a)).toEqual([]);
  });
});

describe('isolamento por conta', () => {
  it('cada conta tem seu próprio banco local e só vê seus dados no servidor', async () => {
    const factory = new IDBFactory();
    const a = await device(server, 'A', factory, 'user-a');
    await a.engine.apply([{ table: 'transactions', record: expense({ description: 'Privado' }) }]);
    await a.engine.sync();
    const other = await device(server, 'X', factory, 'user-b'); // outra conta no MESMO aparelho
    await other.engine.sync();
    expect(await visible(other)).toEqual([]);
    expect(await other.engine.pendingCount()).toBe(0);
    // sair apaga os dados locais
    a.db.close();
    await deleteLocalDB('user-a');
    const again = await device(server, 'A', factory, 'user-a');
    expect(await visible(again)).toEqual([]);
    await again.engine.sync();
    expect((await visible(again)).map((t) => t.description)).toEqual(['Privado']);
  });
});

describe('mesclagem de 3 vias', () => {
  const base = { id: 'x', a: 1, b: 1 } as Data;
  const row = (data: Data, deleted = false) => ({ id: 'x', version: 2, deleted, lastOpId: null, updatedAt: '', data });
  it('combina campos diferentes', () => {
    expect(merge3(base, false, { ...base, a: 2 }, false, row({ ...base, b: 3 }))).toEqual({ ok: true, data: { id: 'x', a: 2, b: 3 }, deleted: false });
  });
  it('sem base (criado nos dois lados) só aceita valores iguais', () => {
    expect(merge3(null, false, base, false, row(base)).ok).toBe(true);
    expect(merge3(null, false, base, false, row({ ...base, a: 9 })).ok).toBe(false);
  });
  it('exclusão remota com local inalterado é aceita', () => {
    expect(merge3(base, false, base, false, row(base, true))).toMatchObject({ ok: true, deleted: true });
  });
});
