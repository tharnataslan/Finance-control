/**
 * Motor de sincronização offline-first.
 *
 * - Toda alteração é gravada primeiro no IndexedDB (registro + pendência na fila) — funciona offline
 *   e sobrevive a fechar o app ou reiniciar o celular.
 * - A fila envia uma pendência por registro, com o estado mais recente. Cada envio leva um id de
 *   operação; o servidor guarda o último aplicado (last_op_id), então reenviar não duplica nada.
 * - Controle de versão otimista: uma atualização só é aceita se a versão do servidor for a que o
 *   aparelho conhecia. Se outro aparelho alterou antes, fazemos mesclagem de 3 vias por campo:
 *   campos diferentes são combinados automaticamente; o mesmo campo com valores diferentes vira
 *   um conflito para o casal decidir (nada é sobrescrito em silêncio).
 * - Exclusões são lógicas (lápides) e sincronizadas como qualquer alteração, então um registro
 *   excluído não reaparece quando o outro aparelho volta a ficar online.
 * - A pendência só sai da fila após confirmação do servidor.
 * - Nunca substituímos a base remota inteira pela local: só registros alterados são enviados.
 */
import { newId } from '../domain/ids';
import { TABLES, type TableName } from '../domain/types';
import { getMeta, setMeta, type LocalDB } from './localdb';
import { RemoteError, type Conflict, type Data, type LocalRecord, type OutboxEntry, type Remote, type ServerRow, type SyncStatus } from './types';

export interface LocalChange {
  table: TableName;
  record: Data;
  deleted?: boolean;
}

const keyOf = (table: string, id: string) => `${table}:${id}`;
const PULL_OVERLAP_MS = 5 * 60 * 1000;

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function sameData(a: Data | null, b: Data | null): boolean {
  if (!a || !b) return a === b;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (!sameValue(a[k], b[k])) return false;
  return true;
}

type MergeResult = { ok: true; data: Data; deleted: boolean } | { ok: false; conflict: Omit<Conflict, 'key' | 'table' | 'id' | 'at'> };

/** Mesclagem de 3 vias: base (última versão conhecida do servidor), local e remota. */
export function merge3(base: Data | null, baseDeleted: boolean, local: Data, localDeleted: boolean, remote: ServerRow): MergeResult {
  const remoteData = remote.data;
  const conflictBase = { local, localDeleted, remote: remoteData, remoteDeleted: remote.deleted, remoteVersion: remote.version };
  if (remote.deleted && localDeleted) return { ok: true, data: remoteData, deleted: true };
  if (remote.deleted !== localDeleted) {
    if (remote.deleted) {
      // Excluído no outro aparelho. Se aqui não houve mudança real desde a base, aceita a exclusão.
      if (base && !baseDeleted && sameData(base, local)) return { ok: true, data: remoteData, deleted: true };
      return { ok: false, conflict: { ...conflictBase, reason: 'deleted_remotely', fields: [] } };
    }
    // Excluído aqui. Se o outro aparelho não alterou nada desde a base, a exclusão segue.
    if (base && !baseDeleted && sameData(base, remoteData)) return { ok: true, data: local, deleted: true };
    if (base && baseDeleted && sameData(base, remoteData)) return { ok: true, data: local, deleted: true };
    return { ok: false, conflict: { ...conflictBase, reason: 'edited_remotely_deleted_locally', fields: [] } };
  }
  const keys = new Set([...Object.keys(local), ...Object.keys(remoteData)]);
  const merged: Data = { ...remoteData };
  const fields: string[] = [];
  for (const k of keys) {
    const l = local[k], r = remoteData[k];
    if (sameValue(l, r)) continue;
    const b = base ? base[k] : undefined;
    if (base && sameValue(l, b)) continue; // só o remoto mudou
    if (base && sameValue(r, b)) {
      merged[k] = l; // só o local mudou
      continue;
    }
    if (k === 'createdAt') continue; // metadado sem valor financeiro
    fields.push(k);
  }
  if (fields.length) return { ok: false, conflict: { ...conflictBase, reason: 'edited', fields } };
  return { ok: true, data: merged, deleted: false };
}

