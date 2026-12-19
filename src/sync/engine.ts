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
/**
 * Campos que acumulam valores (ex.: total pago num pagamento de fatura): quando os dois lados
 * mudaram, as duas diferenças são somadas em vez de uma substituir a outra.
 */
export const ADDITIVE_FIELDS: Partial<Record<TableName, string[]>> = { invoice_payments: ['amountCents'] };

export function merge3(base: Data | null, baseDeleted: boolean, local: Data, localDeleted: boolean, remote: ServerRow, additive: string[] = []): MergeResult {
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
    const b = base ? base[k] : undefined;
    if (additive.includes(k) && typeof l === 'number' && typeof r === 'number' && typeof b === 'number' && l !== b && r !== b) {
      merged[k] = r + (l - b); // os dois aparelhos somaram valores: mantém as duas somas
      continue;
    }
    if (sameValue(l, r)) continue;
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
    const tx = this.db.transaction(['records', 'outbox', 'conflicts'], 'readwrite');
    const records = tx.objectStore('records');
    const outbox = tx.objectStore('outbox');
    const conflicts = tx.objectStore('conflicts');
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
        if (entry.blocked) {
          // O conflito exibido passa a mostrar a versão local mais recente.
          const c = await conflicts.get(key);
          if (c) await conflicts.put({ ...c, local: rec.data, localDeleted: rec.deleted });
        }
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
      if (!(await this.db.get('records', key))) {
        await this.db.delete('outbox', key);
        return;
      }
      // Marca como tentada ANTES de enviar: uma edição feita durante o envio ganha novo id de operação.
      // Leitura e gravação na mesma transação, para não desfazer uma edição feita nesse intervalo.
      const marked = await this.markAttempted(key);
      if (!marked) return;
      const { entry: current, rec: sentRec } = marked;
      const opId = current.opIds[current.opIds.length - 1];
      const sent = { data: sentRec.data, deleted: sentRec.deleted, rev: current.rev };

      let result: 'ok' | 'exists' | 'mismatch';
      try {
        result =
          sentRec.serverVersion === 0
            ? await this.remote.insert(sentRec.table, { id: sentRec.id, deleted: sentRec.deleted, opId, data: sentRec.data })
            : await this.remote.update(sentRec.table, { id: sentRec.id, baseVersion: sentRec.serverVersion, deleted: sentRec.deleted, opId, data: sentRec.data });
      } catch (err) {
        if (err instanceof RemoteError && err.kind === 'rejected') {
          await this.block(key, { reason: 'rejected', fields: [], message: err.message, remote: null, remoteDeleted: false, remoteVersion: sentRec.serverVersion });
          return;
        }
        throw err;
      }

      if (result === 'ok') {
        await this.confirm(key, sentRec.serverVersion === 0 ? 1 : sentRec.serverVersion + 1, sent);
        const after = await this.db.get('outbox', key);
        if (!after) return;
        continue; // houve edição durante o envio: envia de novo
      }

      const server = await this.remote.get(sentRec.table, sentRec.id);
      if (!server) {
        // Não existe (ou nunca existiu) no servidor: tenta inserir. Só os campos do servidor mudam.
        await this.setServerState(key, 0, null, false);
        continue;
      }
      if (server.lastOpId && current.opIds.includes(server.lastOpId)) {
        // Uma tentativa anterior desta mesma pendência já foi aplicada (resposta perdida).
        await this.setServerState(key, server.version, server.data, server.deleted);
        if (sameData(server.data, sentRec.data) && server.deleted === sentRec.deleted) {
          await this.confirm(key, server.version, sent);
          if (!(await this.db.get('outbox', key))) return;
        }
        continue;
      }
      const m = merge3(sentRec.serverData, sentRec.serverDeleted, sentRec.data, sentRec.deleted, server, ADDITIVE_FIELDS[sentRec.table]);
      if (!m.ok) {
        // Se houve edição local enquanto consultávamos o servidor, refaz a análise com ela.
        if (!(await this.unchanged(key, sentRec))) continue;
        await this.block(key, m.conflict);
        return;
      }
      // Grava a mesclagem somente se o registro não foi editado nesse meio tempo (senão, refaz).
      if (!(await this.writeMerge(key, sentRec, m.data, m.deleted, server))) continue;
      this.opts.onData?.();
      if (sameData(m.data, server.data) && m.deleted === server.deleted) {
        await this.confirm(key, server.version, { data: m.data, deleted: m.deleted, rev: sent.rev });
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

  private async block(key: string, c: Omit<Conflict, 'key' | 'table' | 'id' | 'at' | 'local' | 'localDeleted'> & Partial<Pick<Conflict, 'local' | 'localDeleted'>>) {
    const tx = this.db.transaction(['records', 'outbox', 'conflicts'], 'readwrite');
    const entry = await tx.objectStore('outbox').get(key);
    const rec = await tx.objectStore('records').get(key);
    if (entry && rec) {
      await tx.objectStore('outbox').put({ ...entry, attempted: true, blocked: true });
      await tx.objectStore('conflicts').put({
        key,
        table: entry.table,
        id: entry.id,
        at: Date.now(),
        ...c,
        local: rec.data,
        localDeleted: rec.deleted,
      });
    }
    await tx.done;
    this.opts.onData?.();
  }

  /** Marca a pendência como tentada de forma atômica e devolve o estado que será enviado. */
  private async markAttempted(key: string): Promise<{ entry: OutboxEntry; rec: LocalRecord } | null> {
    const tx = this.db.transaction(['records', 'outbox'], 'readwrite');
    const entry = await tx.objectStore('outbox').get(key);
    const rec = await tx.objectStore('records').get(key);
    let out: { entry: OutboxEntry; rec: LocalRecord } | null = null;
    if (entry && rec && !entry.blocked) {
      const marked = entry.attempted ? entry : { ...entry, attempted: true };
      if (!entry.attempted) await tx.objectStore('outbox').put(marked);
      out = { entry: marked, rec };
    }
    await tx.done;
    return out;
  }

  /** Atualiza só o que se sabe do servidor, preservando os dados locais atuais. */
  private async setServerState(key: string, version: number, data: Data | null, deleted: boolean) {
    const tx = this.db.transaction('records', 'readwrite');
    const rec = await tx.store.get(key);
    if (rec) await tx.store.put({ ...rec, serverVersion: version, serverData: data, serverDeleted: deleted });
    await tx.done;
  }

  private async unchanged(key: string, seen: LocalRecord): Promise<boolean> {
    const rec = await this.db.get('records', key);
    return !!rec && rec.deleted === seen.deleted && sameData(rec.data, seen.data);
  }

  /** Grava o resultado da mesclagem se os dados locais ainda forem os usados nela. */
  private async writeMerge(key: string, seen: LocalRecord, data: Data, deleted: boolean, server: ServerRow): Promise<boolean> {
    const tx = this.db.transaction('records', 'readwrite');
    const rec = await tx.store.get(key);
    const ok = !!rec && rec.deleted === seen.deleted && sameData(rec.data, seen.data);
    if (ok) await tx.store.put({ ...rec!, data, deleted, serverVersion: server.version, serverData: server.data, serverDeleted: server.deleted });
    await tx.done;
    return ok;
  }

  /**
   * Resolve um conflito.
   * 'mine': mantém a versão deste aparelho e a envia sobre a versão atual do servidor.
   * 'theirs': descarta a alteração deste aparelho e adota a versão do servidor.
   */
  async resolve(key: string, choice: 'mine' | 'theirs'): Promise<void> {
    // Verificação rápida, fora da transação, de que ainda há o que resolver.
    const [c0, rec0] = [await this.db.get('conflicts', key), await this.db.get('records', key), await this.db.get('outbox', key)];
    if (!c0 || !rec0) return;
    // Lê de novo dentro da transação: uma edição feita depois da leitura acima não pode ser
    // sobrescrita pela versão antiga.
    const tx = this.db.transaction(['records', 'outbox', 'conflicts'], 'readwrite');
    const c = await tx.objectStore('conflicts').get(key);
    const rec = await tx.objectStore('records').get(key);
    const entry = await tx.objectStore('outbox').get(key);
    if (!c || !rec) {
      await tx.done;
      return;
    }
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
