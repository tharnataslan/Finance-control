import { useState } from 'react';
import { addMonths, todayISO } from '../lib/dates';
import { cardSummary, simulatePurchase } from '../domain/finance';
import { getInvoice } from '../domain/ledger';
import { invoiceMonthFor } from '../domain/cards';
import { newId } from '../domain/ids';
import { payInvoice, put, remove, undoInvoicePayment } from '../domain/operations';
import type { Card } from '../domain/types';
import { useStore } from '../app/store';
import { useUI } from '../app/ui';
import { Button, Empty, Field, MoneyInput, Row, Screen, Section, Sheet, inputCls, useAsk, useToast, cx } from '../ui/kit';
import { brl, dateBR, monthName, monthShortLabel, shortDate } from '../ui/format';
import { TxRow } from '../components/common';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const STATUS: Record<string, string> = { open: 'Aberta', closed: 'Fechada', paid: 'Paga', overdue: 'Atrasada', empty: 'Sem lançamentos' };

export function CardDetail() {
  const { route, go, openTx, openAdd } = useUI();
  const { ledger, state, commit } = useStore();
  const ask = useAsk();
  const toast = useToast();
  const card = ledger.cardsById.get(route[1]);
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState(false);
  if (!card) return <Screen title="Cartão" back={() => go('movimentacoes/cartoes')}><Empty>Cartão não encontrado.</Empty></Screen>;
  if (route[2] === 'simular') return <Simulator card={card} />;

  const s = cardSummary(ledger, card);
  const month = route[2] && /^\d{4}-\d{2}$/.test(route[2]) ? route[2] : (s.nextDue && s.nextDue.month < s.current.month ? s.nextDue.month : s.current.month);
  const inv = getInvoice(ledger, card.id, month);
  // Fatura de um mês depois da atual ainda não foi gerada pelo banco: os valores são previstos.
  const isFuture = month > s.current.month;
  const setMonth = (m: string) => go(`cartao/${card.id}/${m}`);

  async function archive() {
    const hasData = state.transactions.some((t) => t.cardId === card!.id) || state.recurrences.some((r) => r.cardId === card!.id);
    const choice = await ask<'archive' | 'delete'>({
      title: card!.archived ? 'Cartão arquivado' : 'Arquivar cartão?',
      message: hasData ? 'O histórico de compras e faturas é mantido.' : undefined,
      choices: [
        card!.archived ? { value: 'archive', label: 'Reativar cartão' } : { value: 'archive', label: 'Arquivar' },
        ...(!hasData ? [{ value: 'delete' as const, label: 'Excluir cartão', danger: true }] : []),
      ],
    });
    if (choice === 'archive') await commit([put('cards', { ...card!, archived: !card!.archived })]);
    if (choice === 'delete') {
      await commit([remove('cards', card!)]);
      go('movimentacoes/cartoes');
    }
  }

  return (
    <Screen title={card.name} back={() => go('movimentacoes/cartoes')} right={<Button variant="plain" small onClick={() => setEditing(true)}>Editar</Button>}>
      <div className="grid grid-cols-3 gap-2">
        {[['Limite', card.limitCents], ['Comprometido', s.committedCents], ['Disponível', s.availableCents]].map(([l, v]) => (
          <div key={l as string} className="rounded-2xl bg-surface p-3">
            <div className="text-[12px] text-ink2">{l}</div>
            <div className={cx('num mt-0.5 text-[15px] font-semibold', (v as number) < 0 && 'text-neg')}>{brl(v as number)}</div>
          </div>
        ))}
      </div>

      <section>
        <div className="flex items-center justify-between rounded-t-2xl bg-surface px-1">
          <button className="flex h-11 w-11 items-center justify-center text-accent" onClick={() => setMonth(addMonths(month, -1))} aria-label="Fatura anterior"><ChevronLeft size={22} /></button>
          <div className="text-center">
            <div className="text-[15px] font-medium">Fatura de {monthName(month).toLowerCase()}</div>
            <div className="text-[12px] text-ink2">fecha {shortDate(inv.closingDate)} · vence {shortDate(inv.dueDate)}{month === s.current.month ? ' · atual' : ''}</div>
          </div>
          <button className="flex h-11 w-11 items-center justify-center text-accent" onClick={() => setMonth(addMonths(month, 1))} aria-label="Próxima fatura"><ChevronRight size={22} /></button>
        </div>
        <div className="border-t border-line bg-surface px-4 py-3">
          <div className="flex items-end justify-between">
            <div>
              <div className={cx('text-[13px]', inv.status === 'overdue' ? 'text-neg' : inv.status === 'paid' ? 'text-pos' : 'text-ink2')}>{isFuture && inv.status !== 'paid' && inv.status !== 'empty' ? 'Prevista' : STATUS[inv.status]}</div>
              <div className="num text-[26px] font-semibold">{brl(inv.totalCents)}</div>
              {inv.paidCents > 0 && <div className="num text-[13px] text-ink2">pago {brl(inv.paidCents)}{inv.openCents > 0 ? ` · falta ${brl(inv.openCents)}` : ''}</div>}
            </div>
            {inv.openCents > 0 && !isFuture && <Button small onClick={() => setPaying(true)}>Pagar fatura</Button>}
            {inv.openCents === 0 && inv.paidCents > 0 && (
              <Button small variant="plain" onClick={async () => {
                const ok = await ask({ title: 'Desfazer pagamento?', message: 'O valor volta para o saldo disponível.', choices: [{ value: 'y', label: 'Desfazer', danger: true }] });
                if (ok) await commit(undoInvoicePayment(state, inv));
              }}>Desfazer pagamento</Button>
            )}
          </div>
          {isFuture && inv.openCents > 0 && <p className="mt-2 text-[13px] text-ink2">Fatura futura: valores previstos. O pagamento fica disponível quando ela for a fatura atual.</p>}
        </div>
        <div className="overflow-hidden rounded-b-2xl bg-surface">
          {inv.items.length === 0 && <Empty>Nenhuma compra nesta fatura.</Empty>}
          {inv.items.map((i) => (
            <TxRow key={`${i.purchase.id}-${i.installment}`} ledger={ledger} tx={i.purchase} amountOverride={i.amountCents} showDate
              sub={i.installments > 1 ? `parcela ${i.installment}/${i.installments}` : undefined} onClick={() => openTx(i.purchase, { installment: i.installment })} />
          ))}
        </div>
      </section>

      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => openAdd({ kind: 'expense', method: 'card', cardId: card.id })}>Nova compra</Button>
        <Button variant="secondary" onClick={() => go(`cartao/${card.id}/simular`)}>Simular compra</Button>
      </div>

      <Section title="Compras parceladas">
        {s.activeInstallmentPurchases.length === 0 && <Empty>Nenhum parcelamento em andamento.</Empty>}
        {s.activeInstallmentPurchases.map((p) => (
          <Row key={p.purchase.id} title={p.purchase.description || 'Compra parcelada'} subtitle={`${p.remaining} parcela${p.remaining > 1 ? 's' : ''} restante${p.remaining > 1 ? 's' : ''} · termina em ${monthShortLabel(p.lastMonth)}`}
            value={brl(p.remainingCents)} onClick={() => openTx(p.purchase)} chevron />
        ))}
        {s.activeInstallmentPurchases.length > 0 && <Row title="Total em parcelas a pagar" value={brl(s.installmentCommitmentsCents)} />}
      </Section>

      <Section title="Próximas faturas">
        {s.futureInvoices.length === 0 && <Empty>Nenhuma fatura futura.</Empty>}
        {s.futureInvoices.slice(0, 12).map((f) => (
          <Row key={f.month} title={monthName(f.month)} subtitle={`vence ${dateBR(f.dueDate)}`} value={brl(f.totalCents)} onClick={() => setMonth(f.month)} chevron />
        ))}
      </Section>

      <Section title="Configuração">
        <Row title="Fechamento" value={`dia ${card.closingDay}`} tone="muted" />
        <Row title="Vencimento" value={`dia ${card.dueDay}`} tone="muted" />
        <Row title={card.archived ? 'Reativar ou excluir' : 'Arquivar cartão'} onClick={archive} chevron />
      </Section>

      {editing && <CardFormSheet card={card} onClose={() => setEditing(false)} />}
      {paying && <PaySheet cardName={card.name} open={inv.openCents} onClose={() => setPaying(false)} onPay={async (amount, date) => {
        await commit(payInvoice(state, inv, amount, date));
        toast('Pagamento registrado');
        setPaying(false);
      }} />}
    </Screen>
  );
}

