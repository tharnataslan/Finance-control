/**
 * Integração real: Postgres + PostgREST + supabase/schema.sql + SupabaseRemote + SyncEngine.
 * Rodar com `npm run test:db`.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { createHmac } from 'node:crypto';
import { execSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { SupabaseRemote } from '../../src/sync/supabaseRemote';
import { SyncEngine } from '../../src/sync/engine';
import { openLocalDB } from '../../src/sync/localdb';
import { RemoteError, type Data } from '../../src/sync/types';
import { tx } from '../factories';
import { validateRecord } from '../../src/domain/validation';

const URL = process.env.PGRST_URL!;
const SECRET = process.env.JWT_SECRET!;
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt(sub: string | null, expSeconds = 3600) {
  const payload = sub ? { sub, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + expSeconds } : { role: 'anon' };
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const p = b64(payload);
  return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`;
}

/** Cliente supabase-js apontando para o PostgREST local (sem o prefixo /rest/v1). */
function client(token: string) {
  return createClient('http://supabase.local', 'anon-key', {
    accessToken: async () => token,
    global: { fetch: (input, init) => fetch(String(input instanceof Request ? input.url : input).replace('http://supabase.local/rest/v1', URL), init) },
  });
}

const psql = (sql: string) => execSync(`${process.env.PG_PSQL} -tA -c "${sql.replace(/"/g, '\\"')}"`).toString().trim();

const rec = (p: Parameters<typeof tx>[0] = {}) => tx(p) as unknown as Data;

async function device(user: string, token = jwt(user)) {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  const db = await openLocalDB(user);
  const remote = new SupabaseRemote(client(token));
  return { db, remote, engine: new SyncEngine(db, remote) };
}

