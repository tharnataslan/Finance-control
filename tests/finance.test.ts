import { describe, expect, it } from 'vitest';
import { invoiceMonthFor, invoiceClosingDate, invoiceDueDate, splitInstallments } from '../src/domain/cards';
import {
  alerts, balanceAt, budget, cardSummary, categoryDistribution, compareWithPrevious, currentBalance, forecastClosing,
  goalProgress, investedAt, monthSummary, projection, simulatePurchase, upcomingBills, wealthEvolution, wealthSummary,
} from '../src/domain/finance';
import { getInvoice } from '../src/domain/ledger';
import { occurrenceId } from '../src/domain/ids';
import {
  adjustBalance, confirmTx, deleteTx, editTx, endInstallmentsFrom, endRecurrence, payInvoice, undoInvoicePayment,
} from '../src/domain/operations';
import { validateRecord } from '../src/domain/validation';
import { apply, card, createEntry, emptyState, entry, FOOD, HOME, ledger, rec, SALARY, tx, withInitial } from './factories';
import type { Goal, Investment } from '../src/domain/types';

describe('saldo inicial e lançamentos à vista', () => {
  it('começa zerado sem dados', () => {
    const l = ledger(emptyState());
    expect(currentBalance(l)).toBe(0);
    const s = monthSummary(l, '2026-12');
    expect(s.incomeTotal).toBe(0);
    expect(s.expenseTotal).toBe(0);
    expect(s.savingsRate).toBeNull();
    expect(s.committedRate).toBeNull();
    expect(projection(l).every((p) => p.closing === 0)).toBe(true);
    expect(alerts(l)).toEqual([]);
  });

  it('saldo inicial entra no saldo mas não é receita do mês', () => {
    const l = ledger(withInitial(emptyState(), 100000));
    expect(currentBalance(l)).toBe(100000);
    expect(monthSummary(l, '2026-12').incomeTotal).toBe(0);
  });

  it('receita recebida aumenta o saldo; pendente não', () => {
    const s = withInitial(emptyState(), 0);
    s.transactions.push(tx({ kind: 'income', amountCents: 500000, categoryId: SALARY, status: 'paid' }));
    s.transactions.push(tx({ kind: 'income', amountCents: 100000, categoryId: SALARY, status: 'pending', date: '2026-12-20' }));
    const l = ledger(s);
    expect(currentBalance(l)).toBe(500000);
    const m = monthSummary(l, '2026-12');
    expect(m.incomeReceived).toBe(500000);
    expect(m.incomePending).toBe(100000);
    expect(m.incomeTotal).toBe(600000);
  });

  it('despesa à vista paga reduz o saldo; pendente só entra na previsão', () => {
    const s = withInitial(emptyState(), 100000);
    s.transactions.push(tx({ amountCents: 3000, status: 'paid' }));
    s.transactions.push(tx({ amountCents: 7000, status: 'pending', date: '2026-12-28' }));
    const l = ledger(s);
    expect(currentBalance(l)).toBe(97000);
    expect(forecastClosing(l, '2026-12')).toBe(90000);
    expect(monthSummary(l, '2026-12').expenseTotal).toBe(10000);
  });

  it('confirmar pagamento corrige o valor efetivo', () => {
    let s = withInitial(emptyState(), 100000);
    const pending = tx({ amountCents: 7000, status: 'pending' });
    s.transactions.push(pending);
    const eff = ledger(s).txs.find((t) => t.id === pending.id)!;
    s = apply(s, confirmTx(eff, 7350, '2026-12-18'));
    expect(currentBalance(ledger(s))).toBe(100000 - 7350);
    expect(s.transactions.filter((t) => t.id === pending.id)).toHaveLength(1);
  });

  it('ajuste de saldo altera o saldo e não é receita/despesa', () => {
    let s = withInitial(emptyState(), 100000);
    s = apply(s, adjustBalance(100000, 95000, '2026-12-18'));
    const l = ledger(s);
    expect(currentBalance(l)).toBe(95000);
    expect(monthSummary(l, '2026-12').expenseTotal).toBe(0);
    expect(monthSummary(l, '2026-12').incomeTotal).toBe(0);
    expect(adjustBalance(5, 5, '2026-12-18')).toEqual([]);
  });

  it('formulário rápido: à vista padrão pago; receita pendente', () => {
    let s = withInitial(emptyState(), 0);
    s = apply(s, createEntry(entry({ amountCents: 2590 })));
    s = apply(s, createEntry(entry({ kind: 'income', amountCents: 10000, categoryId: SALARY, status: 'pending' })));
    const l = ledger(s);
    expect(currentBalance(l)).toBe(-2590);
    expect(monthSummary(l, '2026-12').incomePending).toBe(10000);
  });
});

