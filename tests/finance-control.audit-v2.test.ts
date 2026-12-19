/**
 * Finance Control — auditoria independente pós-publicação, 19/12/2026.
 * Base: merge do PR 2, commit b5057d740f7d84ec2b8a354150f627950ccf8859.
 *
 * Copiar este arquivo para tests/ no repositório e executar:
 * npx vitest run tests/finance-control.audit-v2.test.ts
 *
 * As expectativas dos cenários 19 e 27 representam ajustes de regra/usabilidade:
 * limite disponível deve refletir compras realmente efetuadas, e parcelas restantes
 * devem incluir as vencidas não quitadas. Validar com o responsável antes de mudar.
 * Não contém credenciais, não conecta ao banco e não grava dados reais.
 */
import { it, expect } from 'vitest';
import { emptyState, withInitial, tx, rec, card, ledger, entry, apply, SALARY, FOOD, cats } from './factories';
import {
  currentBalance, monthSummary, projection, forecastClosing, cardSummary, upcomingBills,
  wealthSummary, budget, investedAt, categoryDistribution, simulatePurchase,
} from '../src/domain/finance';
import { createEntry, confirmTx, payInvoice, editTx, deleteTx } from '../src/domain/operations';
import { getInvoice } from '../src/domain/ledger';
import * as c from '../src/domain/cards';
import type { Transaction, Card } from '../src/domain/types';

const dec='2026-12', jan='2027-01', feb='2027-02', mar='2027-03';
const thirteenth=cats.find(x=>x.name==='Décimo terceiro')!.id;
const s0=()=>withInitial(emptyState(),0);
const income=(p: Partial<Transaction> = {})=>tx({kind:'income',amountCents:500000,categoryId:SALARY,date:'2026-12-15',status:'paid',...p});
const cardPurchase=(card: Card,p: Partial<Transaction> = {})=>tx({method:'card',cardId:card.id,amountCents:120000,date:'2026-12-01',installments:6,...p});
// Cada teste é independente; não usa Supabase, conta real ou dados persistidos.
const test = (name: string, expected: unknown, fn: () => unknown) =>
  it(name, () => expect(fn()).toEqual(expected));
