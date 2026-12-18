/**
 * Backup manual (JSON estruturado e versionado). Não é relatório: contém todos os registros
 * para restauração completa. A restauração valida tudo antes e só substitui após confirmação.
 */
import { TABLES, type TableName } from '../domain/types';
import { validateRecord } from '../domain/validation';
import type { Change } from '../domain/operations';
import type { LocalRecord } from '../sync/types';

export const BACKUP_FORMAT = 'finance-control-backup';
export const BACKUP_VERSION = 1;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  data: Record<TableName, Record<string, unknown>[]>;
}

export function createBackup(records: LocalRecord[], now = new Date()): BackupFile {
  const data = Object.fromEntries(TABLES.map((t) => [t, [] as Record<string, unknown>[]])) as BackupFile['data'];
  for (const r of records) if (!r.deleted) data[r.table].push(structuredClone(r.data));
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), data };
}

export type ParseResult = { ok: true; backup: BackupFile; counts: Record<TableName, number> } | { ok: false; error: string };

export function parseBackup(text: string): ParseResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: 'O arquivo não é um JSON válido.' };
  }
  const b = json as Partial<BackupFile>;
  if (!b || b.format !== BACKUP_FORMAT) return { ok: false, error: 'Este arquivo não é um backup do Finance Control.' };
  if (typeof b.version !== 'number' || b.version > BACKUP_VERSION) return { ok: false, error: 'Versão de backup não suportada. Atualize o aplicativo.' };
  if (!b.data || typeof b.data !== 'object') return { ok: false, error: 'Backup sem dados.' };
  const counts = {} as Record<TableName, number>;
  for (const t of TABLES) {
    const list = (b.data as Record<string, unknown>)[t] ?? [];
    if (!Array.isArray(list)) return { ok: false, error: `Seção "${t}" inválida.` };
    const ids = new Set<string>();
    for (const [i, rec] of list.entries()) {
      const errors = validateRecord(t, rec);
      if (errors.length) return { ok: false, error: `Registro ${i + 1} de "${t}" inválido (${errors.join(', ')}).` };
      const id = (rec as { id: string }).id;
      if (ids.has(id)) return { ok: false, error: `Registro duplicado em "${t}".` };
      ids.add(id);
    }
    counts[t] = list.length;
  }
  for (const t of Object.keys(b.data)) if (!TABLES.includes(t as TableName)) return { ok: false, error: `Seção desconhecida: ${t}.` };
  return { ok: true, backup: { ...(b as BackupFile), data: Object.fromEntries(TABLES.map((t) => [t, (b.data as Record<string, unknown[]>)[t] ?? []])) as BackupFile['data'] }, counts };
}

/** Mudanças para que os dados fiquem exatamente iguais ao backup (sincronizadas como edições normais). */
export function restoreChanges(backup: BackupFile, current: LocalRecord[]): Change[] {
  const changes: Change[] = [];
  const keep = new Set<string>();
  for (const t of TABLES) {
    for (const rec of backup.data[t]) {
      keep.add(`${t}:${(rec as { id: string }).id}`);
      changes.push({ table: t, record: rec as never });
    }
  }
  for (const r of current) {
    if (r.deleted || keep.has(r.key)) continue;
    changes.push({ table: r.table, record: r.data as never, deleted: true });
  }
  return changes;
}