describe('recorrências', () => {
  it('gera ocorrências futuras pendentes sem afetar o saldo real', () => {
    const s = withInitial(emptyState(), 1000000);
    s.recurrences.push(rec({ amountCents: 200000, day: 5, startMonth: '2026-12' }));
    const l = ledger(s);
    expect(currentBalance(l)).toBe(1000000);
    const dec = l.txs.filter((t) => t.recurrenceId && t.date.startsWith('2026-12'));
    expect(dec).toHaveLength(1);
    expect(dec[0].virtual).toBe(true);
    expect(dec[0].status).toBe('pending');
    expect(l.txs.filter((t) => t.date.startsWith('2027-06'))).toHaveLength(1);
    const p = projection(l, 3);
    expect(p.map((x) => x.closing)).toEqual([800000, 600000, 400000]);
  });

  it('receita recorrente pendente entra na projeção e só aumenta o saldo ao confirmar', () => {
    let s = withInitial(emptyState(), 0);
    const r = rec({ kind: 'income', amountCents: 800000, categoryId: SALARY, day: 15, variable: true });
    s.recurrences.push(r);
    expect(currentBalance(ledger(s))).toBe(0);
    expect(forecastClosing(ledger(s), '2026-12')).toBe(800000);
    const occ = ledger(s).txs.find((t) => t.recurrenceId === r.id && t.date === '2026-12-15')!;
    s = apply(s, confirmTx(occ, 812345, '2026-12-15'));
    const l = ledger(s);
    expect(currentBalance(l)).toBe(812345);
    expect(forecastClosing(l, '2026-12')).toBe(812345);
    expect(forecastClosing(l, '2027-01')).toBe(812345 + 800000);
  });

  it('não duplica: ocorrência confirmada substitui a virtual (id determinístico)', () => {
    let s = emptyState();
    const r = rec({});
    s.recurrences.push(r);
    const occ = ledger(s).txs.find((t) => t.recurrenceId === r.id && t.date.startsWith('2026-12'))!;
    expect(occ.id).toBe(occurrenceId(r.id, '2026-12'));
    s = apply(s, confirmTx(occ, 200000, '2026-12-05'));
    s = apply(s, confirmTx({ ...occ, virtual: false }, 200000, '2026-12-05')); // confirmado de novo (outro celular)
    const dec = ledger(s).txs.filter((t) => t.recurrenceId === r.id && t.date.startsWith('2026-12'));
    expect(dec).toHaveLength(1);
    expect(dec[0].virtual).toBe(false);
    // ids determinísticos: dois celulares geram o mesmo id para a mesma ocorrência
    expect(occurrenceId(r.id, '2027-01')).toBe(occurrenceId(r.id, '2027-01'));
  });

  it('criar despesa recorrente paga materializa só o primeiro mês', () => {
    const s = apply(withInitial(emptyState(), 500000), createEntry(entry({ amountCents: 5000, recurring: true, date: '2026-12-10' })));
    const l = ledger(s);
    expect(currentBalance(l)).toBe(495000);
    const occ = l.txs.filter((t) => t.recurrenceId);
    expect(occ[0].status).toBe('paid');
    expect(occ[1].virtual).toBe(true);
    expect(occ[1].date).toBe('2027-01-10');
  });

  it('excluir somente esta ocorrência não a faz reaparecer', () => {
    let s = emptyState();
    const r = rec({});
    s.recurrences.push(r);
    const occ = ledger(s).txs.find((t) => t.recurrenceId === r.id && t.date.startsWith('2027-01'))!;
    s = apply(s, deleteTx(s, occ, 'one'));
    const l = ledger(s);
    expect(l.txs.some((t) => t.id === occ.id)).toBe(false);
    expect(l.txs.some((t) => t.recurrenceId === r.id && t.date.startsWith('2027-02'))).toBe(true);
  });

  it('editar esta e as próximas divide a recorrência e preserva as pagas', () => {
    let s = emptyState();
    const r = rec({ startMonth: '2026-10', amountCents: 10000 });
    s.recurrences.push(r);
    const oct = ledger(s).txs.find((t) => t.recurrenceId === r.id && t.date.startsWith('2026-10'))!;
    s = apply(s, confirmTx(oct, 10000, '2026-10-05'));
    const jan = ledger(s).txs.find((t) => t.recurrenceId === r.id && t.date.startsWith('2027-01'))!;
    s = apply(s, editTx(s, jan, { amountCents: 12000 }, 'future'));
    const l = ledger(s);
    const amounts = (m: string) => l.txs.filter((t) => t.kind === 'expense' && t.date.startsWith(m)).map((t) => t.amountCents);
    expect(amounts('2026-10')).toEqual([10000]);
    expect(amounts('2026-12')).toEqual([10000]);
    expect(amounts('2027-01')).toEqual([12000]);
    expect(amounts('2027-05')).toEqual([12000]);
  });

  it('editar somente esta altera só uma ocorrência', () => {
    let s = emptyState();
    const r = rec({ amountCents: 10000 });
    s.recurrences.push(r);
    const jan = ledger(s).txs.find((t) => t.recurrenceId === r.id && t.date.startsWith('2027-01'))!;
    s = apply(s, editTx(s, jan, { amountCents: 15000 }, 'one'));
    const l = ledger(s);
    expect(l.txs.filter((t) => t.date.startsWith('2027-01')).map((t) => t.amountCents)).toEqual([15000]);
    expect(l.txs.filter((t) => t.date.startsWith('2027-02')).map((t) => t.amountCents)).toEqual([10000]);
  });

  it('excluir esta e as próximas encerra a recorrência mantendo o histórico pago', () => {
    let s = emptyState();
    const r = rec({ startMonth: '2026-11' });
    s.recurrences.push(r);
    const nov = ledger(s).txs.find((t) => t.recurrenceId === r.id && t.date.startsWith('2026-11'))!;
    s = apply(s, confirmTx(nov, 200000, '2026-11-05'));
    const jan = ledger(s).txs.find((t) => t.recurrenceId === r.id && t.date.startsWith('2027-01'))!;
    s = apply(s, deleteTx(s, jan, 'future'));
    const l = ledger(s);
    expect(l.txs.filter((t) => t.recurrenceId).map((t) => t.date.slice(0, 7))).toEqual(['2026-11', '2026-12']);
    s = apply(s, endRecurrence(s, s.recurrences[0], '2026-11'));
    expect(ledger(s).txs.filter((t) => t.recurrenceId).map((t) => t.status)).toEqual(['paid']);
  });

  it('dia 31 vira o último dia do mês', () => {
    const s = emptyState();
    s.recurrences.push(rec({ day: 31, startMonth: '2027-02', endMonth: '2027-02' }));
    expect(ledger(s).txs[0].date).toBe('2027-02-28');
  });
});

