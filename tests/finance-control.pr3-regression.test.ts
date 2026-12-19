/** Regressões independentes do PR 3 (b84f4e7). Somente dados sintéticos.
 * Executar: npx vitest run tests/finance-control.pr3-regression.test.ts
 * Não acessa Supabase real. Os casos 02/03 exigem política explícita para
 * pagamento excedente e resgate sem patrimônio registrado: não apagar movimentos reais.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { openLocalDB } from '../src/sync/localdb';
import { SyncEngine } from '../src/sync/engine';
import { SupabaseRemote } from '../src/sync/supabaseRemote';
import { FakeServer } from './fakeRemote';
import type { Data } from '../src/sync/types';
import { buildState } from '../src/app/state';
import { payInvoice, editTx, type Change } from '../src/domain/operations';
import { currentBalance, monthSummary, wealthSummary } from '../src/domain/finance';
import { getInvoice } from '../src/domain/ledger';
import { card, emptyState, ledger, rec, tx, withInitial, SALARY } from './factories';

const dec = '2026-12', jan = '2027-01', feb = '2027-02';
const data = (r: object) => r as Data;
const changes = (cs: Change[]) => cs.map(c => ({ table: c.table, record: data(c.record), deleted: c.deleted }));
const stateFrom = async (e: SyncEngine) => buildState(await e.loadRecords());
async function device(server: FakeServer) {
  (globalThis as {indexedDB: IDBFactory}).indexedDB = new IDBFactory();
  const db = await openLocalDB('pr3-audit'), remote = server.forUser('pr3-audit');
  return { db, remote, engine: new SyncEngine(db, remote) };
}
async function pair(cs: Change[]) {
  const server = new FakeServer(), a = await device(server), b = await device(server);
  await a.engine.apply(changes(cs)); await a.engine.sync(); await b.engine.sync();
  return {server, a, b};
}
async function pay(e: SyncEngine, id: string, cents: number) {
  const s = await stateFrom(e);
  await e.apply(changes(payInvoice(s, getInvoice(ledger(s), id, dec), cents, '2026-12-18')));
}
const total = async (e: SyncEngine) => (await stateFrom(e)).invoicePayments.reduce((v,p)=>v+p.amountCents,0);

describe('PR 3: regressões complementares', () => {
  it('01 resposta perdida, outro celular paga e primeiro tenta novamente: não duplicar pagamento', async () => {
    const k = card(), t = tx({method:'card', cardId:k.id, amountCents:50000, date:'2026-12-01'});
    const {a,b} = await pair([{table:'cards',record:k},{table:'transactions',record:t}]);
    await pay(a.engine,k.id,10000); await a.engine.sync(); await b.engine.sync();
    // Pagamento inicial R$100, novo R$50 de A gravado, mas resposta perdida.
    await pay(a.engine,k.id,5000); a.remote.loseNextResponse = true; await a.engine.sync();
    // B recebe R$150, registra pagamento real distinto de R$50 e sincroniza.
    await b.engine.sync(); await pay(b.engine,k.id,5000); await b.engine.sync();
    // A tenta de novo após B sobrescrever last_op_id. Total correto R$200.
    await a.engine.sync(); await b.engine.sync();
    expect(await total(a.engine)).toBe(20000);
  });
  it('02 dois pagamentos em concorrência: excedente da fatura deve ser recusado ou sinalizado', async () => {
    const k=card(), t=tx({method:'card',cardId:k.id,amountCents:10000,date:'2026-12-01'});
    const {a,b}=await pair([{table:'cards',record:k},{table:'transactions',record:t}]);
    await pay(a.engine,k.id,7000); await pay(b.engine,k.id,7000);
    await a.engine.sync(); await b.engine.sync(); await a.engine.sync();
    const inv=getInvoice(ledger(await stateFrom(a.engine)),k.id,dec);
    // Se o produto aceitar pagamentos reais além do valor da fatura, substituir por
    // teste de crédito/excedente explícito, sem perder os movimentos reais.
    expect(inv.paidCents <= inv.totalCents ||
      (await a.engine.conflicts()).length > 0 || (await b.engine.conflicts()).length > 0).toBe(true);
  });
  it('03 resgate de patrimônio inexistente não deve criar dinheiro silenciosamente', () => {
    const s = withInitial(emptyState(),100000);
    s.investments.push({id:'00000000-0000-4000-8000-000000000099',createdAt:'2026-12-18T00:00:00Z',type:'withdrawal',amountCents:30000,date:'2026-12-18',affectsBalance:true,notes:''});
    // Política sugerida: bloquear o resgate inválido no lançamento e na importação.
    // Se o produto permitir patrimônio externo, exigir classificação/aviso explícito.
    expect(wealthSummary(ledger(s)).netWorth).toBe(100000);
  });
  it('04 editar a mesma série em meses diferentes nos dois celulares não cria duas receitas', async () => {
    const r=rec({kind:'income',categoryId:SALARY,amountCents:100000,startMonth:'2026-10',day:15});
    const {a,b}=await pair([{table:'recurrences',record:r}]);
    const sa=await stateFrom(a.engine), sb=await stateFrom(b.engine);
    const ta=ledger(sa).txs.find(t=>t.occurrenceMonth===jan)!;
    const tb=ledger(sb).txs.find(t=>t.occurrenceMonth===feb)!;
    await a.engine.apply(changes(editTx(sa,ta,{amountCents:120000},'future')));
    await b.engine.apply(changes(editTx(sb,tb,{amountCents:130000},'future')));
    await a.engine.sync(); await b.engine.sync(); await a.engine.sync();
    // Conflito deve bloquear a série conflitante até decisão, não somar duas receitas.
    expect(ledger(await stateFrom(a.engine)).txs.filter(t=>t.occurrenceMonth===feb && t.kind==='income').length).toBe(1);
  });
  it('05 leitura de 2001 registros com mesmo timestamp não deve pular linha se a segunda página mudar', async () => {
    const rows=Array.from({length:2001},(_,i)=>({id:String(i).padStart(5,'0'),updated_at:'2026-12-01T00:00:00.000Z',version:1,deleted:false,last_op_id:null,created_at:'2026-12-01T00:00:00.000Z'}));
    let pages=0;
    const client={from:()=>({select:()=>{
      let lo=0,hi=0,since:string|null=null;
      const query={order:()=>query,range:(a:number,b:number)=>{lo=a;hi=b;return query;},gte:(_k:string,v:string)=>{since=v;return query;},
        then:(resolve:(value:unknown)=>unknown)=>{
          const selected=rows.filter(r=>!since||r.updated_at>=since).sort((a,b)=>a.updated_at.localeCompare(b.updated_at)||a.id.localeCompare(b.id)).slice(lo,hi+1);
          // O segundo bloco foi lido; uma linha antiga é atualizada antes do próximo.
          if(++pages===2)rows[0]={...rows[0],updated_at:'2026-12-18T12:00:00.000Z',version:2};
          return Promise.resolve({data:selected,error:null}).then(resolve);
        }};
      return query;
    }})};
    const received=await new SupabaseRemote(client as never).pull('transactions',null);
    expect(new Set(received.map(r=>r.id)).size).toBe(2001);
  });
  it('06 renda futura cadastrada como recebida não muda saldo de hoje (controle)', () => {
    const s=withInitial(emptyState(),100000);
    s.transactions.push(tx({kind:'income',amountCents:500000,date:'2027-01-15',categoryId:SALARY,status:'paid'}));
    expect(currentBalance(ledger(s))).toBe(100000);
    expect(monthSummary(ledger(s),jan).incomeTotal).toBe(500000);
  });
  it('07 salário e décimo terceiro do mês somam na renda (controle)', () => {
    const s=emptyState();
    s.transactions.push(tx({kind:'income',amountCents:500000,date:'2026-12-10',categoryId:SALARY,description:'Salário'}),tx({kind:'income',amountCents:250000,date:'2026-12-15',categoryId:null,description:'13º salário'}));
    expect(monthSummary(ledger(s),dec).incomeReceived).toBe(750000);
  });
});
