/** FINANÇAS — Quick Entry: o formulário rápido monta a entrada e grava pelas operações existentes.
 * Somente dados sintéticos (nenhuma conta real). Executar: npx vitest run tests/finance-control.quick-entry.test.ts
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createEntry, editTx, payInvoice, type Change } from '../src/domain/operations';
import { currentBalance, monthSummary, projection } from '../src/domain/finance';
import { getInvoice, purchaseInstallments } from '../src/domain/ledger';
import { validateRecord } from '../src/domain/validation';
import { isValidISODate } from '../src/lib/dates';
import { newId } from '../src/domain/ids';
import type { Category, FinanceState, Transaction } from '../src/domain/types';
import { QUICK_ERRORS, createSaveGuard, dateLabel, rankCategories, resolveDescription, resolveEditDescription, toNewEntry, validateQuick, type QuickForm } from '../src/components/quickEntry';
import { openLocalDB } from '../src/sync/localdb';
import { SyncEngine } from '../src/sync/engine';
import { FakeServer } from './fakeRemote';
import type { Data } from '../src/sync/types';
import { buildState } from '../src/app/state';
import { apply, card, cats, emptyState, ledger, tx, withInitial } from './factories';

const TODAY = '2026-12-18'; // igual a NOW das factories
const cat = (name: string, kind: 'income' | 'expense' = 'expense') => cats.find((c) => c.name === name && c.kind === kind)!;
const FOOD = cat('Alimentação');
const form = (p: Partial<QuickForm> = {}): QuickForm => ({
  kind: 'expense', amountCents: 8590, description: '', category: FOOD, method: 'cash', cardId: null, installments: 1, paidInstallments: 0,
  date: TODAY, status: 'paid', notes: '', recurring: false, variable: false, ...p,
});
/** Valida como a camada de dados faz antes de gravar (store.commit). */
function commitTo(state: FinanceState, changes: Change[]): FinanceState {
  for (const c of changes) expect(validateRecord(c.table, c.record), `${c.table}`).toEqual([]);
  return apply(state, changes);
}
const quick = (state: FinanceState, f: QuickForm) => commitTo(state, createEntry(toNewEntry(f, TODAY), TODAY));
const onlyTx = (s: FinanceState) => ({ ...s.transactions[s.transactions.length - 1], virtual: false });