describe('cartão de crédito', () => {
  const c = card({ closingDay: 3, dueDay: 10 });

  it('determina a fatura pela data de fechamento', () => {
    expect(invoiceMonthFor('2026-12-02', c)).toBe('2026-12');
    expect(invoiceMonthFor('2026-12-03', c)).toBe('2027-01'); // no dia do fechamento já vai para a próxima
    expect(invoiceMonthFor('2026-12-31', c)).toBe('2027-01');
    const late = { closingDay: 25, dueDay: 5 };
    expect(invoiceMonthFor('2026-12-24', late)).toBe('2027-01');
    expect(invoiceMonthFor('2026-12-25', late)).toBe('2027-02');
    expect(invoiceClosingDate('2027-01', late)).toBe('2026-12-25');
    expect(invoiceDueDate('2027-01', late)).toBe('2027-01-05');
    expect(invoiceMonthFor('2027-02-28', { closingDay: 31, dueDay: 8 })).toBe('2027-04');
    expect(invoiceMonthFor('2027-02-27', { closingDay: 31, dueDay: 8 })).toBe('2027-03');
  });

  it('parcelas somam exatamente o total', () => {
    expect(splitInstallments(120000, 6)).toEqual([20000, 20000, 20000, 20000, 20000, 20000]);
    expect(splitInstallments(10000, 3)).toEqual([3334, 3333, 3333]);
    for (const [t, n] of [[1, 12], [99999, 7], [12345678, 11]]) {
      const parts = splitInstallments(t, n);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(t);
      expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(n);
    }
    expect(() => splitInstallments(100, 0)).toThrow();
  });

  it('compra parcelada: cada parcela no mês da fatura, sem contar o total', () => {
    const s = withInitial(emptyState(), 100000);
    s.cards.push(c);
    s.transactions.push(tx({ method: 'card', cardId: c.id, amountCents: 120000, installments: 6, date: '2026-12-15' }));
    const l = ledger(s);
    expect(currentBalance(l)).toBe(100000); // compra no crédito não reduz o saldo
    expect(monthSummary(l, '2026-12').expenseTotal).toBe(0);
    for (const m of ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06']) {
      expect(monthSummary(l, m).expenseCard).toBe(20000);
    }
    expect(monthSummary(l, '2027-07').expenseCard).toBe(0);
    const total = ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06'].reduce((a, m) => a + monthSummary(l, m).expenseTotal, 0);
    expect(total).toBe(120000);
  });

  it('pagamento da fatura reduz o saldo sem gerar segunda despesa', () => {
    let s = withInitial(emptyState(), 100000);
    s.cards.push(c);
    s.transactions.push(tx({ method: 'card', cardId: c.id, amountCents: 30000, date: '2026-12-01' })); // fatura 2026-12
    let l = ledger(s);
    const inv = getInvoice(l, c.id, '2026-12');
    expect(inv.totalCents).toBe(30000);
    expect(inv.status).toBe('overdue'); // venceu dia 10, hoje 18
    expect(forecastClosing(l, '2026-12')).toBe(70000);
    s = apply(s, payInvoice(s, inv, 30000, '2026-12-18'));
    l = ledger(s);
    expect(currentBalance(l)).toBe(70000);
    expect(monthSummary(l, '2026-12').expenseTotal).toBe(30000); // só a parcela, não a fatura
    expect(getInvoice(l, c.id, '2026-12').status).toBe('paid');
    expect(forecastClosing(l, '2026-12')).toBe(70000); // não conta de novo
    s = apply(s, undoInvoicePayment(s, getInvoice(l, c.id, '2026-12')));
    expect(currentBalance(ledger(s))).toBe(100000);
  });

  it('pagamento parcial deixa o restante em aberto; pagar de novo soma no mesmo registro', () => {
    let s = withInitial(emptyState(), 100000);
    s.cards.push(c);
    s.transactions.push(tx({ method: 'card', cardId: c.id, amountCents: 30000, date: '2026-12-01' }));
    s = apply(s, payInvoice(s, getInvoice(ledger(s), c.id, '2026-12'), 10000, '2026-12-18'));
    expect(getInvoice(ledger(s), c.id, '2026-12').openCents).toBe(20000);
    s = apply(s, payInvoice(s, getInvoice(ledger(s), c.id, '2026-12'), 20000, '2026-12-18'));
    expect(s.invoicePayments).toHaveLength(1);
    expect(getInvoice(ledger(s), c.id, '2026-12').status).toBe('paid');
    expect(currentBalance(ledger(s))).toBe(70000);
  });

  it('limite comprometido, disponível e parcelas futuras', () => {
    const s = emptyState();
    s.cards.push(c);
    s.transactions.push(tx({ method: 'card', cardId: c.id, amountCents: 120000, installments: 6, date: '2026-12-15' }));
    s.transactions.push(tx({ method: 'card', cardId: c.id, amountCents: 5000, date: '2026-12-16' }));
    const sum = cardSummary(ledger(s), c);
    expect(sum.current.month).toBe('2027-01');
    expect(sum.current.totalCents).toBe(25000);
    expect(sum.committedCents).toBe(125000);
    expect(sum.availableCents).toBe(500000 - 125000);
    expect(sum.activeInstallmentPurchases).toHaveLength(1);
    expect(sum.activeInstallmentPurchases[0].remaining).toBe(6);
    expect(sum.activeInstallmentPurchases[0].lastMonth).toBe('2027-06');
    expect(sum.installmentCommitmentsCents).toBe(120000);
    expect(sum.futureInvoices.map((i) => i.month)).toEqual(['2027-02', '2027-03', '2027-04', '2027-05', '2027-06']);
  });

  it('parcelas preexistentes já quitadas não entram', () => {
    const s = emptyState();
    s.cards.push(c);
    s.transactions.push(tx({ method: 'card', cardId: c.id, amountCents: 100000, installments: 10, paidInstallments: 4, date: '2026-08-20' }));
    const l = ledger(s);
    expect(l.cardItems).toHaveLength(6);
    expect(l.cardItems[0].installment).toBe(5);
    expect(cardSummary(l, c).committedCents).toBe(60000);
  });

  it('encerrar parcelas a partir de uma fatura', () => {
    let s = emptyState();
    s.cards.push(c);
    const p = tx({ method: 'card', cardId: c.id, amountCents: 60000, installments: 6, date: '2026-12-15' });
    s.transactions.push(p);
    s = apply(s, endInstallmentsFrom({ ...p, virtual: false }, 3));
    expect(ledger(s).cardItems.map((i) => i.installment)).toEqual([1, 2]);
    s = apply(s, endInstallmentsFrom({ ...s.transactions[0], virtual: false }, 1));
    expect(s.transactions).toHaveLength(0);
  });

  it('simulação não altera os dados', () => {
    const s = emptyState();
    s.cards.push(c);
    const l = ledger(s);
    const before = JSON.stringify(s.transactions);
    const sim = simulatePurchase(l, c, 100000, 3, '2026-12-18');
    expect(sim.installments.map((i) => i.amountCents)).toEqual([33334, 33333, 33333]);
    expect(sim.installments[0].month).toBe('2027-01');
    expect(sim.availableAfter).toBe(400000);
    expect(JSON.stringify(s.transactions)).toBe(before);
  });

  it('assinatura recorrente no cartão entra nas faturas futuras', () => {
    const s = emptyState();
    s.cards.push(c);
    s.recurrences.push(rec({ method: 'card', cardId: c.id, amountCents: 3990, day: 20, description: 'Streaming' }));
    const l = ledger(s);
    expect(getInvoice(l, c.id, '2027-01').totalCents).toBe(3990);
    expect(getInvoice(l, c.id, '2027-02').totalCents).toBe(3990);
    expect(currentBalance(l)).toBe(0);
  });
});

