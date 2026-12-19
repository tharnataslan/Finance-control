/** Servidor falso com a mesma semântica do Supabase + gatilhos do schema.sql (versão, last_op_id,
 * isolamento por conta), com injeção de falhas: offline, resposta perdida e sessão expirada. */
import { RemoteError, type Data, type Remote, type ServerRow } from '../src/sync/types';
import type { TableName } from '../src/domain/types';

interface Row extends ServerRow {
  userId: string;
}

export class FakeServer {
  rows = new Map<string, Row>(); // `${userId}:${table}:${id}`
  private clock = Date.parse('2026-12-18T12:00:00Z');
  calls = 0;
  tick() {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }
  forUser(userId: string): FakeRemote {
    return new FakeRemote(this, userId);
  }
  count(userId: string, table: TableName, includeDeleted = false) {
    return [...this.rows.values()].filter((r) => r.userId === userId && r.id && keyTable(this, r) === table && (includeDeleted || !r.deleted)).length;
  }
}

function keyTable(s: FakeServer, r: Row): string {
  for (const [k, v] of s.rows) if (v === r) return k.split(':')[1];
  return '';
}

export class FakeRemote implements Remote {
  offline = false;
  authExpired = false;
  /** Aplica a próxima escrita mas "perde" a resposta (simula queda de conexão). */
  loseNextResponse = false;
  constructor(private server: FakeServer, public userId: string) {}

  private check() {
    this.server.calls++;
    if (this.offline) throw new RemoteError('network', 'Failed to fetch');
    if (this.authExpired) throw new RemoteError('auth', 'JWT expired');
  }
  private k(table: string, id: string) {
    return `${this.userId}:${table}:${id}`;
  }
  private maybeLose() {
    if (this.loseNextResponse) {
      this.loseNextResponse = false;
      throw new RemoteError('network', 'connection reset');
    }
  }

  async insert(table: TableName, row: { id: string; deleted: boolean; opId: string; data: Data }) {
    this.check();
    const k = this.k(table, row.id);
    if (this.server.rows.has(k)) return 'exists' as const;
    this.server.rows.set(k, {
      userId: this.userId, id: row.id, version: 1, deleted: row.deleted, lastOpId: row.opId, updatedAt: this.server.tick(), data: structuredClone(row.data),
    });
    this.maybeLose();
    return 'ok' as const;
  }

  async update(table: TableName, row: { id: string; baseVersion: number; deleted: boolean; opId: string; data: Data }) {
    this.check();
    const k = this.k(table, row.id);
    const cur = this.server.rows.get(k);
    if (!cur || cur.version !== row.baseVersion) return 'mismatch' as const;
    this.server.rows.set(k, { ...cur, version: cur.version + 1, deleted: row.deleted, lastOpId: row.opId, updatedAt: this.server.tick(), data: structuredClone(row.data) });
    this.maybeLose();
    return 'ok' as const;
  }

  async get(table: TableName, id: string) {
    this.check();
    const r = this.server.rows.get(this.k(table, id));
    return r ? strip(r) : null;
  }

  async pull(table: TableName, since: string | null) {
    this.check();
    const prefix = `${this.userId}:${table}:`;
    return [...this.server.rows.entries()]
      .filter(([k, r]) => k.startsWith(prefix) && (!since || r.updatedAt >= since))
      .map(([, r]) => strip(r))
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  }
}

function strip(r: Row): ServerRow {
  const { userId: _u, ...rest } = r;
  return structuredClone(rest);
}