describe('Quick Entry: despesas comuns', () => {
  it('despesa à vista na data atual: paga, reduz o saldo, descrição = categoria', () => {
    const s = quick(withInitial(emptyState(), 100000), form());
    const t = onlyTx(s);
    expect(t).toMatchObject({ kind: 'expense', amountCents: 8590, description: 'Alimentação', categoryId: FOOD.id, method: 'cash', status: 'paid', date: TODAY });
    expect(Number.isInteger(t.amountCents)).toBe(true);
    expect(currentBalance(ledger(s))).toBe(100000 - 8590);
  });

  it('despesa em data passada: paga e entra no saldo atual', () => {
    const s = quick(withInitial(emptyState(), 100000), form({ date: '2026-12-02' }));
    expect(onlyTx(s).status).toBe('paid');
    expect(currentBalance(ledger(s))).toBe(100000 - 8590);
  });

  it('despesa em data futura: prevista (pendente), não altera o saldo de hoje e aparece na projeção', () => {
    const s = quick(withInitial(emptyState(), 100000), form({ date: '2027-01-15', status: 'paid' }));
    expect(onlyTx(s).status).toBe('pending');
    const l = ledger(s);
    expect(currentBalance(l)).toBe(100000);
    expect(monthSummary(l, '2027-01').expenseCashPending).toBe(8590);
    expect(projection(l, 3).some((m) => m.month === '2027-01')).toBe(true);
  });

  it('sem descrição personalizada: grava o nome da categoria', () => {
    expect(resolveDescription('   ', FOOD, 'expense')).toBe('Alimentação');
    expect(toNewEntry(form(), TODAY).description).toBe('Alimentação');
  });

  it('com descrição personalizada: preserva o texto (sem espaços nas pontas)', () => {
    const s = quick(emptyState(), form({ description: '  Mercado do bairro ' }));
    expect(onlyTx(s).description).toBe('Mercado do bairro');
  });

  it('categoria personalizada: aceita, grava e usa o nome como descrição', () => {
    const custom: Category = { id: newId(), createdAt: new Date(0).toISOString(), kind: 'expense', name: 'Pet', icon: 'paw-print', color: '#3c9d6d', archived: false, budgetCents: null, sort: 50 };
    const st = emptyState();
    st.categories.push(custom);
    const s = quick(st, form({ category: custom }));
    expect(onlyTx(s)).toMatchObject({ categoryId: custom.id, description: 'Pet' });
    expect(monthSummary(ledger(s), '2026-12').byCategory.get(custom.id)).toBe(8590);
  });

  it('validação: valor, categoria (nunca escolhida automaticamente), data e cartão', () => {
    expect(validateQuick(form({ amountCents: 0 }), isValidISODate)).toBe('amount');
    expect(validateQuick(form({ category: null }), isValidISODate)).toBe('category');
    expect(validateQuick(form({ date: '2026-02-30' }), isValidISODate)).toBe('date');
    expect(validateQuick(form({ method: 'card', cardId: null }), isValidISODate)).toBe('card');
    expect(validateQuick(form({ kind: 'income', category: cat('Salário', 'income'), method: 'card', cardId: null }), isValidISODate)).toBeNull();
    expect(QUICK_ERRORS.category).toBe('Escolha uma categoria.');
  });
});

describe('Quick Entry: cartão, parcelas e recorrência (regras de fatura inalteradas)', () => {
  const base = () => {
    const k = card({ closingDay: 3, dueDay: 10 });
    const st = emptyState();
    st.cards.push(k);
    return { k, st: withInitial(st, 100000) };
  };

  it('compra no cartão à vista: vai para a fatura e não reduz o saldo', () => {
    const { k, st } = base();
    const s = quick(st, form({ method: 'card', cardId: k.id, amountCents: 12000 }));
    const t = onlyTx(s);
    expect(t).toMatchObject({ method: 'card', cardId: k.id, installments: 1, status: 'paid', description: 'Alimentação' });
    const l = ledger(s);
    const [item] = purchaseInstallments(t, k);
    expect(getInvoice(l, k.id, item.invoiceMonth).totalCents).toBe(12000);
    expect(currentBalance(l)).toBe(100000);
  });

  it('compra parcelada: mesmas faturas e parcelas que a operação direta', () => {
    const { k, st } = base();
    const f = form({ method: 'card', cardId: k.id, amountCents: 120000, installments: 6, description: 'Geladeira' });
    const viaQuick = quick(st, f);
    const direct = commitTo(st, createEntry({ ...toNewEntry(f, TODAY), description: 'Geladeira' }, TODAY));
    const items = purchaseInstallments(onlyTx(viaQuick), k);
    expect(items).toHaveLength(6);
    expect(items.reduce((a, i) => a + i.amountCents, 0)).toBe(120000);
    const lq = ledger(viaQuick), ld = ledger(direct);
    for (const i of items) expect(getInvoice(lq, k.id, i.invoiceMonth).totalCents).toBe(getInvoice(ld, k.id, i.invoiceMonth).totalCents);
  });

  it('pagamento de fatura continua igual após compra lançada pelo formulário rápido', () => {
    const { k, st } = base();
    const s1 = quick(st, form({ method: 'card', cardId: k.id, amountCents: 30000, date: '2026-12-01' }));
    const [item] = purchaseInstallments(onlyTx(s1), k);
    const inv = getInvoice(ledger(s1), k.id, item.invoiceMonth);
    const s2 = commitTo(s1, payInvoice(s1, inv, 10000, TODAY));
    const after = getInvoice(ledger(s2), k.id, item.invoiceMonth);
    expect(after.paidCents).toBe(10000);
    expect(after.openCents).toBe(20000);
  });

  it('recorrência sem descrição: usa a categoria (antes falhava na validação) e não duplica parcelas', () => {
    const { st } = base();
    const f = form({ recurring: true, installments: 5, category: cat('Assinaturas'), amountCents: 3990 });
    const entry = toNewEntry(f, TODAY);
    expect(entry.installments).toBe(1);
    const s = quick(st, f);
    expect(s.recurrences).toHaveLength(1);
    expect(s.recurrences[0].description).toBe('Assinaturas');
    // primeira ocorrência paga, próximas pendentes
    expect(onlyTx(s)).toMatchObject({ status: 'paid', recurrenceId: s.recurrences[0].id });
    expect(monthSummary(ledger(s), '2027-01').expenseCashPending).toBe(3990);
  });

  it('assinatura recorrente no cartão: só a recorrência é gravada', () => {
    const { k, st } = base();
    const s = quick(st, form({ recurring: true, method: 'card', cardId: k.id, category: cat('Assinaturas'), amountCents: 5590 }));
    expect(s.recurrences[0]).toMatchObject({ method: 'card', cardId: k.id, description: 'Assinaturas' });
    expect(s.transactions).toHaveLength(0);
  });
});