describe('orçamento', () => {
  it('geral e por categoria são independentes e incluem parcelas', () => {
    const s = withInitial(emptyState(), 0, 100000);
    s.categories = s.categories.map((c) => (c.id === FOOD ? { ...c, budgetCents: 50000 } : c.id === HOME ? { ...c, budgetCents: 10000 } : c));
    const c = card({ closingDay: 3, dueDay: 10 });
    s.cards.push(c);
    s.transactions.push(tx({ categoryId: FOOD, amountCents: 42000 }));
    s.transactions.push(tx({ categoryId: FOOD, method: 'card', cardId: c.id, amountCents: 6000, date: '2026-12-01' }));
    s.transactions.push(tx({ categoryId: HOME, amountCents: 12000, status: 'pending', date: '2026-12-25' }));
    const b = budget(ledger(s), '2026-12');
    expect(b.general).toMatchObject({ limitCents: 100000, usedCents: 60000, remainingCents: 40000, pct: 60, state: 'ok' });
    const food = b.categories.find((x) => x.categoryId === FOOD)!;
    expect(food).toMatchObject({ usedCents: 48000, remainingCents: 2000, pct: 96, state: 'warning' });
    const home = b.categories.find((x) => x.categoryId === HOME)!;
    expect(home.state).toBe('exceeded');
    expect(home.remainingCents).toBe(-2000);
    const types = alerts(ledger(s)).map((a) => a.type);
    expect(types).toContain('budget_exceeded');
    expect(types).toContain('budget_warning');
  });

  it('sem orçamento configurado não mostra nada', () => {
    const b = budget(ledger(emptyState()), '2026-12');
    expect(b.general).toBeNull();
    expect(b.categories).toEqual([]);
  });
});