export interface EngineOptions {
  /** Chamado após qualquer alteração dos dados locais (local ou vinda do servidor). */
  onData?: () => void;
  onStatus?: (s: SyncStatus) => void;
  /** Para testes: limita tentativas por pendência em uma rodada. */
  maxLoops?: number;
}

export class SyncEngine {
  private running: Promise<void> | null = null;
  private again = false;
  private status: SyncStatus = { state: 'idle', pending: 0, conflicts: 0, lastSyncAt: null };

  constructor(private db: LocalDB, private remote: Remote, private opts: EngineOptions = {}) {}

  getStatus() {
    return this.status;
  }

  async loadRecords(): Promise<LocalRecord[]> {
    return this.db.getAll('records');
  }

  async conflicts(): Promise<Conflict[]> {
    return this.db.getAll('conflicts');
  }

  async pendingCount(): Promise<number> {
    return this.db.count('outbox');
  }

  /** Grava alterações locais de forma atômica (registros + fila). */
  async apply(changes: LocalChange[]): Promise<void> {
    if (!changes.length) return;
    const tx = this.db.transaction(['records', 'outbox'], 'readwrite');
    const records = tx.objectStore('records');
    const outbox = tx.objectStore('outbox');
    for (const c of changes) {
      const key = keyOf(c.table, c.record.id);
      const existing = await records.get(key);
      const rec: LocalRecord = existing
        ? { ...existing, data: c.record, deleted: !!c.deleted }
        : { key, table: c.table, id: c.record.id, data: c.record, deleted: !!c.deleted, serverVersion: 0, serverData: null, serverDeleted: false };
      await records.put(rec);
      const entry = await outbox.get(key);
      if (!entry) {
        await outbox.put({ key, table: c.table, id: c.record.id, opIds: [newId()], rev: 1, attempted: false, blocked: false, queuedAt: Date.now() });
      } else {
        const opIds = entry.attempted ? [...entry.opIds, newId()] : entry.opIds;
        await outbox.put({ ...entry, opIds, rev: entry.rev + 1, attempted: false });
      }
    }
    await tx.done;
    this.opts.onData?.();
    await this.refreshStatus();
  }