describe('Quick Entry: receita e demais tipos', () => {
  it('receita nova continua "a receber" por padrão e não entra no saldo', () => {
    const s = quick(withInitial(emptyState(), 0), form({ kind: 'income', category: cat('Salário', 'income'), amountCents: 500000, status: 'pending' }));
    expect(onlyTx(s)).toMatchObject({ kind: 'income', status: 'pending', method: 'cash', description: 'Salário' });
    expect(currentBalance(ledger(s))).toBe(0);
  });

  it('receita recebida entra no saldo; método de cartão é ignorado em receitas', () => {
    const s = quick(withInitial(emptyState(), 0), form({ kind: 'income', category: cat('Salário', 'income'), amountCents: 500000, status: 'paid', method: 'card', cardId: 'x' }));
    expect(onlyTx(s)).toMatchObject({ method: 'cash', cardId: null });
    expect(currentBalance(ledger(s))).toBe(500000);
  });

  it('estorno/reembolso (receita na categoria Reembolsos) mantém a categoria e o saldo', () => {
    const s = quick(withInitial(emptyState(), 0), form({ kind: 'income', category: cat('Reembolsos', 'income'), amountCents: 4500, status: 'paid' }));
    expect(onlyTx(s).description).toBe('Reembolsos');
    expect(currentBalance(ledger(s))).toBe(4500);
  });

  it('receita futura nunca nasce recebida', () => {
    const s = quick(emptyState(), form({ kind: 'income', category: cat('Salário', 'income'), date: '2027-01-05', status: 'paid' }));
    expect(onlyTx(s).status).toBe('pending');
  });
});

describe('Quick Entry: edição de lançamentos existentes', () => {
  it('não reescreve descrições existentes; vazio continua vazio', () => {
    expect(resolveEditDescription('Mercado', 'Mercado', FOOD)).toBe('Mercado');
    expect(resolveEditDescription('', '', FOOD)).toBe('');
    expect(resolveEditDescription('  ', 'Feira', FOOD)).toBe('Alimentação');
  });

  it('editar valor de lançamento existente mantém id e demais campos', () => {
    const original = tx({ description: '', amountCents: 1000, date: '2026-12-10' });
    const st = emptyState();
    st.transactions.push(original);
    const changes = editTx(st, { ...original, virtual: false }, { description: resolveEditDescription('', original.description, FOOD), amountCents: 1500 });
    const s = commitTo(st, changes);
    expect(s.transactions).toHaveLength(1);
    expect(s.transactions[0]).toMatchObject({ id: original.id, amountCents: 1500, description: '', createdAt: original.createdAt });
  });
});