describe('saldo acumulado, meses anteriores e projeção', () => {
  it('saldo de um mês é transportado ao próximo e alterações passadas recalculam', () => {
    let s = withInitial(emptyState(), 10000);
    const oct = tx({ kind: 'income', amountCents: 50000, date: '2026-10-05', categoryId: SALARY });
    s.transactions.push(oct, tx({ amountCents: 20000, date: '2026-10-20' }), tx({ amountCents: 5000, date: '2026-11-03' }));
    let l = ledger(s);
    expect(monthSummary(l, '2026-10')).toMatchObject({ openingBalance: 10000, result: 30000, closingBalance: 40000 });
    expect(monthSummary(l, '2026-11')).toMatchObject({ openingBalance: 40000, closingBalance: 35000 });
    expect(balanceAt(l, '2026-11-30')).toBe(35000);
    s = apply(s, editTx(s, { ...oct, virtual: false }, { amountCents: 60000 }));
    l = ledger(s);
    expect(monthSummary(l, '2026-11').closingBalance).toBe(45000);
    expect(currentBalance(l)).toBe(45000);
    expect(forecastClosing(l, '2026-10')).toBe(40000 + 10000);
  });

  it('exclusão recalcula os indicadores', () => {
    let s = withInitial(emptyState(), 10000);
    const t = tx({ amountCents: 3000 });
    s.transactions.push(t);
    expect(currentBalance(ledger(s))).toBe(7000);
    s = apply(s, deleteTx(s, { ...t, virtual: false }));
    expect(currentBalance(ledger(s))).toBe(10000);
    expect(monthSummary(ledger(s), '2026-12').expenseTotal).toBe(0);
  });

  it('projeção de 12 meses combina recorrências, pendentes atrasados e faturas sem duplicar', () => {
    const s = withInitial(emptyState(), 100000);
    const c = card({ closingDay: 3, dueDay: 10 });
    s.cards.push(c);
    s.recurrences.push(rec({ kind: 'income', amountCents: 500000, day: 5, categoryId: SALARY, startMonth: '2027-01' }));
    s.recurrences.push(rec({ amountCents: 200000, day: 10, startMonth: '2027-01' }));
    s.transactions.push(tx({ amountCents: 1000, status: 'pending', date: '2026-11-10' })); // atrasada → mês atual
    s.transactions.push(tx({ method: 'card', cardId: c.id, amountCents: 60000, installments: 3, date: '2026-12-15' })); // jan, fev, mar
    const p = projection(ledger(s), 12);
    expect(p).toHaveLength(12);
    expect(p[0]).toMatchObject({ month: '2026-12', opening: 100000, inflow: 0, outflow: 1000, closing: 99000 });
    expect(p[1]).toMatchObject({ month: '2027-01', inflow: 500000, outflow: 220000, closing: 379000 });
    expect(p[3].outflow).toBe(220000);
    expect(p[4].outflow).toBe(200000);
    expect(p[11].month).toBe('2027-11');
    expect(p[11].closing).toBe(99000 + 300000 * 11 - 60000);
  });

  it('alerta de saldo negativo previsto, contas atrasadas, próximas e receitas a confirmar', () => {
    const s = withInitial(emptyState(), 1000);
    s.transactions.push(tx({ amountCents: 5000, status: 'pending', date: '2026-12-15' }));
    s.transactions.push(tx({ amountCents: 100, status: 'pending', date: '2026-12-20' }));
    s.transactions.push(tx({ kind: 'income', amountCents: 100, status: 'pending', date: '2026-12-17', categoryId: SALARY }));
    const types = alerts(ledger(s)).map((a) => a.type);
    expect(types).toEqual(expect.arrayContaining(['overdue', 'due_soon', 'income_pending', 'negative_forecast']));
    expect(types[0]).toBe('overdue');
    expect(upcomingBills(ledger(s)).map((b) => b.overdue)).toEqual([true, false]);
  });
});