function PaySheet({ cardName, open, onClose, onPay }: { cardName: string; open: number; onClose: () => void; onPay: (amount: number, date: string) => void }) {
  const [amount, setAmount] = useState(open);
  const [date, setDate] = useState(todayISO());
  return (
    <Sheet open onClose={onClose} title={`Pagar fatura ${cardName}`} footer={<Button full disabled={amount <= 0 || amount > open} onClick={() => onPay(amount, date)}>Confirmar pagamento</Button>}>
      <div className="space-y-3">
        <Field label="Valor pago" hint={amount > open ? `O valor é maior que o aberto (${brl(open)}).` : amount < open ? `Pagamento parcial: ficará ${brl(open - amount)} em aberto.` : 'O valor sai do saldo disponível. As compras já foram contadas como despesas.'}>
          <MoneyInput label="Valor pago" value={amount} onChange={setAmount} />
        </Field>
        <Field label="Data do pagamento" hint={date > todayISO() ? `Pagamento agendado: só sai do saldo em ${dateBR(date)}.` : undefined}><input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
    </Sheet>
  );
}

export function CardFormSheet({ card, onClose }: { card?: Card; onClose: () => void }) {
  const { commit } = useStore();
  const toast = useToast();
  const [name, setName] = useState(card?.name ?? '');
  const [limit, setLimit] = useState(card?.limitCents ?? 0);
  const [closingDay, setClosingDay] = useState(card?.closingDay ?? 1);
  const [dueDay, setDueDay] = useState(card?.dueDay ?? 10);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    if (!name.trim()) return setError('Informe o nome do cartão.');
    await commit([put('cards', { id: card?.id ?? newId(), createdAt: card?.createdAt ?? new Date().toISOString(), name: name.trim(), limitCents: limit, closingDay, dueDay, archived: card?.archived ?? false })]);
    toast(card ? 'Cartão atualizado' : 'Cartão cadastrado');
    onClose();
  }
  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  return (
    <Sheet open onClose={onClose} title={card ? 'Editar cartão' : 'Novo cartão'} footer={<Button full onClick={save}>Salvar</Button>}>
      <div className="space-y-3">
        <Field label="Nome do cartão"><input className={inputCls} value={name} maxLength={60} placeholder="Ex.: Nubank" onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Limite total"><MoneyInput label="Limite total" value={limit} onChange={setLimit} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Dia de fechamento"><select className={inputCls} value={closingDay} onChange={(e) => setClosingDay(Number(e.target.value))}>{days.map((d) => <option key={d}>{d}</option>)}</select></Field>
          <Field label="Dia de vencimento"><select className={inputCls} value={dueDay} onChange={(e) => setDueDay(Number(e.target.value))}>{days.map((d) => <option key={d}>{d}</option>)}</select></Field>
        </div>
        <p className="px-1 text-[13px] text-ink2">Compras feitas a partir do dia de fechamento entram na fatura seguinte.{card && ' Alterar os dias recalcula em qual fatura cada compra cai, exceto nas faturas que já têm pagamento.'}</p>
        {error && <p className="px-1 text-[14px] text-neg">{error}</p>}
      </div>
    </Sheet>
  );
}

