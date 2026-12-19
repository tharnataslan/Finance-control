/**
 * Finance Control — auditoria complementar: concorrência, integridade e casos-limite.
 * Base: merge PR 2, b5057d740f7d84ec2b8a354150f627950ccf8859.
 * Copiar para tests/ e executar: npx vitest run tests/finance-control.audit-v3.test.ts
 * Não conecta ao Supabase real. Os cenários de concorrência usam FakeServer e IndexedDB simulado.
 * As expectativas de validação de resgate, formato monetário e backup representam proteções
 * propostas; validar a política de produto antes de implementar. Não deduplicar pagamentos
 * diferentes apenas por terem o mesmo cartão, valor e dia.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { openLocalDB, type LocalDB } from '../src/sync/localdb';
import { SyncEngine } from '../src/sync/engine';
import { SupabaseRemote } from '../src/sync/supabaseRemote';
import { FakeServer } from './fakeRemote';
import type { Data, LocalRecord } from '../src/sync/types';
import { buildState } from '../src/app/state';
import { createBackup, parseBackup, restoreChanges } from '../src/app/backup';
import { editTx, payInvoice, deleteTx, type Change } from '../src/domain/operations';
import { currentBalance, forecastClosing, monthSummary, wealthSummary, projection } from '../src/domain/finance';
import { getInvoice } from '../src/domain/ledger';
import { invoiceMonthFor, invoiceClosingDate, invoiceDueDate, splitInstallments } from '../src/domain/cards';
import { parseBRL, formatBRL } from '../src/lib/money';
import { apply, card, emptyState, ledger, rec, tx, withInitial, SALARY, FOOD } from './factories';

const dec='2026-12', jan='2027-01', feb='2027-02';
const uid='audit-user';
const data=(record: object)=>record as Data;
const changes=(cs: Change[])=>cs.map(c=>({table:c.table,record:data(c.record),deleted:c.deleted}));
const lr=(table: LocalRecord['table'], record: object & {id: string}, deleted=false): LocalRecord=>({
  table,id:record.id,key:`${table}:${record.id}`,data:data(record),deleted,serverVersion:1,serverData:null,serverDeleted:false,
});
const stateFrom=async(e: SyncEngine)=>buildState(await e.loadRecords());
async function device(server: FakeServer){
  (globalThis as {indexedDB: IDBFactory}).indexedDB=new IDBFactory();
  const db=await openLocalDB(uid),remote=server.forUser(uid);
  return { db,remote,engine:new SyncEngine(db,remote) };
}
async function seedPair(cs: Change[]){
  const server=new FakeServer(),a=await device(server),b=await device(server);
  await a.engine.apply(changes(cs));await a.engine.sync();await b.engine.sync();
  return {server,a,b};
}
const record=(p: Parameters<typeof tx>[0]={})=>tx({amountCents:30000,...p});
function restoreToState(backup: ReturnType<typeof createBackup>, current: LocalRecord[]){
  const map=new Map(current.map(r=>[r.key,r]));
  for (const ch of restoreChanges(backup,current)) map.set(`${ch.table}:${ch.record.id}`,lr(ch.table,ch.record,!!ch.deleted));
  return buildState([...map.values()]);
}

describe('auditoria complementar: sincronização simulada',()=>{
  it('01 duas compras independentes de mesmo valor e mesma data sobrevivem',async()=>{
    const {server,a,b}=await seedPair([]);
    await a.engine.apply([{table:'transactions',record:data(record({description:'Mercado'}))}]);
    await b.engine.apply([{table:'transactions',record:data(record({description:'Mercado'}))}]);
    await Promise.all([a.engine.sync(),b.engine.sync()]);
    expect(server.count(uid,'transactions')).toBe(2);
  });
  it('02 dois pagamentos REAIS distintos, mesmo cartão, dia e valor, preservam ambos',async()=>{
    const k=card(),t=record({method:'card',cardId:k.id,date:'2026-12-01',amountCents:50000});
    const {a,b}=await seedPair([{table:'cards',record:k},{table:'transactions',record:t}]);
    const sa=await stateFrom(a.engine),sb=await stateFrom(b.engine);
    // São deliberadamente dois pagamentos diferentes, não o reenvio da mesma operação.
    await a.engine.apply(changes(payInvoice(sa,getInvoice(ledger(sa),k.id,dec),10000,'2026-12-18')));
    await b.engine.apply(changes(payInvoice(sb,getInvoice(ledger(sb),k.id,dec),10000,'2026-12-18')));
    await a.engine.sync();await b.engine.sync();await a.engine.sync();
    const total=(await stateFrom(a.engine)).invoicePayments.reduce((s,p)=>s+p.amountCents,0);
    expect(total).toBe(20000);
  });
  it('03 duas edições simultâneas da mesma recorrência não criam duas séries futuras',async()=>{
    const r=rec({kind:'income',categoryId:SALARY,amountCents:100000,startMonth:'2026-10',day:15});
    const {a,b}=await seedPair([{table:'recurrences',record:r}]);
    const sa=await stateFrom(a.engine),sb=await stateFrom(b.engine);
    const ta=ledger(sa).txs.find(t=>t.occurrenceMonth===jan)!,tb=ledger(sb).txs.find(t=>t.occurrenceMonth===jan)!;
    await a.engine.apply(changes(editTx(sa,ta,{amountCents:120000},'future')));
    await b.engine.apply(changes(editTx(sb,tb,{amountCents:120000},'future')));
    await a.engine.sync();await b.engine.sync();await a.engine.sync();
    expect(monthSummary(ledger(await stateFrom(a.engine)),jan).incomeTotal).toBe(120000);
  });
  it('04 conflito exibido reflete a última edição local feita enquanto está bloqueado',async()=>{
    const t=record({amountCents:10000});
    const {a,b}=await seedPair([{table:'transactions',record:t}]);
    await a.engine.apply([{table:'transactions',record:data({...t,amountCents:11000})}]);
    await b.engine.apply([{table:'transactions',record:data({...t,amountCents:12000})}]);
    await a.engine.sync();await b.engine.sync();
    await b.engine.apply([{table:'transactions',record:data({...t,amountCents:13000})}]);
    const [c]=await b.engine.conflicts();expect(c.local.amountCents).toBe(13000);
  });
  it('05 edição feita durante resolução de conflito não se perde',async()=>{
    const t=record({amountCents:10000});
    const {a,b}=await seedPair([{table:'transactions',record:t}]);
    await a.engine.apply([{table:'transactions',record:data({...t,amountCents:11000})}]);
    await b.engine.apply([{table:'transactions',record:data({...t,amountCents:12000})}]);
    await a.engine.sync();await b.engine.sync();
    const [c]=await b.engine.conflicts();
    // Intercala uma edição precisamente após a leitura inicial do registro em resolve().
    const get=b.db.get.bind(b.db);
    let injected=false;
    b.db.get=(async (...args: Parameters<LocalDB['get']>)=>{
      const result=await get(...args);
      if(!injected && args[0]==='outbox' && args[1]===c.key){
        injected=true;
        await b.engine.apply([{table:'transactions',record:data({...t,amountCents:13000})}]);
      }
      return result;
    }) as LocalDB['get'];
    await b.engine.resolve(c.key,'mine');await b.engine.sync();await a.engine.sync();
    expect((await stateFrom(a.engine)).transactions[0].amountCents).toBe(13000);
  });
  it('06 resposta perdida no pagamento seguida de outro pagamento não duplica nem perde valor',async()=>{
    const k=card(),t=record({method:'card',cardId:k.id,date:'2026-12-01',amountCents:50000});
    const {a,server}=await seedPair([{table:'cards',record:k},{table:'transactions',record:t}]);
    let s=await stateFrom(a.engine);
    a.remote.loseNextResponse=true;
    await a.engine.apply(changes(payInvoice(s,getInvoice(ledger(s),k.id,dec),10000,'2026-12-18')));await a.engine.sync();
    s=await stateFrom(a.engine);
    await a.engine.apply(changes(payInvoice(s,getInvoice(ledger(s),k.id,dec),5000,'2026-12-18')));await a.engine.sync();
    const p=[...server.rows.values()].find(x=>x.data.cardId===k.id&&x.data.invoiceMonth===dec);
    expect(p?.data.amountCents).toBe(15000);
  });
  it('07 confirmação de recorrência em datas diferentes gera conflito explícito, sem duplicidade',async()=>{
    const t=record({amountCents:10000});
    const {server,a,b}=await seedPair([]);
    await a.engine.apply([{table:'transactions',record:data({...t,date:'2026-12-17'})}]);
    await b.engine.apply([{table:'transactions',record:data({...t,date:'2026-12-18'})}]);
    await a.engine.sync();await b.engine.sync();
    expect(server.count(uid,'transactions')).toBe(1);expect((await b.engine.conflicts())[0].fields).toContain('date');
  });
  it('08 sincronização de mais de 1.000 itens não deve pular linhas se uma linha muda durante paginação',async()=>{
    // Replica somente a semântica de ordenação, OFFSET e filtro do PostgREST.
    const rows=Array.from({length:1001},(_,i)=>({id:String(i).padStart(5,'0'),updated_at:'2026-12-01T00:00:00.000Z',version:1,deleted:false,last_op_id:null,created_at:'2026-12-01T00:00:00.000Z'}));
    let pages=0;
    const client={from:()=>({select:()=>{
      let lo=0,hi=0,since:string|null=null;
      const query={order:()=>query,range:(a:number,b:number)=>{lo=a;hi=b;return query;},gte:(_k:string,v:string)=>{since=v;return query;},
        then:(resolve:(value:unknown)=>unknown)=>{
          const selected=rows.filter(r=>!since||r.updated_at>=since).sort((a,b)=>a.updated_at.localeCompare(b.updated_at)||a.id.localeCompare(b.id)).slice(lo,hi+1);
          if(++pages===1)rows[0]={...rows[0],updated_at:'2026-12-18T12:00:00.000Z',version:2};
          return Promise.resolve({data:selected,error:null}).then(resolve);
        }};
      return query;
    }})};
    const remote=new SupabaseRemote(client as never);
    const received=await remote.pull('transactions',null);
    expect(new Set(received.map(r=>r.id)).size).toBe(1001);
  });
});

describe('auditoria complementar: integridade, datas e dinheiro',()=>{
  it('09 pagamentos parciais em meses distintos preservam saldo histórico',()=>{
    const k=card(),s=withInitial(emptyState(),100000);s.cards.push(k);s.transactions.push(record({method:'card',cardId:k.id,date:'2026-12-01',amountCents:50000}));
    let next=apply(s,payInvoice(s,getInvoice(ledger(s),k.id,dec),20000,'2026-12-18'));
    next=apply(next,payInvoice(next,getInvoice(ledger(next),k.id,dec),30000,'2027-01-02'));
    expect(monthSummary(ledger(next),dec).closingBalance).toBe(80000);
    expect(monthSummary(ledger(next),jan).closingBalance).toBe(50000);
  });
  it('10 pagamento acima do saldo devedor não pode ser aceito silenciosamente',()=>{
    const k=card(),s=emptyState();s.cards.push(k);s.transactions.push(record({method:'card',cardId:k.id,date:'2026-12-01',amountCents:10000}));
    let result;try{result=apply(s,payInvoice(s,getInvoice(ledger(s),k.id,dec),15000,'2026-12-18'));}catch{return;}
    expect(getInvoice(ledger(result),k.id,dec).paidCents).toBeLessThanOrEqual(10000);
  });
  it('11 excluir cartão sem compras restantes não deve apagar a saída de caixa de faturas pagas',()=>{
    const k=card(),s=withInitial(emptyState(),100000);s.cards.push(k);
    const t=record({method:'card',cardId:k.id,date:'2026-12-01',amountCents:20000});s.transactions.push(t);
    let next=apply(s,payInvoice(s,getInvoice(ledger(s),k.id,dec),20000,'2026-12-18'));
    next=apply(next,deleteTx(next,ledger(next).txs.find(x=>x.id===t.id)!));
    // Simula a exclusão permitida pelo formulário quando já não existem compras/recorrências.
    next.cards=[];
    expect(currentBalance(ledger(next))).toBe(80000);
  });
  it('12 fatura vencida em aberto entra na projeção sem duplicar parcelas',()=>{
    const k=card(),s=withInitial(emptyState(),100000);s.cards.push(k);
    s.transactions.push(record({method:'card',cardId:k.id,date:'2026-11-01',amountCents:30000,installments:3}));
    expect(forecastClosing(ledger(s),dec)).toBe(80000);
    expect(forecastClosing(ledger(s),jan)).toBe(70000);
  });
  it('13 vencimento e fechamento no fim do ano atribuem a fatura correta',()=>{
    const k=card({closingDay:25,dueDay:5});
    expect(invoiceMonthFor('2026-12-24',k)).toBe(jan);
    expect(invoiceMonthFor('2026-12-25',k)).toBe(feb);
  });
  it('14 soma exata de parcelas em 48 meses',()=>{
    expect(splitInstallments(199999,48).reduce((a,b)=>a+b,0)).toBe(199999);
  });
  it('15 receita extra de duas fontes no mesmo dia permanece distinta',()=>{
    const s=emptyState();
    s.transactions.push(record({kind:'income',categoryId:SALARY,amountCents:300000,date:'2026-12-18'}),record({kind:'income',categoryId:SALARY,amountCents:200000,date:'2026-12-18'}));
    expect(monthSummary(ledger(s),dec).incomeTotal).toBe(500000);
  });
  it('16 edição de recorrência no cartão atualiza também ocorrências pendentes materializadas',()=>{
    const k=card(),s=emptyState();s.cards.push(k);
    const r=rec({method:'cash',amountCents:10000,startMonth:dec,day:15});s.recurrences.push(r);
    let first=ledger(s).txs.find(t=>t.occurrenceMonth===dec)!;
    const second=ledger(s).txs.find(t=>t.occurrenceMonth===jan)!;
    let next=apply(s,editTx(s,second,{notes:'valor previsto'},'one'));
    first=ledger(next).txs.find(t=>t.occurrenceMonth===dec)!;
    next=apply(next,editTx(next,first,{method:'card',cardId:k.id},'future'));
    expect(ledger(next).txs.find(t=>t.occurrenceMonth===jan)?.method).toBe('card');
  });
  it('17 categoria arquivada não apaga despesas históricas',()=>{
    const s=emptyState();s.transactions.push(record({categoryId:FOOD,amountCents:12345}));
    s.categories=s.categories.map(c=>c.id===FOOD?{...c,archived:true}:c);
    expect(monthSummary(ledger(s),dec).byCategory.get(FOOD)).toBe(12345);
  });
  it('18 resgate acima do patrimônio existente deve ser sinalizado ou bloqueado',()=>{
    const s=withInitial(emptyState(),100000);
    // Sem patrimônio investido; resgate não pode criar investido negativo sem aviso.
    s.investments.push({id:'00000000-0000-4000-8000-000000000099',createdAt:'2026-12-18T00:00:00Z',type:'withdrawal',amountCents:30000,date:'2026-12-18',affectsBalance:true,notes:''});
    const w=wealthSummary(ledger(s));
    expect(w.invested>=0).toBe(true);
  });
  it('19 campo monetário rejeita agrupamento malformado de milhares',()=>{
    expect(parseBRL('12.34.56').ok).toBe(false);
  });
  it('20 campo monetário interpreta corretamente reais, centavos e milhar válidos',()=>{
    expect(parseBRL('R$ 1.234,56')).toEqual({ok:true,cents:123456});
    expect(parseBRL('1234.56')).toEqual({ok:true,cents:123456});
    expect(formatBRL(123456).replace(/\s/g,' ')).toBe('R$ 1.234,56');
  });
  it('21 projeção sem dados não gera saldos indefinidos',()=>{
    expect(projection(ledger(emptyState()),12).every(p=>Number.isFinite(p.closing)&&p.closing===0)).toBe(true);
  });
});

describe('auditoria complementar: backup e restauração',()=>{
  it('22 backup rejeita versão inválida zero',()=>{
    const b=createBackup([]);expect(parseBackup(JSON.stringify({...b,version:0})).ok).toBe(false);
  });
  it('23 backup rejeita registro simultaneamente ativo e excluído',()=>{
    const t=record();const b=createBackup([lr('transactions',t),lr('transactions',t,true)]);
    expect(parseBackup(JSON.stringify(b)).ok).toBe(false);
  });
  it('24 backup rejeita compra de cartão órfã, evitando despesa invisível',()=>{
    const k=card(),t=record({method:'card',cardId:k.id,date:'2026-12-01'});
    const b=createBackup([lr('transactions',t)]); // nenhum cartão correspondente
    expect(parseBackup(JSON.stringify(b)).ok).toBe(false);
  });
  it('25 restaurar backup anterior à exclusão recria ocorrência recorrente existente à época',()=>{
    const r=rec({day:5,startMonth:dec,amountCents:50000});const s=emptyState();s.recurrences.push(r);
    const occurrence=ledger(s).txs.find(t=>t.occurrenceMonth===dec)!;
    const tomb=deleteTx(s,occurrence,'one')[0];
    const before=createBackup([lr('recurrences',r)]);
    const current=[lr('recurrences',r),lr('transactions',tomb.record,true)];
    const restored=restoreToState(before,current);
    expect(monthSummary(ledger(restored),dec).expenseTotal).toBe(50000);
  });
  it('26 backup rejeita valor negativo de despesa normal',()=>{
    const t=record({amountCents:-100});
    expect(parseBackup(JSON.stringify(createBackup([lr('transactions',t)]))).ok).toBe(false);
  });
  it('27 backup rejeita dois registros ativos de configurações concorrentes',()=>{
    const s=withInitial(emptyState(),100000),settings=s.settings!;
    const second={...settings,id:'00000000-0000-4000-8000-000000000002',initialBalanceCents:200000};
    expect(parseBackup(JSON.stringify(createBackup([lr('settings',settings),lr('settings',second)]))).ok).toBe(false);
  });
  it('28 backup completo e íntegro restaura registros de cartão e despesa',()=>{
    const k=card(),t=record({method:'card',cardId:k.id,date:'2026-12-01',amountCents:10000});
    const b=createBackup([lr('cards',k),lr('transactions',t)]);
    const parsed=parseBackup(JSON.stringify(b));expect(parsed.ok).toBe(true);
    expect(monthSummary(ledger(restoreToState(b,[])),dec).expenseTotal).toBe(10000);
  });
});

// Ensaios determinísticos gerativos: cada it verifica centenas de combinações sem dados reais.
function seeded(seed: number) { return (max: number) => { seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%max; }; }
describe('auditoria complementar: invariantes financeiras',()=>{
  it('29 500 combinações de parcelamentos preservam exatamente os centavos',()=>{
    const rand=seeded(20261219);
    for(let i=0;i<500;i++){
      const n=1+rand(48), total=n+rand(1000000);
      const parts=splitInstallments(total,n);
      if(parts.length!==n||parts.some(v=>!Number.isSafeInteger(v)||v<=0)||parts.reduce((a,b)=>a+b,0)!==total) throw new Error(`Falha no caso ${i}: ${total}/${n}`);
    }
  });
  it('30 300 datas de compra e ciclos não vencem antes do fechamento nem fecham antes da compra',()=>{
    const rand=seeded(40215);
    for(let i=0;i<300;i++){
      const k=card({closingDay:1+rand(31),dueDay:1+rand(31)});
      const year=2026+rand(3),month=String(1+rand(12)).padStart(2,'0'),day=String(1+rand(28)).padStart(2,'0');
      const date=`${year}-${month}-${day}`, inv=invoiceMonthFor(date,k);
      if(!(date<invoiceClosingDate(inv,k)&&invoiceClosingDate(inv,k)<=invoiceDueDate(inv,k)))throw new Error(`Ciclo inválido no caso ${i}: ${date} / ${inv}`);
    }
  });
  it('31 200 combinações de receitas e gastos confirmados/pendentes mantêm saldo e previsão consistentes',()=>{
    const rand=seeded(1398);
    for(let i=0;i<200;i++){
      const initial=rand(100000), received=rand(300000), pending=rand(300000), paid=rand(100000), pendingExpense=rand(100000);
      const s=withInitial(emptyState(),initial);
      s.transactions.push(record({kind:'income',status:'paid',amountCents:received,date:'2026-12-15'}),record({kind:'income',status:'pending',amountCents:pending,date:'2026-12-25'}),record({amountCents:paid,status:'paid',date:'2026-12-10'}),record({amountCents:pendingExpense,status:'pending',date:'2026-12-29'}));
      const L=ledger(s), m=monthSummary(L,dec);
      if(currentBalance(L)!==initial+received-paid||forecastClosing(L,dec)!==initial+received+pending-paid-pendingExpense||m.incomeTotal!==received+pending||m.expenseTotal!==paid+pendingExpense)throw new Error(`Inconsistência no caso ${i}`);
    }
  });
});