  /** Envia pendências e busca alterações. Seguro para chamar várias vezes (uma rodada por vez). */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.round();
        } while (this.again);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async round() {
    this.setStatus({ state: 'syncing' });
    try {
      await this.push();
      await this.pull();
      await this.push(); // envia o que a mesclagem durante o pull possa ter gerado
      this.setStatus({ state: 'idle', lastSyncAt: Date.now(), message: undefined });
    } catch (e) {
      if (e instanceof RemoteError) {
        this.setStatus({ state: e.kind === 'network' ? 'offline' : e.kind === 'auth' ? 'auth' : 'error', message: e.message });
      } else {
        this.setStatus({ state: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    } finally {
      await this.refreshStatus();
    }
  }

  private async push() {
    const entries = (await this.db.getAll('outbox')).filter((e) => !e.blocked).sort((a, b) => a.queuedAt - b.queuedAt);
    for (const e of entries) await this.pushEntry(e.key);
  }

  private async pushEntry(key: string) {
    const maxLoops = this.opts.maxLoops ?? 6;
    for (let loop = 0; loop < maxLoops; loop++) {
      const entry = await this.db.get('outbox', key);
      if (!entry || entry.blocked) return;
      const rec = await this.db.get('records', key);
      if (!rec) {
        await this.db.delete('outbox', key);
        return;
      }
      // Marca como tentada ANTES de enviar: uma edição feita durante o envio ganha novo id de operação.
      if (!entry.attempted) await this.db.put('outbox', { ...entry, attempted: true });
      const opId = entry.opIds[entry.opIds.length - 1];
      const sent = { data: rec.data, deleted: rec.deleted, rev: entry.rev };

      let result: 'ok' | 'exists' | 'mismatch';
      try {
        result =
          rec.serverVersion === 0
            ? await this.remote.insert(rec.table, { id: rec.id, deleted: rec.deleted, opId, data: rec.data })
            : await this.remote.update(rec.table, { id: rec.id, baseVersion: rec.serverVersion, deleted: rec.deleted, opId, data: rec.data });
      } catch (err) {
        if (err instanceof RemoteError && err.kind === 'rejected') {
          await this.block(entry, rec, { reason: 'rejected', fields: [], message: err.message, remote: null, remoteDeleted: false, remoteVersion: rec.serverVersion });
          return;
        }
        throw err;
      }

      if (result === 'ok') {
        await this.confirm(key, rec.serverVersion === 0 ? 1 : rec.serverVersion + 1, sent);
        const after = await this.db.get('outbox', key);
        if (!after) return;
        continue; // houve edição durante o envio: envia de novo
      }

      const server = await this.remote.get(rec.table, rec.id);
      if (!server) {
        // Não existe (ou nunca existiu) no servidor: tenta inserir.
        await this.db.put('records', { ...rec, serverVersion: 0, serverData: null, serverDeleted: false });
        continue;
      }
      if (server.lastOpId && entry.opIds.includes(server.lastOpId)) {
        // Uma tentativa anterior desta mesma pendência já foi aplicada (resposta perdida).
        await this.db.put('records', { ...rec, serverVersion: server.version, serverData: server.data, serverDeleted: server.deleted });
        if (sameData(server.data, rec.data) && server.deleted === rec.deleted) {
          await this.confirm(key, server.version, sent);
          if (!(await this.db.get('outbox', key))) return;
        }
        continue;
      }
      const m = merge3(rec.serverData, rec.serverDeleted, rec.data, rec.deleted, server);
      if (!m.ok) {
        await this.block(entry, rec, m.conflict);
        return;
      }
      const next: LocalRecord = { ...rec, data: m.data, deleted: m.deleted, serverVersion: server.version, serverData: server.data, serverDeleted: server.deleted };
      await this.db.put('records', next);
      this.opts.onData?.();
      if (sameData(m.data, server.data) && m.deleted === server.deleted) {
        await this.confirm(key, server.version, { data: m.data, deleted: m.deleted, rev: entry.rev });
        if (!(await this.db.get('outbox', key))) return;
      }
    }
  }

  /** Servidor confirmou: atualiza a base e remove a pendência se não houve edição nova. */
  private async confirm(key: string, version: number, sent: { data: Data; deleted: boolean; rev: number }) {
    const tx = this.db.transaction(['records', 'outbox'], 'readwrite');
    const rec = await tx.objectStore('records').get(key);
    const entry = await tx.objectStore('outbox').get(key);
    if (rec) await tx.objectStore('records').put({ ...rec, serverVersion: version, serverData: sent.data, serverDeleted: sent.deleted });
    if (entry && entry.rev === sent.rev) await tx.objectStore('outbox').delete(key);
    await tx.done;
  }

  private async block(entry: OutboxEntry, rec: LocalRecord, c: Omit<Conflict, 'key' | 'table' | 'id' | 'at' | 'local' | 'localDeleted'> & Partial<Pick<Conflict, 'local' | 'localDeleted'>>) {
    const tx = this.db.transaction(['outbox', 'conflicts'], 'readwrite');
    await tx.objectStore('outbox').put({ ...entry, attempted: true, blocked: true });
    await tx.objectStore('conflicts').put({
      key: entry.key,
      table: entry.table,
      id: entry.id,
      at: Date.now(),
      ...c,
      local: rec.data,
      localDeleted: rec.deleted,
    });
    await tx.done;
    this.opts.onData?.();
  }

  /**
   * Resolve um conflito.
   * 'mine': mantém a versão deste aparelho e a envia sobre a versão atual do servidor.
   * 'theirs': descarta a alteração deste aparelho e adota a versão do servidor.
   */
  async resolve(key: string, choice: 'mine' | 'theirs'): Promise<void> {
    const c = await this.db.get('conflicts', key);
    const rec = await this.db.get('records', key);
    const entry = await this.db.get('outbox', key);
    if (!c || !rec) return;
    const tx = this.db.transaction(['records', 'outbox', 'conflicts'], 'readwrite');
    if (choice === 'theirs' || c.reason === 'rejected') {
      if (c.reason === 'rejected' && rec.serverVersion === 0) {
        await tx.objectStore('records').delete(key);
      } else if (c.reason === 'rejected') {
        await tx.objectStore('records').put({ ...rec, data: rec.serverData ?? rec.data, deleted: rec.serverDeleted });
      } else {
        await tx.objectStore('records').put({
          ...rec,
          data: c.remote ?? rec.data,
          deleted: c.remoteDeleted,
          serverVersion: c.remoteVersion,
          serverData: c.remote,
          serverDeleted: c.remoteDeleted,
        });
      }
      await tx.objectStore('outbox').delete(key);
    } else {
      await tx.objectStore('records').put({ ...rec, serverVersion: c.remoteVersion, serverData: c.remote, serverDeleted: c.remoteDeleted });
      const opIds = entry ? [...entry.opIds, newId()] : [newId()];
      await tx.objectStore('outbox').put({
        key,
        table: rec.table,
        id: rec.id,
        opIds,
        rev: (entry?.rev ?? 0) + 1,
        attempted: false,
        blocked: false,
        queuedAt: entry?.queuedAt ?? Date.now(),
      });
    }
    await tx.objectStore('conflicts').delete(key);
    await tx.done;
    this.opts.onData?.();
    await this.refreshStatus();
    void this.sync();
  }

  private async pull() {
    let changed = false;
    for (const table of TABLES) {
      const cursorKey = `cursor:${table}`;
      const cursor = await getMeta<string>(this.db, cursorKey);
      const since = cursor ? new Date(new Date(cursor).getTime() - PULL_OVERLAP_MS).toISOString() : null;
      const rows = await this.remote.pull(table, since);
      let maxUpdated = cursor ?? null;
      for (const row of rows) {
        if (!maxUpdated || new Date(row.updatedAt).getTime() > new Date(maxUpdated).getTime()) maxUpdated = row.updatedAt;
        if (await this.mergeServerRow(table, row)) changed = true;
      }
      if (maxUpdated && maxUpdated !== cursor) await setMeta(this.db, cursorKey, maxUpdated);
    }
    if (changed) this.opts.onData?.();
  }

  /** Aplica uma linha do servidor ao banco local. Não toca em registros com alteração local pendente. */
  private async mergeServerRow(table: TableName, row: ServerRow): Promise<boolean> {
    const key = keyOf(table, row.id);
    const tx = this.db.transaction(['records', 'outbox'], 'readwrite');
    const rec = await tx.objectStore('records').get(key);
    const pending = await tx.objectStore('outbox').get(key);
    let changed = false;
    if (!rec) {
      await tx.objectStore('records').put({
        key, table, id: row.id, data: row.data, deleted: row.deleted, serverVersion: row.version, serverData: row.data, serverDeleted: row.deleted,
      });
      changed = true;
    } else if (row.version > rec.serverVersion && !pending) {
      await tx.objectStore('records').put({ ...rec, data: row.data, deleted: row.deleted, serverVersion: row.version, serverData: row.data, serverDeleted: row.deleted });
      changed = true;
    }
    await tx.done;
    return changed;
  }

  private setStatus(p: Partial<SyncStatus>) {
    this.status = { ...this.status, ...p };
    this.opts.onStatus?.(this.status);
  }

  async refreshStatus() {
    const [pending, conflicts] = await Promise.all([this.db.count('outbox'), this.db.count('conflicts')]);
    this.setStatus({ pending, conflicts });
  }
}
