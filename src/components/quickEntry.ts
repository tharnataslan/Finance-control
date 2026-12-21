/**
 * Regras de interface do lançamento rápido (Quick Entry). Funções puras, sem efeito no motor
 * financeiro: só decidem o que o formulário mostra e como monta a entrada para `createEntry`.
 */
import { addDays, formatDate, isValidISODate } from '../lib/dates';
import type { Category, FlowKind, Transaction } from '../domain/types';
import type { NewEntryInput } from '../domain/operations';

/** Ordem usada quando ainda não há histórico suficiente (categorias padrão mais comuns). */
const COMMON: Record<FlowKind, string[]> = {
  expense: ['Alimentação', 'Transporte', 'Compras', 'Moradia', 'Lazer', 'Outros'],
  income: ['Salário', 'Renda extra', 'Reembolsos', 'Rendimentos', 'Bonificações', 'Outros'],
};

/**
 * Até `limit` categorias para os atalhos: primeiro as mais usadas nos lançamentos registrados,
 * depois as mais comuns, depois a ordem definida pelo usuário. Categorias personalizadas entram
 * normalmente (pelo uso ou pela ordem). Se `selectedId` não estiver entre elas, ocupa a última
 * posição para que a escolha feita em "Todas as categorias" continue visível.
 */
export function rankCategories(
  categories: Category[],
  transactions: Pick<Transaction, 'kind' | 'categoryId'>[],
  kind: FlowKind,
  limit = 6,
  selectedId: string | null = null,
): Category[] {
  const list = categories.filter((c) => c.kind === kind);
  const uses = new Map<string, number>();
  for (const t of transactions) if (t.kind === kind && t.categoryId) uses.set(t.categoryId, (uses.get(t.categoryId) ?? 0) + 1);
  const common = COMMON[kind];
  const rank = (c: Category) => {
    const i = common.indexOf(c.name);
    return i < 0 ? common.length : i;
  };
  const sorted = [...list].sort((a, b) => (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0) || rank(a) - rank(b) || a.sort - b.sort || a.name.localeCompare(b.name, 'pt-BR'));
  const top = sorted.slice(0, limit);
  if (selectedId && !top.some((c) => c.id === selectedId)) {
    const sel = list.find((c) => c.id === selectedId);
    if (sel) top.splice(Math.max(0, Math.min(top.length, limit) - 1), 1, sel);
  }
  return top;
}

/** Descrição gravada num lançamento novo: a digitada ou, se vazia, o nome da categoria. */
export function resolveDescription(typed: string, category: Pick<Category, 'name'> | null | undefined, kind: FlowKind): string {
  return typed.trim() || category?.name || (kind === 'income' ? 'Receita' : 'Despesa');
}

/**
 * Descrição ao editar: registros existentes não são reescritos. Só usa o nome da categoria
 * quando a pessoa apagou uma descrição que existia (evita gravar texto vazio onde havia texto).
 */
export function resolveEditDescription(typed: string, original: string, category: Pick<Category, 'name'> | null | undefined): string {
  const t = typed.trim();
  if (t || !original.trim()) return t;
  return category?.name ?? original;
}

/** Texto curto para a data no formulário (Hoje, Ontem, Amanhã ou dd/mm/aaaa). */
export function dateLabel(date: string, today: string): string {
  if (date === today) return 'Hoje';
  if (date === addDays(today, -1)) return 'Ontem';
  if (date === addDays(today, 1)) return 'Amanhã';
  return isValidISODate(date) ? formatDate(date) : date;
}

export interface QuickForm {
  kind: FlowKind;
  amountCents: number;
  description: string;
  category: Category | null;
  method: 'cash' | 'card';
  cardId: string | null;
  installments: number;
  paidInstallments: number;
  date: string;
  status: 'paid' | 'pending';
  notes: string;
  recurring: boolean;
  variable: boolean;
}

export type QuickError = 'amount' | 'category' | 'card' | 'date';
export const QUICK_ERRORS: Record<QuickError, string> = {
  amount: 'Informe o valor.',
  category: 'Escolha uma categoria.',
  card: 'Escolha o cartão.',
  date: 'Data inválida.',
};

/** Validação do formulário de lançamento novo (antes de chamar as operações financeiras). */
export function validateQuick(f: QuickForm, isValidDate: (d: string) => boolean): QuickError | null {
  if (!(f.amountCents > 0)) return 'amount';
  if (!f.category) return 'category';
  if (!isValidDate(f.date)) return 'date';
  if (f.kind === 'expense' && f.method === 'card' && !f.cardId) return 'card';
  return null;
}

/** Entrada para `createEntry` (as regras de status, cartão e parcelas continuam lá). */
export function toNewEntry(f: QuickForm, today: string): NewEntryInput {
  const isCard = f.kind === 'expense' && f.method === 'card';
  const future = f.date > today;
  return {
    kind: f.kind,
    amountCents: f.amountCents,
    description: resolveDescription(f.description, f.category, f.kind),
    categoryId: f.category?.id ?? null,
    method: isCard ? 'card' : 'cash',
    cardId: isCard ? f.cardId : null,
    installments: isCard && !f.recurring ? f.installments : 1,
    paidInstallments: isCard && !f.recurring ? f.paidInstallments : 0,
    date: f.date,
    status: future ? 'pending' : f.status,
    notes: f.notes.trim(),
    recurring: f.recurring,
    variable: f.recurring && f.variable,
  };
}

/**
 * Guarda de envio: `run` executa uma tarefa por vez. Chamadas repetidas enquanto a anterior não
 * termina são ignoradas (toques repetidos no botão de salvar). Após erro, libera nova tentativa.
 */
export function createSaveGuard() {
  let busy = false;
  return {
    get busy() {
      return busy;
    },
    async run(task: () => Promise<void>): Promise<boolean> {
      if (busy) return false;
      busy = true;
      try {
        await task();
        return true;
      } finally {
        busy = false;
      }
    },
  };
}
