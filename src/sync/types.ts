import type { TableName } from '../domain/types';

export type Data = Record<string, unknown> & { id: string };

/** Registro como está no servidor (com dados já convertidos para o formato do app). */
export interface ServerRow {
  id: string;
  version: number;
  deleted: boolean;
  lastOpId: string | null;
  updatedAt: string;
  data: Data;
}

export type RemoteErrorKind = 'network' | 'auth' | 'rejected';

export class RemoteError extends Error {
  constructor(public kind: RemoteErrorKind, message: string) {
    super(message);
  }
}

/** Contrato com o servidor. Implementado pelo Supabase (produção) e por um servidor falso (testes). */
export interface Remote {
  /** Insere com version 1. 'exists' se já há registro com esse id. */
  insert(table: TableName, row: { id: string; deleted: boolean; opId: string; data: Data }): Promise<'ok' | 'exists'>;
  /** Atualiza somente se a versão no servidor for `baseVersion`; grava baseVersion + 1. */
  update(table: TableName, row: { id: string; baseVersion: number; deleted: boolean; opId: string; data: Data }): Promise<'ok' | 'mismatch'>;
  get(table: TableName, id: string): Promise<ServerRow | null>;
  /** Alterações com updatedAt >= since (todas se null), em ordem de updatedAt. */
  pull(table: TableName, since: string | null): Promise<ServerRow[]>;
}

/** Registro local (IndexedDB). */
export interface LocalRecord {
  key: string; // `${table}:${id}`
  table: TableName;
  id: string;
  data: Data;
  deleted: boolean;
  /** Última versão confirmada pelo servidor (0 = nunca enviado). */
  serverVersion: number;
  /** Conteúdo confirmado pelo servidor nessa versão (base da mesclagem de 3 vias). */
  serverData: Data | null;
  serverDeleted: boolean;
}

/** Operação pendente de envio (uma por registro, com o estado mais recente). */
export interface OutboxEntry {
  key: string;
  table: TableName;
  id: string;
  /** Todos os ids de operação usados por esta pendência (para reconhecer um reenvio já aplicado). */
  opIds: string[];
  rev: number;
  attempted: boolean;
  /** Bloqueada por conflito ou erro permanente; aguarda decisão. */
  blocked: boolean;
  queuedAt: number;
}

export interface Conflict {
  key: string;
  table: TableName;
  id: string;
  reason: 'edited' | 'deleted_remotely' | 'edited_remotely_deleted_locally' | 'rejected';
  fields: string[];
  local: Data;
  localDeleted: boolean;
  remote: Data | null;
  remoteDeleted: boolean;
  remoteVersion: number;
  message?: string;
  at: number;
}

export interface SyncStatus {
  state: 'idle' | 'syncing' | 'offline' | 'auth' | 'error';
  pending: number;
  conflicts: number;
  lastSyncAt: number | null;
  message?: string;
}