describe('banco Supabase (schema.sql + RLS) com o app real', () => {
  it('registros de teste passam na validação do app', () => {
    expect(validateRecord('transactions', rec())).toEqual([]);
  });

  it('anônimo não lê nem grava dados financeiros', async () => {
    const anon = new SupabaseRemote(client(jwt(null)));
    await expect(anon.pull('transactions', null)).rejects.toBeInstanceOf(RemoteError);
    await expect(anon.insert('transactions', { id: crypto.randomUUID(), deleted: false, opId: crypto.randomUUID(), data: rec() })).rejects.toBeInstanceOf(RemoteError);
  });

  it('sincroniza dois celulares da mesma conta e isola outra conta (RLS)', async () => {
    const a1 = await device(A);
    const a2 = await device(A);
    const b = await device(B);
    const r = rec({ description: 'Mercado', amountCents: 12345 });
    await a1.engine.apply([{ table: 'transactions', record: r }]);
    await a1.engine.sync();
    expect(a1.engine.getStatus()).toMatchObject({ state: 'idle', pending: 0 });
    await a2.engine.sync();
    const seen = (await a2.engine.loadRecords()).filter((x) => x.table === 'transactions');
    expect(seen.map((x) => x.data.amountCents)).toEqual([12345]);
    expect(seen[0].data).toEqual(r);

    await b.engine.sync();
    expect((await b.engine.loadRecords()).length).toBe(0);
    // conta B tentando alterar registro da conta A pelo id: nada acontece
    const res = await b.remote.update('transactions', { id: r.id, baseVersion: 1, deleted: true, opId: crypto.randomUUID(), data: r });
    expect(res).toBe('mismatch');
    expect(await b.remote.get('transactions', r.id)).toBeNull();
    // conta B pode usar o mesmo id para um registro próprio sem afetar A (chave = dono + id)
    expect(await b.remote.insert('transactions', { id: r.id, deleted: false, opId: crypto.randomUUID(), data: { ...r, amountCents: 1 } })).toBe('ok');
    expect(psql(`select amount_cents from transactions where user_id = '${A}' and id = '${r.id}'`)).toBe('12345');
  });

  it('versão otimista, idempotência e exclusão lógica no servidor real', async () => {
    const a1 = await device(A);
    const a2 = await device(A);
    const r = rec({ amountCents: 1000 });
    await a1.engine.apply([{ table: 'transactions', record: r }]);
    await a1.engine.sync();
    await a2.engine.sync();
    // reenvio do mesmo insert
    expect(await a1.remote.insert('transactions', { id: r.id, deleted: false, opId: crypto.randomUUID(), data: r })).toBe('exists');
    // atualização com versão errada é recusada
    expect(await a1.remote.update('transactions', { id: r.id, baseVersion: 7, deleted: false, opId: crypto.randomUUID(), data: r })).toBe('mismatch');
    // edição concorrente do mesmo campo → conflito no segundo aparelho
    await a1.engine.apply([{ table: 'transactions', record: { ...r, amountCents: 1100 } }]);
    await a2.engine.apply([{ table: 'transactions', record: { ...r, amountCents: 1200 } }]);
    await a1.engine.sync();
    await a2.engine.sync();
    expect((await a2.engine.conflicts())[0].fields).toEqual(['amountCents']);
    expect(psql(`select amount_cents || ',' || version from transactions where user_id = '${A}' and id = '${r.id}'`)).toBe('1100,2');
    // exclusão lógica
    const [c] = await a2.engine.conflicts();
    await a2.engine.resolve(c.key, 'theirs');
    await a1.engine.apply([{ table: 'transactions', record: { ...r, amountCents: 1100 }, deleted: true }]);
    await a1.engine.sync();
    await a2.engine.sync();
    const local = (await a2.engine.loadRecords()).find((x) => x.id === r.id)!;
    expect(local.deleted).toBe(true);
    expect(psql(`select deleted from transactions where user_id = '${A}' and id = '${r.id}'`)).toBe('t');
  });

  it('sessão expirada é reconhecida como erro de autenticação e mantém a fila', async () => {
    const d = await device(A, jwt(A, -60));
    await d.engine.apply([{ table: 'transactions', record: rec() }]);
    await d.engine.sync();
    expect(d.engine.getStatus().state).toBe('auth');
    expect(await d.engine.pendingCount()).toBe(1);
  });

  it('o banco recusa dados inválidos e o app bloqueia só essa pendência', async () => {
    const d = await device(A);
    await d.engine.apply([{ table: 'transactions', record: { ...rec(), installments: 0 } }]);
    await d.engine.sync();
    const [c] = await d.engine.conflicts();
    expect(c.reason).toBe('rejected');
  });

  it('não é possível excluir fisicamente nem trocar o dono', () => {
    expect(() => psql(`set role authenticated; set request.jwt.claim.sub = '${A}'; delete from transactions`)).toThrow();
    expect(Number(psql(`select count(*) from transactions where user_id = '${A}'`))).toBeGreaterThan(0);
    expect(() => psql(`set role authenticated; set request.jwt.claim.sub = '${A}'; update transactions set user_id = '${B}', version = version + 1`)).toThrow();
  });

  it('todas as 8 tabelas com RLS forçado e no tempo real', () => {
    expect(psql(`select count(*) from pg_tables where schemaname='public' and rowsecurity`)).toBe('8');
    expect(psql(`select count(*) from pg_publication_tables where pubname='supabase_realtime'`)).toBe('8');
  });

  it('colunas acrescentadas em dez/2026 gravam, voltam e registros antigos continuam válidos', async () => {
    const remote = new SupabaseRemote(client(jwt(A)));
    const pinned = rec({ method: 'card', cardId: crypto.randomUUID(), firstInvoiceMonth: '2026-12' });
    const legacy = rec();
    expect(await remote.insert('transactions', { id: pinned.id as string, deleted: false, opId: crypto.randomUUID(), data: pinned })).toBe('ok');
    expect(await remote.insert('transactions', { id: legacy.id as string, deleted: false, opId: crypto.randomUUID(), data: legacy })).toBe('ok');
    expect((await remote.get('transactions', pinned.id as string))!.data.firstInvoiceMonth).toBe('2026-12');
    expect((await remote.get('transactions', legacy.id as string))!.data).toEqual(legacy);
    expect(psql('select count(*) from information_schema.columns where table_name = \'recurrences\' and column_name = \'split_from\'')).toBe('1');
  });
});
