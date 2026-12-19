import type { Category, FlowKind } from './types';
import { stableId } from './ids';

const EXPENSES: [string, string, string][] = [
  ['Moradia', 'home', '#4f6bed'],
  ['Alimentação', 'utensils', '#e07a2f'],
  ['Transporte', 'car', '#2f8fb3'],
  ['Saúde', 'heart-pulse', '#d64550'],
  ['Educação', 'graduation-cap', '#7a5cd6'],
  ['Lazer', 'party-popper', '#d4a017'],
  ['Compras', 'shopping-bag', '#c2569b'],
  ['Assinaturas', 'repeat', '#3c9d6d'],
  ['Cuidados pessoais', 'sparkles', '#b06f3c'],
  ['Outros', 'ellipsis', '#8a8f98'],
];

const INCOMES: [string, string, string][] = [
  ['Salário', 'briefcase', '#2e9e5b'],
  ['Renda extra', 'wallet', '#3c8dbc'],
  ['Décimo terceiro', 'gift', '#7a5cd6'],
  ['Férias', 'plane', '#2f8fb3'],
  ['Bonificações', 'trending-up', '#d4a017'],
  ['Rendimentos', 'piggy-bank', '#3c9d6d'],
  ['Reembolsos', 'undo-2', '#c2569b'],
  ['Outros', 'ellipsis', '#8a8f98'],
];

/** Categorias iniciais com ids determinísticos: se os dois celulares criarem ao mesmo tempo,
 * o resultado é o mesmo registro e não duplica. */
export function defaultCategories(createdAt = new Date(0).toISOString()): Category[] {
  const make = (kind: FlowKind, list: [string, string, string][]) =>
    list.map(([name, icon, color], i) => ({
      id: stableId(`default-category:${kind}:${name}`),
      createdAt,
      kind,
      name,
      icon,
      color,
      archived: false,
      budgetCents: null,
      sort: i,
    }));
  return [...make('expense', EXPENSES), ...make('income', INCOMES)];
}
