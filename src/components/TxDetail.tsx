/** Detalhes de um lançamento: confirmar pagamento/recebimento, editar, excluir. */
import { useState } from 'react';
import { todayISO } from '../lib/dates';
import { confirmTx, deleteTx, endInstallmentsFrom, unconfirmTx, type Scope } from '../domain/operations';
import { getInvoice, purchaseInstallments, type EffectiveTx } from '../domain/ledger';
import { useStore } from '../app/store';
import { useUI } from '../app/ui';
import { Button, Field, MoneyInput, Row, Sheet, inputCls, useAsk, useToast } from '../ui/kit';
import { brl, dateBR, monthShortLabel } from '../ui/format';
import { TxIcon, categoryOf, txTitle } from './common';

export function TxDetailSheet() {
  const { viewing, closeTx } = useUI();
  if (!viewing) return null;
  return <Detail key={viewing.tx.id} tx={viewing.tx} installment={viewing.ctx?.installment} onClose={closeTx} />;
}

function Detail({ tx: initial, installment, onClose }: { tx: EffectiveTx; installment?: number; onClose: () => void }) {
  const { state, ledger, commit } = useStore();
  const { openEdit } = useUI();
  const ask = useAsk();
  const toast = useToast();
  // usa a versão mais recente (pode ter mudado por sincronização)
  const tx = ledger.txs.find((t) => t.id === initial.id) ?? initial;
  const [confirming, setConfirming] = useState(false);
  const [amount, setAmount] = useState(tx.amountCents);
  const [date, setDate] = useState(tx.date > todayISO() ? todayISO() : tx.date);

  const cat = categoryOf(ledger, tx.categoryId);
  const card = tx.cardId ? ledger.cardsById.get(tx.cardId) : null;
  const pending = tx.kind !== 'adjustment' && tx.method === 'cash' && (tx.virtual || tx.status === 'pending');
  const isCard = tx.kind === 'expense' && tx.method === 'card';
  const items = isCard && card ? purchaseInstallments(tx, card) : [];
  const rec = tx.recurrenceId ? state.recurrences.find((r) => r.id === tx.recurrenceId) : null;

  async function doDelete() {
    let scope: Scope = 'one';
    if (tx.recurrenceId) {
      const s = await ask<Scope>({
        title: 'Excluir lançamento recorrente',
        message: 'Lançamentos já pagos ou recebidos de outros meses são mantidos.',
        choices: [{ value: 'one', label: 'Excluir somente este', danger: true }, { value: 'future', label: 'Excluir este e os próximos', danger: true }],
      });
      if (!s) return;
      scope = s;
    } else if (isCard && installment && installment > 1) {
      const s = await ask<'all' | 'from'>({
        title: 'Excluir compra parcelada',
        choices: [{ value: 'from', label: `Excluir parcelas a partir da ${installment}ª`, danger: true }, { value: 'all', label: 'Excluir a compra inteira', danger: true }],
      });
      if (!s) return;
      if (s === 'from') {
        await commit(endInstallmentsFrom(tx, installment));
        toast('Parcelas encerradas');
        return onClose();
      }
    } else {
      const ok = await ask({ title: 'Excluir lançamento?', message: 'Esta ação não pode ser desfeita.', choices: [{ value: 'yes', label: 'Excluir', danger: true }] });
      if (!ok) return;
    }
    await commit(deleteTx(state, tx, scope));
    toast('Lançamento excluído');
    onClose();
  }

  async function doConfirm() {
    if (amount <= 0) return;
    await commit(confirmTx(tx, amount, date));
    toast(tx.kind === 'income' ? 'Recebimento confirmado' : 'Pagamento confirmado');
    onClose();
  }

  const sign = tx.kind === 'income' ? '+' : tx.kind === 'adjustment' ? (tx.amountCents >= 0 ? '+' : '−') : '−';
  return (
    <Sheet open onClose={onClose} title="Detalhes">
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-2xl bg-surface p-4">
          <TxIcon ledger={ledger} tx={tx} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[17px] font-medium">{txTitle(ledger, tx)}</div>
            <div className={`num text-[26px] font-semibold ${tx.kind === 'income' ? 'text-pos' : ''}`}>
              {sign} {brl(Math.abs(tx.amountCents))}
            </div>
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl bg-surface">
          <Row title="Tipo" value={tx.kind === 'income' ? 'Receita' : tx.kind === 'adjustment' ? 'Ajuste de saldo' : isCard ? 'Compra no cartão' : 'Despesa à vista'} tone="muted" />
          {cat && <Row title="Categoria" value={cat.name + (cat.archived ? ' (arquivada)' : '')} tone="muted" />}
          <Row title={isCard ? 'Data da compra' : 'Data'} value={dateBR(tx.date)} tone="muted" />
          {!isCard && tx.kind !== 'adjustment' && (
            <Row title="Situação" value={pending ? (tx.date < ledger.today ? 'Atrasada' : tx.kind === 'income' ? 'A receber' : 'Pendente') : tx.kind === 'income' ? 'Recebida' : 'Paga'} tone={pending ? 'warn' : 'muted'} />
          )}
          {card && <Row title="Cartão" value={card.name} tone="muted" />}
          {isCard && tx.installments > 1 && <Row title="Parcelamento" value={`${tx.installments}x · total ${brl(tx.amountCents)}`} tone="muted" />}
          {isCard && tx.paidInstallments > 0 && <Row title="Quitadas antes do app" value={`${tx.paidInstallments}`} tone="muted" />}
          {rec && <Row title="Recorrência" value={`Todo dia ${rec.day}${rec.variable ? ' · valor variável' : ''}`} tone="muted" />}
          {tx.notes && <Row title="Observações" subtitle={tx.notes} />}
        </div>

        {items.length > 0 && (
          <div>
            <div className="mb-1 px-1 text-[13px] uppercase tracking-wide text-ink2">Parcelas por fatura</div>
            <div className="overflow-hidden rounded-2xl bg-surface">
              {items.map((i) => {
                const inv = getInvoice(ledger, i.cardId, i.invoiceMonth);
                return (
                  <Row key={i.installment} title={`${i.installment}/${i.installments} · fatura ${monthShortLabel(i.invoiceMonth)}`} value={brl(i.amountCents)}
                    valueSub={inv.status === 'paid' ? 'paga' : inv.status === 'overdue' ? 'atrasada' : inv.status === 'closed' ? 'fechada' : 'aberta'} />
                );
              })}
            </div>
          </div>
        )}

        {pending && !confirming && (
          <Button full onClick={() => setConfirming(true)}>{tx.kind === 'income' ? 'Confirmar recebimento' : 'Confirmar pagamento'}</Button>
        )}
        {pending && confirming && (
          <div className="space-y-3 rounded-2xl bg-surface p-3">
            <Field label={tx.kind === 'income' ? 'Valor recebido' : 'Valor pago'}>
              <MoneyInput label="Valor efetivo" value={amount} onChange={setAmount} />
            </Field>
            <Field label="Data">
              <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Button full onClick={doConfirm} disabled={amount <= 0}>Confirmar</Button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          {tx.kind !== 'adjustment' && <Button variant="secondary" onClick={() => openEdit(tx)}>Editar</Button>}
          <Button variant="danger" onClick={doDelete}>Excluir</Button>
        </div>
        {!pending && !isCard && tx.kind !== 'adjustment' && !tx.virtual && (
          <Button variant="plain" full onClick={async () => { await commit(unconfirmTx(tx)); toast('Marcado como pendente'); }}>
            Marcar como {tx.kind === 'income' ? 'a receber' : 'pendente'}
          </Button>
        )}
      </div>
    </Sheet>
  );
}
