import type { DataState } from '../data/store';
import { deliverFile } from './reports';
import { todayISO } from '../lib/dates';

export const BACKUP_APP = 'finance-control';
export const BACKUP_VERSION = 1;

export interface BackupFile {
  app: typeof BACKUP_APP;
  version: number;
  exported_at: string;
  household_name: string;
  categories: unknown[];
  transactions: unknown[];
  budgets: unknown[];
  budget_categories: unknown[];
  recurrences: unknown[];
  accounts: unknown[];
  account_snapshots: unknown[];
}

const strip = <T extends object>(rows: T[]) =>
  rows.map((r) => {
    const { household_id: _h, ...rest } = r as T & { household_id?: string };
    return rest;
  });

export function buildBackup(data: DataState): BackupFile {
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exported_at: new Date().toISOString(),
    household_name: data.household.name,
    categories: strip(data.categories),
    transactions: strip(data.transactions),
    budgets: strip(data.budgets),
    budget_categories: strip(data.budgetCategories),
    recurrences: strip(data.recurrences),
    accounts: strip(data.accounts),
    account_snapshots: strip(data.snapshots),
  };
}

export function downloadBackup(data: DataState, suffix = '') {
  const json = JSON.stringify(buildBackup(data), null, 1);
  return deliverFile(new Blob([json], { type: 'application/json' }), `financas-backup-${todayISO()}${suffix}.json`);
}

export type ValidateResult = { ok: true; backup: BackupFile; summary: Record<string, number> } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Valida a estrutura do arquivo antes de qualquer alteração no banco. */
export function validateBackup(text: string): ValidateResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'O arquivo não é um JSON válido.' };
  }
  const b = raw as Partial<BackupFile>;
  if (!b || b.app !== BACKUP_APP) return { ok: false, error: 'Este arquivo não é um backup do Finance Control.' };
  if (typeof b.version !== 'number' || b.version > BACKUP_VERSION) return { ok: false, error: 'Versão de backup não suportada. Atualize o app.' };
  const tables = ['categories', 'transactions', 'budgets', 'budget_categories', 'recurrences', 'accounts', 'account_snapshots'] as const;
  for (const t of tables) if (!Array.isArray(b[t])) return { ok: false, error: `Backup incompleto: falta "${t}".` };

  const cats = b.categories as { id?: string; kind?: string; name?: string }[];
  const catIds = new Set<string>();
  for (const c of cats) {
    if (!c.id || !UUID.test(c.id) || !c.name || (c.kind !== 'income' && c.kind !== 'expense')) return { ok: false, error: 'Categoria inválida no backup.' };
    catIds.add(c.id);
  }
  for (const t of b.transactions as { id?: string; amount_cents?: unknown; date?: string; kind?: string; category_id?: string | null }[]) {
    if (!t.id || !UUID.test(t.id)) return { ok: false, error: 'Lançamento sem identificador válido.' };
    if (!Number.isSafeInteger(t.amount_cents) || (t.amount_cents as number) <= 0) return { ok: false, error: `Valor inválido no lançamento de ${t.date}.` };
    if (!t.date || !DATE.test(t.date)) return { ok: false, error: 'Data inválida em um lançamento.' };
    if (!['income', 'expense', 'refund', 'transfer'].includes(t.kind ?? '')) return { ok: false, error: 'Tipo de lançamento inválido.' };
    if (t.category_id && !catIds.has(t.category_id)) return { ok: false, error: 'Lançamento aponta para categoria inexistente.' };
  }
  return {
    ok: true,
    backup: b as BackupFile,
    summary: {
      Categorias: cats.length,
      Lançamentos: b.transactions!.length,
      Orçamentos: b.budgets!.length,
      Recorrências: b.recurrences!.length,
      'Itens de patrimônio': b.accounts!.length,
    },
  };
}