describe('relatórios e indicadores', () => {
  it('indicadores sem dados não geram NaN/Infinity', () => {
    const l = ledger(emptyState());
    const cmp = compareWithPrevious(l, '2026-12');
    expect(cmp.incomeDeltaPct).toBeNull();
    expect(cmp.expenseDeltaPct).toBeNull();
    expect(categoryDistribution(l, '2026-12')).toEqual([]);
    const s = emptyState();
    s.transactions.push(tx({ amountCents: 500 }));
    const m = monthSummary(ledger(s), '2026-12');
    expect(m.savingsRate).toBeNull();
    expect(m.committedRate).toBeNull();
  });

  it('taxa de economia e renda comprometida', () => {
    const s = emptyState();
    s.transactions.push(tx({ kind: 'income', amountCents: 1000000, categoryId: SALARY }));
    s.transactions.push(tx({ amountCents: 750000 }));
    const m = monthSummary(ledger(s), '2026-12');
    expect(m.savingsRate).toBe(25);
    expect(m.committedRate).toBe(75);
    const d = categoryDistribution(ledger(s), '2026-12');
    expect(d[0]).toMatchObject({ categoryId: FOOD, cents: 750000, pct: 100 });
  });

  it('aportes e resgates não distorcem receitas, despesas e taxa de economia', () => {
    const s = withInitial(emptyState(), 0);
    s.transactions.push(tx({ kind: 'income', amountCents: 1000000, categoryId: SALARY }));
    s.investments.push(inv({ type: 'contribution', amountCents: 300000, affectsBalance: true }));
    const l = ledger(s);
    const m = monthSummary(l, '2026-12');
    expect(m.expenseTotal).toBe(0);
    expect(m.savingsRate).toBe(100);
    expect(currentBalance(l)).toBe(700000);
  });
});

