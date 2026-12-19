/**
 * Lançamento rápido (prioridade máxima): valor → descrição → categoria → salvar.
 * Campos extras só aparecem quando necessários (cartão → cartão e parcelas; "Mais opções").
 * Também usado para editar um lançamento existente.
 */
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { todayISO, isValidISODate } from '../lib/dates';
import { splitInstallments } from '../domain/cards';
import { createEntry, editTx, type Scope } from '../domain/operations';
import type { EffectiveTx } from '../domain/ledger';
import { getInvoice, purchaseInstallments } from '../domain/ledger';
import type { Category } from '../domain/types';
import { useStore } from '../app/store';
import { useUI, type AddPreset } from '../app/ui';
import { CategoryIcon } from './icons';
import { Button, Field, MoneyInput, Segmented, Sheet, cx, inputCls, useAsk, useToast } from '../ui/kit';
import { brl } from '../ui/format';

const LAST_KEY = 'fc-last-entry';
type Last = { method: 'cash' | 'card'; cardId: string | null };
const readLast = (): Last => {
  try {
    return { method: 'cash', cardId: null, ...JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}') };
  } catch {
    return { method: 'cash', cardId: null };
  }
};

export function QuickAddSheet() {
  const { adding, closeAdd, editing, closeEdit } = useUI();
  if (adding) return <TxFormSheet key="add" preset={adding} onClose={closeAdd} />;
  if (editing) return <TxFormSheet key={`edit-${editing.id}`} editing={editing} onClose={closeEdit} />;
  return null;
}

