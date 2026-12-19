/** Persistência local em IndexedDB. Um banco por conta (o id do usuário faz parte do nome),
 * para que dados de uma conta nunca fiquem visíveis para outra no mesmo aparelho. */
import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Conflict, LocalRecord, OutboxEntry } from './types';

interface Schema extends DBSchema {
  records: { key: string; value: LocalRecord };
  outbox: { key: string; value: OutboxEntry };
  conflicts: { key: string; value: Conflict };
  meta: { key: string; value: { key: string; value: unknown } };
}

export type LocalDB = IDBPDatabase<Schema>;

export const dbName = (userId: string) => `finance-control-${userId}`;

export function openLocalDB(userId: string): Promise<LocalDB> {
  return openDB<Schema>(dbName(userId), 1, {
    upgrade(db) {
      db.createObjectStore('records', { keyPath: 'key' });
      db.createObjectStore('outbox', { keyPath: 'key' });
      db.createObjectStore('conflicts', { keyPath: 'key' });
      db.createObjectStore('meta', { keyPath: 'key' });
    },
  });
}

export async function deleteLocalDB(userId: string): Promise<void> {
  await deleteDB(dbName(userId));
}

export async function getMeta<T>(db: LocalDB, key: string): Promise<T | undefined> {
  return (await db.get('meta', key))?.value as T | undefined;
}

export async function setMeta(db: LocalDB, key: string, value: unknown): Promise<void> {
  await db.put('meta', { key, value });
}