function inv(p: Partial<Investment>): Investment {
  return { id: crypto.randomUUID(), createdAt: new Date().toISOString(), type: 'contribution', amountCents: 0, date: '2026-12-10', affectsBalance: true, notes: '', ...p };
}

describe('patrimônio', () => {
  it('aporte reduz saldo e aumenta investido; resgate faz o inverso; atualização não mexe no saldo', () => {
    const s = withInitial(emptyState(), 1000000);
    s.investments.push(inv({ type: 'valuation', amountCents: 5000000, date: '2026-10-01' }));
    s.investments.push(inv({ type: 'contribution', amountCents: 200000, date: '2026-11-05' }));
    s.investments.push(inv({ type: 'withdrawal', amountCents: 50000, date: '2026-12-05' }));
    s.investments.push(inv({ type: 'valuation', amountCents: 5300000, date: '2026-12-15' }));
    const l = ledger(s);
    expect(currentBalance(l)).toBe(1000000 - 200000 + 50000);
    expect(investedAt(l)).toBe(5300000);
    expect(investedAt(l, '2026-11-30')).toBe(5200000);
    expect(investedAt(l, '2026-12-10')).toBe(5150000);
    const ev = wealthEvolution(l, ['2026-10', '2026-11', '2026-12']);
    expect(ev.map((e) => e.invested)).toEqual([5000000, 5200000, 5300000]);
  });

  it('aporte que não saiu do saldo disponível não altera o saldo', () => {
    const s = withInitial(emptyState(), 1000);
    s.investments.push(inv({ type: 'contribution', amountCents: 500, affectsBalance: false }));
    expect(currentBalance(ledger(s))).toBe(1000);
    expect(investedAt(ledger(s))).toBe(500);
  });

  it('patrimônio líquido desconta obrigações do cartão sem duplicar', () => {
    const s = withInitial(emptyState(), 100000);
    const c = card({});
    s.cards.push(c);
    s.transactions.push(tx({ method: 'card', cardId: c.id, amountCents: 30000, installments: 3, date: '2026-12-15' }));
    s.investments.push(inv({ type: 'valuation', amountCents: 200000 }));
    expect(wealthSummary(ledger(s))).toEqual({ balance: 100000, invested: 200000, obligations: 30000, netWorth: 270000 });
  });
});

