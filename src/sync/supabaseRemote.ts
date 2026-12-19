/** Implementação do contrato Remote usando o Supabase (PostgREST). */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { TableName } from '../domain/types';
import { FIELDS } from '../domain/validation';
import { RemoteError, type Data, type Remote, type ServerRow } from './types';

const OPTIONAL_FIELDS = ['firstInvoiceMonth', 'splitFrom'];
const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

type PgError = { code?: string; message?: string; status?: number; details?: string } | null;

export function toRow(table: TableName, data: Data): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const f of FIELDS[table]) {
    // Campos acrescentados depois só são enviados quando o registro os tem.
    if (data[f] === undefined && OPTIONAL_FIELDS.includes(f)) continue;
    row[snake(f)] = data[f] ?? null;
  }
  return row;
}

export function fromRow(table: TableName, row: Record<string, unknown>): ServerRow {
  const data: Data = { id: String(row.id) };
  for (const f of FIELDS[table]) {
    let v = row[snake(f)];
    if (f === 'createdAt' && typeof v === 'string') v = new Date(v).toISOString();
    if ((v === undefined || v === null) && OPTIONAL_FIELDS.includes(f)) continue; // ausente = sem valor
    data[f] = v === undefined ? null : v;
  }
  return {
    id: String(row.id),
    version: Number(row.version),
    deleted: Boolean(row.deleted),
    lastOpId: (row.last_op_id as string | null) ?? null,
    updatedAt: String(row.updated_at),
    data,
  };
}

export function classify(error: PgError): RemoteError {
  const code = error?.code ?? '';
  const msg = `${error?.message ?? ''} ${error?.details ?? ''}`.trim();
  if (!code && /fetch|network|Load failed|timed? ?out|ECONN|abort/i.test(msg)) return new RemoteError('network', msg || 'Sem conexão');
  if (code.startsWith('PGRST30') || /JWT|token/i.test(msg) || code === '42501' || error?.status === 401) return new RemoteError('auth', msg || 'Sessão expirada');
  if (!code) return new RemoteError('network', msg || 'Falha de comunicação');
  if (code.startsWith('5') || code === '57014' || code === '40001' || code === '40P01') return new RemoteError('network', msg);
  return new RemoteError('rejected', `${code}: ${msg}`);
}

const PAGE = 1000;

export class SupabaseRemote implements Remote {
  constructor(private client: SupabaseClient) {}

  async insert(table: TableName, row: { id: string; deleted: boolean; opId: string; data: Data }) {
    const { error } = await this.client.from(table).insert({ ...toRow(table, row.data), version: 1, deleted: row.deleted, last_op_id: row.opId });
    if (!error) return 'ok' as const;
    if (error.code === '23505') return 'exists' as const;
    throw classify(error);
  }

  async update(table: TableName, row: { id: string; baseVersion: number; deleted: boolean; opId: string; data: Data }) {
    const values = toRow(table, row.data);
    delete values.id;
    delete values.created_at;
    const { data, error } = await this.client
      .from(table)
      .update({ ...values, version: row.baseVersion + 1, deleted: row.deleted, last_op_id: row.opId })
      .eq('id', row.id)
      .eq('version', row.baseVersion)
      .select('id');
    if (error) {
      if (error.code === '40001') return 'mismatch' as const;
      throw classify(error);
    }
    return data && data.length > 0 ? ('ok' as const) : ('mismatch' as const);
  }

  async get(table: TableName, id: string) {
    const { data, error } = await this.client.from(table).select('*').eq('id', id).maybeSingle();
    if (error) throw classify(error);
    return data ? fromRow(table, data) : null;
  }

  async pull(table: TableName, since: string | null) {
    // Paginação por data de alteração: cada página recomeça a partir do updated_at da última
    // linha recebida. Dentro de um mesmo updated_at, a página seguinte repete a última linha da
    // anterior: se ela não estiver na mesma posição, alguma linha mudou durante a leitura e o
    // grupo é lido de novo desde o início. Assim nenhuma linha é pulada. Repetições são
    // descartadas pelo id.
    const out = new Map<string, ServerRow>();
    let cursor = since;
    let from = 0;
    let lastId: string | null = null;
    for (;;) {
      const overlap = from > 0 ? 1 : 0;
      let q = this.client.from(table).select('*').order('updated_at', { ascending: true }).order('id').range(from - overlap, from + PAGE - 1);
      if (cursor) q = q.gte('updated_at', cursor);
      const { data, error } = await q;
      if (error) throw classify(error);
      const rows = (data ?? []) as Record<string, unknown>[];
      if (overlap && String(rows[0]?.id) !== lastId) {
        from = 0; // houve deslocamento: relê o grupo
        continue;
      }
      for (const r of rows.slice(overlap)) {
        const row = fromRow(table, r);
        out.delete(row.id);
        out.set(row.id, row);
      }
      if (rows.length - overlap < PAGE) break;
      const last = rows[rows.length - 1];
      lastId = String(last.id);
      if (last.updated_at !== cursor) {
        cursor = last.updated_at as string;
        from = 0;
      } else {
        from += PAGE; // página inteira com o mesmo updated_at: avança dentro dele
      }
    }
    return [...out.values()];
  }
}