function Simulator({ card }: { card: Card }) {
  const { ledger } = useStore();
  const { go } = useUI();
  const [amount, setAmount] = useState(0);
  const [n, setN] = useState(3);
  const [date, setDate] = useState(todayISO());
  const sim = amount > 0 ? simulatePurchase(ledger, card, amount, n, date) : null;
  return (
    <Screen title="Simular compra" back={() => go(`cartao/${card.id}`)}>
      <p className="px-1 text-[14px] text-ink2">Simulação apenas: nada é salvo e os dados reais não mudam.</p>
      <div className="space-y-3 rounded-2xl bg-surface p-4">
        <Field label="Valor total"><MoneyInput label="Valor total" value={amount} onChange={setAmount} autoFocus /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Parcelas"><select className={inputCls} value={n} onChange={(e) => setN(Number(e.target.value))}>{Array.from({ length: 24 }, (_, i) => i + 1).map((x) => <option key={x} value={x}>{x}x</option>)}</select></Field>
          <Field label="Data"><input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
      </div>
      {sim && (
        <>
          <Section>
            <Row title="Primeira fatura" value={monthName(invoiceMonthFor(date, card))} tone="muted" />
            <Row title="Limite disponível hoje" value={brl(sim.availableBefore)} tone="muted" />
            <Row title="Limite após a compra" value={brl(sim.availableAfter)} tone={sim.availableAfter < 0 ? 'neg' : undefined} />
          </Section>
          <Section title="Impacto nas faturas">
            {sim.installments.map((i) => (
              <Row key={i.month} title={monthName(i.month)} subtitle={`+ ${brl(i.amountCents)}`} value={brl(i.invoiceAfter)} valueSub={`hoje ${brl(i.invoiceBefore)}`} />
            ))}
          </Section>
        </>
      )}
    </Screen>
  );
}