describe('Quick Entry: duplicidade, falha e sincronização', () => {
  it('toques repetidos enquanto salva gravam uma única vez', async () => {
    const guard = createSaveGuard();
    let writes = 0;
    let release!: () => void;
    const task = () => new Promise<void>((r) => { writes++; release = r; });
    const first = guard.run(task);
    const results = await Promise.all([guard.run(task), guard.run(task), guard.run(task)]);
    expect(results).toEqual([false, false, false]);
    release();
    expect(await first).toBe(true);
    expect(writes).toBe(1);
  });

  it('falha ao salvar libera nova tentativa (dados ficam no formulário)', async () => {
    const guard = createSaveGuard();
    let attempt = 0;
    const task = async () => { attempt++; if (attempt === 1) throw new Error('rede'); };
    await expect(guard.run(task)).rejects.toThrow('rede');
    expect(guard.busy).toBe(false);
    expect(await guard.run(task)).toBe(true);
    expect(attempt).toBe(2);
  });

  it('dois celulares: lançamento rápido offline sincroniza igual no outro aparelho', async () => {
    const server = new FakeServer();
    const device = async (name: string) => {
      (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
      const db = await openLocalDB(name);
      return new SyncEngine(db, server.forUser('qe'));
    };
    const a = await device('qe-a'), b = await device('qe-b');
    const changes = createEntry(toNewEntry(form(), TODAY), TODAY);
    await a.apply(changes.map((c) => ({ table: c.table, record: c.record as unknown as Data, deleted: c.deleted })));
    await a.sync();
    await b.sync();
    const sb = buildState(await b.loadRecords());
    expect(sb.transactions).toHaveLength(1);
    expect(sb.transactions[0]).toMatchObject({ description: 'Alimentação', amountCents: 8590, status: 'paid', categoryId: FOOD.id } satisfies Partial<Transaction>);
  });
});

describe('Quick Entry: atalhos de categoria e data', () => {
  const expense = cats.filter((c) => c.kind === 'expense');

  it('sem histórico: seis categorias mais comuns, sem selecionar nenhuma', () => {
    expect(rankCategories(expense, [], 'expense').map((c) => c.name)).toEqual(['Alimentação', 'Transporte', 'Compras', 'Moradia', 'Lazer', 'Outros']);
  });

  it('com histórico: as mais usadas primeiro, inclusive personalizadas', () => {
    const pet: Category = { ...expense[0], id: newId(), name: 'Pet', sort: 40 };
    const health = cat('Saúde');
    const txs = [pet.id, pet.id, pet.id, health.id, health.id, FOOD.id].map((categoryId) => ({ kind: 'expense' as const, categoryId }));
    const top = rankCategories([...expense, pet], txs, 'expense').map((c) => c.name);
    expect(top.slice(0, 3)).toEqual(['Pet', 'Saúde', 'Alimentação']);
    expect(top).toHaveLength(6);
  });

  it('categoria escolhida em "Todas as categorias" fica visível nos atalhos', () => {
    const edu = cat('Educação');
    const top = rankCategories(expense, [], 'expense', 6, edu.id);
    expect(top).toHaveLength(6);
    expect(top[5].id).toBe(edu.id);
  });

  it('receitas usam categorias de receita', () => {
    const top = rankCategories(cats, [], 'income');
    expect(top.every((c) => c.kind === 'income')).toBe(true);
    expect(top[0].name).toBe('Salário');
  });

  it('rótulo da data', () => {
    expect(dateLabel(TODAY, TODAY)).toBe('Hoje');
    expect(dateLabel('2026-12-17', TODAY)).toBe('Ontem');
    expect(dateLabel('2026-12-19', TODAY)).toBe('Amanhã');
    expect(dateLabel('2027-01-05', TODAY)).toBe('05/01/2027');
  });
});
