/**
 * Backup manual (JSON estruturado e versionado). Não é relatório: contém todos os registros
 * para restauração completa. A restauração valida tudo antes e só substitui após confirmação.
 */
import { SETTINGS_ID, TABLES, type Recurrence, type TableName } from '../domain/types';
import { occurrenceId } from '../domain/ids';
import { virtualOccurrence } from '../domain/ledger';
import { stripVirtual } from '../domain/operations';
import { validateRecord } from '../domain/validation';
import type { Change } from '../domain/operations';
import type { LocalRecord } from '../sync/types';

export const BACKUP_FORMAT = 'finance-control-backup';
export const BACKUP_VERSION = 1;

type Sections = Record<TableName, Record<string, unknown>[]>;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  data: Sections;
  /** Registros excluídos (lápides), para que ocorrências recorrentes excluídas não reapareçam. */
  deleted: Sections;
}

const emptySections = () => Object.fromEntries(TABLES.map((t) => [t, [] as Record<string, unknown>[]])) as Sections;

export function createBackup(records: LocalRecord[], now = new Date()): BackupFile {
  const data = emptySections();
  const deleted = emptySections();
  for (const r of records) (r.deleted ? deleted : data)[r.table].push(structuredClone(r.data));
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), data, deleted };
}

/** Valida uma seção completa (todas as tabelas presentes, registros válidos e sem repetição). */
function checkSections(raw: unknown, label: string): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return `Backup incompleto: seção "${label}" ausente.`;
  for (const t of Object.keys(raw)) if (!TABLES.includes(t as TableName)) return `Seção desconhecida: ${t}.`;
  for (const t of TABLES) {
    const list = (raw as Record<string, unknown>)[t];
    if (list === undefined) return `Backup incompleto: falta a seção "${t}".`;
    if (!Array.isArray(list)) return `Seção "${t}" inválida.`;
    const ids = new Set<string>();
    for (const [i, rec] of list.entries()) {
      const errors = validateRecord(t, rec);
      if (errors.length) return `Registro ${i + 1} de "${t}" inválido (${errors.join(', ')}).`;
      const id = (rec as { id: string }).id;
      if (ids.has(id)) return `Registro duplicado em "${t}".`;
      ids.add(id);
    }
  }
  return null;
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
  if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < 1 || b.version > BACKUP_VERSION) return { ok: false, error: 'Versão de backup não suportada. Atualize o aplicativo.' };
  if (typeof b.exportedAt !== 'string' || Number.isNaN(Date.parse(b.exportedAt))) return { ok: false, error: 'Backup incompleto: data de exportação ausente.' };
  const dataError = checkSections(b.data, 'data');
  if (dataError) return { ok: false, error: dataError };
  const deleted = b.deleted;
  const deletedError = checkSections(deleted, 'deleted');
  if (deletedError) return { ok: false, error: deletedError };
  const integrityError = checkIntegrity(b.data as Sections, deleted as Sections);
  if (integrityError) return { ok: false, error: integrityError };
  const counts = Object.fromEntries(TABLES.map((t) => [t, b.data![t].length])) as Record<TableName, number>;
  return { ok: true, backup: { format: BACKUP_FORMAT, version: b.version, exportedAt: b.exportedAt, data: b.data as Sections, deleted: deleted as Sections }, counts };
}

/** Coerência entre seções: nada ativo e excluído ao mesmo tempo, sem compras sem cartão, uma só configuração. */
function checkIntegrity(data: Sections, deleted: Sections): string | null {
  for (const t of TABLES) {
    const del = new Set(deleted[t].map((r) => r.id));
    if (data[t].some((r) => del.has(r.id))) return `Registro de "${t}" aparece como ativo e excluído ao mesmo tempo.`;
  }
  if (data.settings.length > 1 || data.settings.some((r) => r.id !== SETTINGS_ID)) return 'Configurações duplicadas ou inválidas.';
  const cards = new Set(data.cards.map((r) => r.id));
  for (const t of ['transactions', 'recurrences'] as const) {
    for (const r of data[t]) {
      if (r.method === 'card' && r.kind === 'expense' && !cards.has(r.cardId as string)) return `Há lançamento no cartão sem o cartão correspondente em "${t}".`;
    }
  }
  return null;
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
  const currentByKey = new Map(current.map((r) => [r.key, r]));
  for (const t of TABLES) {
    for (const rec of backup.deleted[t]) {
      const key = `${t}:${(rec as { id: string }).id}`;
      if (keep.has(key)) continue;
      keep.add(key);
      if (currentByKey.get(key)?.deleted) continue; // já está excluído aqui
      changes.push({ table: t, record: rec as never, deleted: true });
    }
  }
  const recs = new Map((backup.data.recurrences as unknown as Recurrence[]).map((r) => [r.id, r]));
  for (const r of current) {
    if (keep.has(r.key)) continue;
    if (r.deleted) {
      // Ocorrência de recorrência excluída depois do backup: no backup ela ainda existia (virtual).
      const occ = r.table === 'transactions' ? restoredOccurrence(r.data, recs) : null;
      if (occ) changes.push({ table: 'transactions', record: occ as never });
      continue;
    }
    changes.push({ table: r.table, record: r.data as never, deleted: true });
  }
  return changes;
}

function restoredOccurrence(data: Record<string, unknown>, recs: Map<string, Recurrence>) {
  const rec = recs.get(data.recurrenceId as string);
  const m = data.occurrenceMonth as string | null;
  if (!rec || !m || m < rec.startMonth || (rec.endMonth && m > rec.endMonth)) return null;
  if (occurrenceId(rec.id, m) !== data.id) return null;
  return stripVirtual(virtualOccurrence(rec, m));
}