function TxFormSheet({ preset, editing, onClose }: { preset?: AddPreset; editing?: EffectiveTx; onClose: () => void }) {
  const { state, ledger, commit } = useStore();
  const ask = useAsk();
  const toast = useToast();
  const { go } = useUI();
  const last = readLast();
  const cards = state.cards.filter((c) => !c.archived || c.id === editing?.cardId);

  const [kind, setKind] = useState<'income' | 'expense'>(editing ? (editing.kind === 'income' ? 'income' : 'expense') : preset?.kind ?? 'expense');
  const [amount, setAmount] = useState(editing?.amountCents ?? 0);
  const [description, setDescription] = useState(editing?.description ?? '');
  const [categoryId, setCategoryId] = useState<string | null>(editing?.categoryId ?? null);
  const [method, setMethod] = useState<'cash' | 'card'>(editing?.method ?? preset?.method ?? (last.method === 'card' && cards.length ? 'card' : 'cash'));
  const [cardId, setCardId] = useState<string | null>(editing?.cardId ?? preset?.cardId ?? (cards.find((c) => c.id === last.cardId) ?? cards[0])?.id ?? null);
  const [installments, setInstallments] = useState(editing?.installments ?? 1);
  const [paidInstallments, setPaidInstallments] = useState(editing?.paidInstallments ?? 0);
  const [date, setDate] = useState(editing?.date ?? todayISO());
  // Receita nova começa "a receber": só conta como recebida quando a pessoa escolhe isso.
  const [status, setStatus] = useState<'paid' | 'pending'>(editing ? (editing.virtual ? 'pending' : editing.status) : (preset?.kind ?? 'expense') === 'income' ? 'pending' : 'paid');
  const [recurring, setRecurring] = useState(false);
  const [variable, setVariable] = useState(false);
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [more, setMore] = useState(!!editing);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isCard = kind === 'expense' && method === 'card';
  // Data futura: fica prevista (pendente) até a confirmação, sem mexer no saldo de hoje.
  const future = date > todayISO();
  const effectiveStatus: 'paid' | 'pending' = future ? 'pending' : status;
  const changeKind = (k: 'income' | 'expense') => {
    setKind(k);
    if (!editing) setStatus(k === 'income' ? 'pending' : 'paid');
  };
  const statusField = !isCard && (
    <Field label="Situação" hint={future ? 'Data futura: fica como prevista até você confirmar.' : kind === 'income' && effectiveStatus === 'pending' ? 'Não entra no saldo até você marcar como recebida.' : undefined}>
      <Segmented
        label="Situação"
        value={effectiveStatus}
        onChange={(v) => { if (!future) setStatus(v); }}
        options={(kind === 'income' ? [{ value: 'paid' as const, label: 'Recebida' }, { value: 'pending' as const, label: 'A receber' }] : [{ value: 'paid' as const, label: 'Paga' }, { value: 'pending' as const, label: 'Pendente' }]).filter((o) => !future || o.value === 'pending')}
      />
    </Field>
  );
  const categories = useMemo(
    () => state.categories.filter((c: Category) => c.kind === kind && (!c.archived || c.id === editing?.categoryId)),
    [state.categories, kind, editing?.categoryId],
  );
  useEffect(() => {
    if (method === 'card' && (!cardId || !cards.some((c) => c.id === cardId)) && cards.length) setCardId(cards[0].id);
  }, [method, cardId, cards]);
  useEffect(() => {
    if (categoryId && !categories.some((c) => c.id === categoryId)) setCategoryId(null);
  }, [categories, categoryId]);

  const isRecurringEdit = !!editing?.recurrenceId;
  const perInstallment = isCard && installments > 1 && amount > 0 ? splitInstallments(amount, installments) : null;

  async function save() {
    setError(null);
    if (amount <= 0) return setError('Informe o valor.');
    if (!isValidISODate(date)) return setError('Data inválida.');
    if (isCard && !cardId) return setError('Escolha o cartão.');
    const cat = categoryId ?? categories.find((c) => c.name === 'Outros')?.id ?? null;
    setSaving(true);
    try {
      if (!editing) {
        await commit(
          createEntry({
            kind, amountCents: amount, description: description.trim(), categoryId: cat, method: kind === 'income' ? 'cash' : method,
            cardId: isCard ? cardId : null, installments: isCard ? installments : 1, paidInstallments: isCard ? paidInstallments : 0,
            date, status: effectiveStatus, notes: notes.trim(), recurring, variable,
          }),
        );
        localStorage.setItem(LAST_KEY, JSON.stringify({ method: kind === 'expense' ? method : last.method, cardId: isCard ? cardId : last.cardId }));
        toast(kind === 'income' ? 'Receita registrada' : 'Despesa registrada');
      } else {
        let scope: Scope = 'one';
        if (isRecurringEdit) {
          const s = await ask<Scope>({
            title: 'Alterar lançamento recorrente',
            message: 'Lançamentos já pagos ou recebidos não são alterados.',
            choices: [{ value: 'one', label: 'Somente este' }, { value: 'future', label: 'Este e os próximos' }],
          });
          if (!s) return setSaving(false);
          scope = s;
        }
        if (editing.method === 'card' && !editing.virtual) {
          const card = ledger.cardsById.get(editing.cardId!);
          const paidInv = card && purchaseInstallments(editing, card).some((i) => getInvoice(ledger, i.cardId, i.invoiceMonth).paidCents > 0);
          if (paidInv && (amount !== editing.amountCents || installments !== editing.installments || cardId !== editing.cardId || date !== editing.date)) {
            const ok = await ask({
              title: 'Faturas já pagas',
              message: 'Esta compra tem parcelas em faturas já pagas. A alteração muda o total dessas faturas e pode deixar diferença a pagar.',
              choices: [{ value: 'ok', label: 'Alterar mesmo assim' }],
            });
            if (!ok) return setSaving(false);
          }
        }
        const base = editTx(state, editing, {
          description: description.trim(), amountCents: amount, categoryId: cat, date, notes: notes.trim(),
          status: isCard ? 'paid' : effectiveStatus, method: kind === 'income' ? 'cash' : method, cardId: isCard ? cardId : null,
        }, scope);
        // parcelas só existem em compras avulsas no cartão
        const changes = base.map((c) =>
          c.table === 'transactions' && c.record.id === editing.id && !c.deleted && !editing.recurrenceId
            ? { ...c, record: { ...c.record, installments: isCard ? installments : 1, paidInstallments: isCard ? Math.min(paidInstallments, installments - 1) : 0, activeInstallments: isCard ? (editing.activeInstallments !== null ? Math.min(editing.activeInstallments, installments) : null) : null } }
            : c,
        );
        await commit(changes);
        toast('Alterações salvas');
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={editing ? 'Editar lançamento' : 'Novo lançamento'}
      footer={
        <Button full onClick={save} disabled={saving}>
          {saving ? 'Salvando…' : 'Salvar'}
        </Button>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {!editing && (
          <Segmented
            label="Tipo"
            value={kind}
            onChange={changeKind}
            options={[{ value: 'expense', label: 'Despesa' }, { value: 'income', label: 'Receita' }]}
          />
        )}
        <div className="rounded-2xl bg-surface px-4 py-3">
          <MoneyInput label="Valor" value={amount} onChange={setAmount} autoFocus={!editing} large />
          <input
            aria-label="Descrição"
            placeholder={kind === 'income' ? 'Descrição (ex.: salário)' : 'Descrição (ex.: mercado)'}
            value={description}
            maxLength={200}
            onChange={(e) => setDescription(e.target.value)}
            className="mt-1 block min-h-11 w-full border-t border-line bg-transparent pt-2 outline-none"
            enterKeyHint="done"
          />
        </div>

        <div>
          <div className="mb-1 px-1 text-[13px] text-ink2">Categoria</div>
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-5" role="radiogroup" aria-label="Categoria">
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={categoryId === c.id}
                onClick={() => setCategoryId(categoryId === c.id ? null : c.id)}
                className={cx('flex min-h-[68px] flex-col items-center justify-center gap-1 rounded-xl border px-1 py-1.5 text-[11px] leading-tight', categoryId === c.id ? 'border-accent bg-accent/5' : 'border-transparent bg-surface')}
              >
                <CategoryIcon icon={c.icon} color={c.color} size={28} />
                <span className="line-clamp-2 text-center">{c.name}</span>
              </button>
            ))}
          </div>
        </div>

        {kind === 'income' && statusField}

        {kind === 'expense' && !(editing?.recurrenceId && editing.method === 'card') && (
          <div className="space-y-3">
            <Segmented
              label="Forma de pagamento"
              value={method}
              onChange={(m) => {
                setMethod(m);
                if (m === 'card' && !cards.length) setError('Cadastre um cartão em Movimentações → Cartões.');
              }}
              options={[{ value: 'cash', label: 'À vista' }, { value: 'card', label: 'Cartão de crédito' }]}
            />
            {isCard && cards.length > 0 && (
              <div className="space-y-3 rounded-2xl bg-surface p-3">
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Cartão">
                  {cards.map((c) => (
                    <button key={c.id} type="button" role="radio" aria-checked={cardId === c.id} onClick={() => setCardId(c.id)}
                      className={cx('min-h-10 rounded-full border px-3 text-[14px]', cardId === c.id ? 'border-accent bg-accent/5 text-accent' : 'border-line')}>
                      {c.name}
                    </button>
                  ))}
                </div>
                {!editing?.recurrenceId && (
                  <Field label="Parcelas" hint={perInstallment ? `${installments}x de ${brl(perInstallment[1])}${perInstallment[0] !== perInstallment[1] ? ` (1ª de ${brl(perInstallment[0])})` : ''}` : undefined}>
                    <select className={inputCls} value={installments} onChange={(e) => setInstallments(Number(e.target.value))} aria-label="Parcelas">
                      {Array.from({ length: 48 }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>{n === 1 ? 'À vista (1x)' : `${n}x`}</option>
                      ))}
                    </select>
                  </Field>
                )}
              </div>
            )}
            {isCard && !cards.length && (
              <Button variant="secondary" full onClick={() => { onClose(); go('movimentacoes/cartoes'); }}>Cadastrar cartão</Button>
            )}
          </div>
        )}

        <button type="button" onClick={() => setMore(!more)} className="flex min-h-10 items-center gap-1 px-1 text-[15px] text-accent" aria-expanded={more}>
          Mais opções <ChevronDown size={16} className={cx('transition-transform', more && 'rotate-180')} />
        </button>
        {more && (
          <div className="space-y-3">
            <Field label={isCard ? 'Data da compra' : 'Data'}>
              <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            {kind === 'expense' && statusField}
            {!editing && (
              <label className="flex min-h-12 items-center justify-between rounded-xl bg-surface px-3">
                <span>Repetir todo mês</span>
                <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent)]" checked={recurring} onChange={(e) => { setRecurring(e.target.checked); if (e.target.checked) setInstallments(1); }} />
              </label>
            )}
            {recurring && (
              <label className="flex min-h-12 items-center justify-between rounded-xl bg-surface px-3">
                <span>
                  Valor variável <span className="block text-[12px] text-ink2">O valor é uma estimativa e é corrigido ao confirmar</span>
                </span>
                <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent)]" checked={variable} onChange={(e) => setVariable(e.target.checked)} />
              </label>
            )}
            {isCard && installments > 1 && !recurring && (
              <Field label="Parcelas já pagas antes de usar o app" hint="Para compras parceladas antigas: informe quantas parcelas já foram quitadas.">
                <select className={inputCls} value={paidInstallments} onChange={(e) => setPaidInstallments(Number(e.target.value))}>
                  {Array.from({ length: installments }, (_, i) => i).map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Observações">
              <textarea className={cx(inputCls, 'py-2')} rows={2} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>
        )}
        {recurring && isCard && <p className="px-1 text-[13px] text-ink2">Será lançado todo mês no cartão (ex.: assinaturas).</p>}
        {error && <p className="px-1 text-[14px] text-neg" role="alert">{error}</p>}
        <button type="submit" className="hidden" />
      </form>
    </Sheet>
  );
}