describe('metas', () => {
  const g = (p: Partial<Goal>): Goal => ({ id: crypto.randomUUID(), createdAt: '', name: 'Viagem', targetCents: 1000000, savedCents: 250000, deadline: '2027-12-31', monthlyCents: 50000, archived: false, ...p });
  it('percentual, restante e contribuição necessária', () => {
    const p = goalProgress(g({}), '2026-12-18');
    expect(p.pct).toBe(25);
    expect(p.remainingCents).toBe(750000);
    expect(p.monthsLeft).toBe(12);
    expect(p.neededMonthlyCents).toBe(62500);
    expect(p.onTrack).toBe(false);
  });
  it('meta concluída, sem prazo e com alvo zero', () => {
    expect(goalProgress(g({ savedCents: 2000000 }), '2026-12-18')).toMatchObject({ pct: 100, remainingCents: 0, onTrack: true });
    expect(goalProgress(g({ deadline: null }), '2026-12-18')).toMatchObject({ monthsLeft: null, neededMonthlyCents: null });
    expect(goalProgress(g({ targetCents: 0 }), '2026-12-18').pct).toBeNull();
  });
});

describe('validação', () => {
  it('aceita registros válidos e rejeita inválidos', () => {
    expect(validateRecord('transactions', tx({}))).toEqual([]);
    expect(validateRecord('transactions', { ...tx({}), amountCents: 1.5 })).toContain('amountCents');
    expect(validateRecord('transactions', { ...tx({}), date: '2026-02-30' })).toContain('date');
    expect(validateRecord('transactions', { ...tx({ method: 'card' }) })).toContain('cardId');
    expect(validateRecord('transactions', { ...tx({}), hack: 1 })).toContain('campo desconhecido: hack');
    expect(validateRecord('cards', card({ closingDay: 32 }))).toContain('closingDay');
  });
});