test('01 Salário + 13º recebido no mesmo mês',900000,()=>{let s=s0();s.transactions.push(income(),income({categoryId:thirteenth,amountCents:400000}));return monthSummary(ledger(s),dec).incomeTotal});
test('02 13º pendente soma nas receitas previstas sem inflar saldo',[900000,500000,400000],()=>{let s=s0();s.transactions.push(income(),income({categoryId:thirteenth,amountCents:400000,status:'pending',date:'2026-12-20'}));let m=monthSummary(ledger(s),dec);return [m.incomeTotal,currentBalance(ledger(s)),m.incomePending]});
test('03 Todas categorias de receita entram no total',80000,()=>{let s=s0();for(let cat of cats.filter(x=>x.kind==='income'))s.transactions.push(income({categoryId:cat.id,amountCents:10000}));return monthSummary(ledger(s),dec).incomeTotal});
test('04 Salário futuro pendente não altera saldo atual',[500000,500000,1000000],()=>{let s=s0();s.transactions.push(income(),income({date:'2027-01-15',status:'pending'}));let L=ledger(s);return [currentBalance(L),forecastClosing(L,dec),forecastClosing(L,jan)]});
test('05 Salário futuro registrado recebido não entra no saldo de hoje',500000,()=>{let s=s0();s.transactions.push(income(),income({date:'2027-01-15'}));return currentBalance(ledger(s))});
test('06 Projeção com salário futuro marcado recebido respeita cada mês',[500000,1000000],()=>{let s=s0();s.transactions.push(income(),income({date:'2027-01-15'}));return projection(ledger(s),2).map(p=>p.closing)});
test('07 Receita futura dentro do próprio mês não é dinheiro disponível',0,()=>{let s=s0();s.transactions.push(income({date:'2026-12-25'}));return currentBalance(ledger(s))});
test('08 Novo salário recorrente com início futuro e padrão recebido não altera saldo',0,()=>{let s=s0();s=apply(s,createEntry(entry({kind:'income',amountCents:500000,categoryId:SALARY,date:'2027-01-15',recurring:true})));return currentBalance(ledger(s))});
test('09 Despesa à vista futura marcada paga não reduz saldo hoje',100000,()=>{let s=withInitial(emptyState(),100000);s.transactions.push(tx({amountCents:30000,date:'2027-01-15'}));return currentBalance(ledger(s))});
test('10 Pagamento de fatura com data futura não reduz caixa hoje',100000,()=>{let s=withInitial(emptyState(),100000),k=card();s.cards.push(k);s.transactions.push(cardPurchase(k,{amountCents:30000,installments:1}));s=apply(s,payInvoice(s,getInvoice(ledger(s),k.id,dec),30000,'2027-01-15'));return currentBalance(ledger(s))});
test('11 Aporte futuro não altera caixa/patrimônio de hoje',[100000,0],()=>{let s=withInitial(emptyState(),100000);s.investments.push({id:'00000000-0000-4000-8000-000000000099',type:'contribution',amountCents:30000,date:'2027-01-15',affectsBalance:true,createdAt:'2026-12-18T00:00:00Z',notes:''});let L=ledger(s);return [currentBalance(L),wealthSummary(L).invested]});
test('12 Compra de R$1.200 em 6x: R$200 em cada mês',[20000,20000,20000,20000,20000,20000],()=>{let s=s0(),k=card();s.cards.push(k);s.transactions.push(cardPurchase(k));let L=ledger(s);return [dec,jan,feb,mar,'2027-04','2027-05'].map(m=>monthSummary(L,m).expenseCard)});
test('13 Compras com datas corretas em 3 faturas distintas',[10000,20000,30000],()=>{let s=s0(),k=card();s.cards.push(k);s.transactions.push(cardPurchase(k,{amountCents:10000,installments:1,date:'2026-12-01'}),cardPurchase(k,{amountCents:20000,installments:1,date:'2027-01-01'}),cardPurchase(k,{amountCents:30000,installments:1,date:'2027-02-01'}));let L=ledger(s);return [dec,jan,feb].map(m=>monthSummary(L,m).expenseCard)});
test('14 Compra feita após fechamento entra na próxima fatura',[0,15000],()=>{let s=s0(),k=card();s.cards.push(k);s.transactions.push(cardPurchase(k,{amountCents:15000,installments:1,date:'2026-12-04'}));let L=ledger(s);return [dec,jan].map(m=>monthSummary(L,m).expenseCard)});
test('15 Parcelas arredondadas fecham valor e 1ª parcela',[3334,3333,3333],()=>c.splitInstallments(10000,3));
test('16 Pagamento fatura não duplica despesa',[80000,20000,20000],()=>{let s=withInitial(emptyState(),100000),k=card();s.cards.push(k);s.transactions.push(cardPurchase(k));s=apply(s,payInvoice(s,getInvoice(ledger(s),k.id,dec),20000,'2026-12-18'));let L=ledger(s);return [currentBalance(L),monthSummary(L,dec).expenseTotal,monthSummary(L,jan).expenseTotal]});
test('17 Próximas contas do mês atual não incluem fatura de fevereiro',false,()=>{let s=s0(),k=card();s.cards.push(k);s.transactions.push(cardPurchase(k,{amountCents:10000,installments:1,date:'2027-02-01'}));let L=ledger(s);return upcomingBills(L,30).filter(x=>x.date.slice(0,7)<=dec).some(x=>x.date.startsWith(feb))});
test('18 Recorrência futura de receita não duplica após confirmar',[500000,500000,1],()=>{let s=s0();let r=rec({kind:'income',amountCents:500000,categoryId:SALARY,day:15});s.recurrences.push(r);let t=ledger(s).txs.find(t=>t.occurrenceMonth===dec)!;s=apply(s,confirmTx(t,500000,'2026-12-15'));let L=ledger(s);return [currentBalance(L),monthSummary(L,dec).incomeTotal,L.txs.filter(x=>x.occurrenceMonth===dec).length]});
test('19 Limite de cartão não compromete assinaturas virtuais ainda não efetuadas',10000,()=>{let s=s0(),k=card({closingDay:25,dueDay:30});s.cards.push(k);s.recurrences.push(rec({method:'card',cardId:k.id,amountCents:10000,day:5,startMonth:dec}));return cardSummary(ledger(s),k).committedCents});
test('20 Alterar ciclo do cartão não deve mudar fatura já paga',[20000,0],()=>{let s=withInitial(emptyState(),100000),k=card({closingDay:3,dueDay:10});s.cards.push(k);s.transactions.push(cardPurchase(k,{amountCents:20000,installments:1,date:'2026-12-02'}));s=apply(s,payInvoice(s,getInvoice(ledger(s),k.id,dec),20000,'2026-12-10'));s.cards=[{...k,closingDay:1}];let L=ledger(s);return [getInvoice(L,k.id,dec).totalCents,getInvoice(L,k.id,jan).openCents]});
test('21 Editar ocorrência futura e marcar recebida com escopo futuro preserva confirmação','paid',()=>{let s=s0();let r=rec({kind:'income',amountCents:500000,categoryId:SALARY,day:15,startMonth:'2026-11'});s.recurrences.push(r);let t=ledger(s).txs.find(x=>x.occurrenceMonth===dec)!;s=apply(s,editTx(s,t,{status:'paid',date:'2026-12-15'},'future'));return ledger(s).txs.find(x=>x.occurrenceMonth===dec)?.status});
test('22 Aporte já efetuado reduz saldo mas não vira despesa',[70000,0,30000],()=>{let s=withInitial(emptyState(),100000);s.investments.push({id:'00000000-0000-4000-8000-000000000099',type:'contribution',amountCents:30000,date:'2026-12-15',affectsBalance:true,createdAt:'2026-12-15T00:00:00Z',notes:''});let L=ledger(s);return [currentBalance(L),monthSummary(L,dec).expenseTotal,investedAt(L)]});
test('23 Orçamento geral conta parcela mensal, não valor integral',20000,()=>{let s=withInitial(emptyState(),0,40000),k=card();s.cards.push(k);s.transactions.push(cardPurchase(k));return budget(ledger(s),dec).general!.usedCents});
test('24 Categoria soma parcelas do mês corretamente',20000,()=>{let s=s0(),k=card();s.cards.push(k);s.transactions.push(cardPurchase(k));return categoryDistribution(ledger(s),dec).find(x=>x.categoryId===FOOD)!.cents});
test('25 Simulação não modifica estado e produz parcelas corretas',[0,3,9999],()=>{let s=s0(),k=card();s.cards.push(k);let L=ledger(s),x=simulatePurchase(L,k,9999,3,'2026-12-01');return [s.transactions.length,x.installments.length,x.installments.reduce((n,i)=>n+i.amountCents,0)]});
test('26 Exclusão de despesa recalcula saldo',100000,()=>{let s=withInitial(emptyState(),100000);s.transactions.push(tx({amountCents:10000}));s=apply(s,deleteTx(s,ledger(s).txs[0]));return currentBalance(ledger(s))});
test('27 Parcelas vencidas em atraso continuam na lista de parcelas ativas',6,()=>{let s=s0(),k=card();s.cards.push(k);s.transactions.push(cardPurchase(k));return cardSummary(ledger(s),k).activeInstallmentPurchases[0].remaining});
test('28 Data de fechamento e vencimento cruzando ano',[jan,feb],()=>{let k=card({closingDay:25,dueDay:5});return [c.invoiceMonthFor('2026-12-24',k),c.invoiceMonthFor('2026-12-25',k)]});
test('29 Projeção de salário, despesa e parcelas no mesmo mês',[480000,960000,1440000],()=>{let s=s0(),k=card();s.cards.push(k);s.recurrences.push(rec({kind:'income',amountCents:600000,categoryId:SALARY,day:15}),rec({amountCents:100000}));s.transactions.push(cardPurchase(k));return projection(ledger(s),3).map(p=>p.closing)});
test('30 Receitas com data de janeiro não aparecem em dezembro quando pendentes',0,()=>{let s=s0();s.transactions.push(income({date:'2027-01-15',status:'pending'}));return monthSummary(ledger(s),dec).incomeTotal});
