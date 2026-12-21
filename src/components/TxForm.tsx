/**
 * Lançamento rápido (Quick Entry): valor → categoria → data → pagamento → lançar.
 * Descrição, situação, observações e recorrência ficam em "Mais opções" (recolhido).
 * Campos de cartão só aparecem em "Crédito". Também usado para editar um lançamento existente.
 * Toda gravação passa pelas operações financeiras existentes (`createEntry` / `editTx`).
 */
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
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
import { QUICK_ERRORS, createSaveGuard, dateLabel, rankCategories, resolveEditDescription, toNewEntry, validateQuick, type QuickForm } from './quickEntry';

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
  const [last] = useState(readLast);
  const [guard] = useState(createSaveGuard);
  const cards = state.cards.filter((c) => !c.archived || c.id === editing?.cardId);
  const today = todayISO();

  const [kind, setKind] = useState<'income' | 'expense'>(editing ? (editing.kind === 'income' ? 'income' : 'expense') : preset?.kind ?? 'expense');
  const [amount, setAmount] = useState(editing?.amountCents ?? 0);
  const [description, setDescription] = useState(editing?.description ?? '');
  const [categoryId, setCategoryId] = useState<string | null>(editing?.categoryId ?? null);
  // Nova despesa comum começa "À vista"; um fluxo específico (ex.: "Nova compra" no cartão) define o seu.
  const [method, setMethod] = useState<'cash' | 'card'>(editing?.method ?? preset?.method ?? 'cash');
  // Cartão: o informado pelo fluxo, o único cadastrado ou o último escolhido pela pessoa. Nunca um arbitrário.
  const [cardId, setCardId] = useState<string | null>(
    editing?.cardId ?? preset?.cardId ?? (cards.length === 1 ? cards[0].id : cards.find((c) => c.id === last.cardId)?.id ?? null),
  );
  const [installments, setInstallments] = useState(editing?.installments ?? 1);
  const [paidInstallments, setPaidInstallments] = useState(editing?.paidInstallments ?? 0);
  const [date, setDate] = useState(editing?.date ?? (preset?.date && isValidISODate(preset.date) ? preset.date : today));
  // Receita nova começa "a receber": só conta como recebida quando a pessoa escolhe isso.
  const [status, setStatus] = useState<'paid' | 'pending'>(editing ? (editing.virtual ? 'pending' : editing.status) : (preset?.kind ?? 'expense') === 'income' ? 'pending' : 'paid');
  const [recurring, setRecurring] = useState(false);
  const [variable, setVariable] = useState(false);
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [more, setMore] = useState(!!editing);
  const [allCats, setAllCats] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isCard = kind === 'expense' && method === 'card';
  // Data futura: fica prevista (pendente) até a confirmação, sem mexer no saldo de hoje.
  const future = date > today;
  const effectiveStatus: 'paid' | 'pending' = future ? 'pending' : status;
  const changeKind = (k: 'income' | 'expense') => {
    setKind(k);
    setError(null);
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
  const shortcuts = useMemo(() => rankCategories(categories, state.transactions, kind, 6, categoryId), [categories, state.transactions, kind, categoryId]);
  const selectedCat = categories.find((c) => c.id === categoryId) ?? null;
  useEffect(() => {
    if (categoryId && !categories.some((c) => c.id === categoryId)) setCategoryId(null);
  }, [categories, categoryId]);
  useEffect(() => {
    if (cardId && !cards.some((c) => c.id === cardId)) setCardId(null);
  }, [cardId, cards]);

  const isRecurringEdit = !!editing?.recurrenceId;
  const perInstallment = isCard && installments > 1 && amount > 0 ? splitInstallments(amount, installments) : null;

  async function persist() {
    setError(null);
    if (!editing) {
      const form: QuickForm = {
        kind, amountCents: amount, description, category: selectedCat, method, cardId, installments, paidInstallments,
        date, status: effectiveStatus, notes, recurring, variable,
      };
      const invalid = validateQuick(form, isValidISODate);
      if (invalid) return setError(QUICK_ERRORS[invalid]);
      setSaving(true);
      try {
        await commit(createEntry(toNewEntry(form, todayISO())));
        try {
          localStorage.setItem(LAST_KEY, JSON.stringify({ method: kind === 'expense' ? method : last.method, cardId: isCard ? cardId : last.cardId }));
        } catch { /* preferência local opcional */ }
        toast(kind === 'income' ? 'Receita lançada' : 'Despesa lançada');
        onClose();
      } catch (e) {
        setError(`Não foi possível salvar. Os dados continuam no formulário; tente novamente. (${e instanceof Error ? e.message : String(e)})`);
      } finally {
        setSaving(false);
      }
      return;
    }

    if (amount <= 0) return setError('Informe o valor.');
    if (!isValidISODate(date)) return setError('Data inválida.');
    if (isCard && !cardId) return setError('Escolha o cartão.');
    const cat = categoryId ?? categories.find((c) => c.name === 'Outros')?.id ?? null;
    const catObj = categories.find((c) => c.id === cat) ?? null;
    setSaving(true);
    try {
      let scope: Scope = 'one';
      if (isRecurringEdit) {
        const s = await ask<Scope>({
          title: 'Alterar lançamento recorrente',
          message: 'Lançamentos já pagos ou recebidos não são alterados.',
          choices: [{ value: 'one', label: 'Somente este' }, { value: 'future', label: 'Este e os próximos' }],
        });
        if (!s) return;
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
          if (!ok) return;
        }
      }
      const base = editTx(state, editing, {
        description: resolveEditDescription(description, editing.description, catObj), amountCents: amount, categoryId: cat, date, notes: notes.trim(),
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
      onClose();
    } catch (e) {
      setError(`Não foi possível salvar. Os dados continuam no formulário; tente novamente. (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      setSaving(false);
    }
  }
  // Toques repetidos no botão (ou Enter) enquanto salva são ignorados: um único lançamento.
  const save = () => void guard.run(persist);

  const title = editing ? 'Editar lançamento' : kind === 'income' ? 'Nova receita' : 'Nova despesa';
  const cta = saving ? 'Salvando…' : editing ? 'Salvar alterações' : kind === 'income' ? 'Lançar receita' : 'Lançar despesa';
  const catButton = (c: Category, compact: boolean) => (
    <button
      key={c.id}
      type="button"
      role="radio"
      aria-checked={categoryId === c.id}
      onClick={() => {
        setCategoryId(categoryId === c.id ? null : c.id);
        setAllCats(false);
        if (error === QUICK_ERRORS.category) setError(null);
      }}
      className={cx(
        'flex flex-col items-center justify-center gap-0.5 rounded-xl border px-1 text-[12px] leading-tight',
        compact ? 'min-h-12 py-1' : 'min-h-[56px] py-1.5',
        categoryId === c.id ? 'border-accent bg-accent/5 font-medium' : 'border-transparent bg-surface',
      )}
    >
      <CategoryIcon icon={c.icon} color={c.color} size={compact ? 22 : 24} />
      <span className="max-w-full truncate text-center">{c.name}</span>
    </button>
  );
  const others = categories.filter((c) => !shortcuts.some((s) => s.id === c.id));

  return (
    <Sheet
      open
      keyboardAware
      onClose={onClose}
      title={title}
      footer={
        <Button full onClick={save} disabled={saving}>
          {cta}
        </Button>
      }
    >
      <form
        className="space-y-2.5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save();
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

        <MoneyInput
          label="Valor"
          value={amount}
          onChange={(v) => { setAmount(v); if (error === QUICK_ERRORS.amount) setError(null); }}
          autoFocus={!editing}
          large
          caretEnd={!editing}
          className={cx('rounded-xl text-[36px]! text-center leading-tight', amount === 0 && 'text-ink3')}
        />

        <div>
          <div className="mb-1 text-center text-[13px] text-ink2" id="qe-cat">
            {selectedCat ? `Categoria: ${selectedCat.name}` : 'Selecionar categoria'}
          </div>
          <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Categoria">
            {shortcuts.map((c) => catButton(c, true))}
          </div>
          {others.length > 0 && (
            <button type="button" onClick={() => setAllCats(!allCats)} aria-expanded={allCats}
              className="mx-auto flex min-h-9 items-center gap-1 px-3 text-[14px] text-accent">
              Todas as categorias <ChevronDown size={15} className={cx('transition-transform', allCats && 'rotate-180')} />
            </button>
          )}
          {allCats && (
            <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Todas as categorias">
              {others.map((c) => catButton(c, false))}
            </div>
          )}
        </div>

        <div>
          <label className="relative flex min-h-11 items-center justify-between rounded-xl bg-surface px-3">
            <span className="text-[15px]">{isCard ? 'Data da compra' : 'Data'}</span>
            <span className="flex items-center gap-0.5 text-[15px] text-accent" aria-hidden>
              {dateLabel(date, today)} <ChevronRight size={16} />
            </span>
            <input
              type="date"
              aria-label={isCard ? 'Data da compra' : 'Data'}
              value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </label>
          {future && !isCard && kind === 'expense' && <p className="mt-1 px-1 text-[12px] text-ink2">Data futura: fica prevista e não altera o saldo de hoje.</p>}
        </div>

        {kind === 'income' && statusField}

        {kind === 'expense' && !(editing?.recurrenceId && editing.method === 'card') && (
          <div className="space-y-2">
            <Segmented
              label="Forma de pagamento"
              value={method}
              onChange={(m) => {
                setMethod(m);
                setError(m === 'card' && !cards.length ? 'Cadastre um cartão em Movimentações → Cartões.' : null);
              }}
              options={[{ value: 'cash', label: 'À vista' }, { value: 'card', label: 'Crédito' }]}
            />
            {isCard && cards.length > 0 && (
              <div className="space-y-2 rounded-2xl bg-surface p-2.5">
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Cartão">
                  {cards.map((c) => (
                    <button key={c.id} type="button" role="radio" aria-checked={cardId === c.id}
                      onClick={() => { setCardId(c.id); if (error === QUICK_ERRORS.card) setError(null); }}
                      className={cx('min-h-10 rounded-full border px-3 text-[14px]', cardId === c.id ? 'border-accent bg-accent/5 text-accent' : 'border-line')}>
                      {c.name}
                    </button>
                  ))}
                </div>
                {!cardId && <p className="px-1 text-[12px] text-ink2">Escolha o cartão da compra.</p>}
                {!editing?.recurrenceId && !recurring && (
                  <Field label="Parcelas" hint={perInstallment ? `${installments}x de ${brl(perInstallment[1])}${perInstallment[0] !== perInstallment[1] ? ` (1ª de ${brl(perInstallment[0])})` : ''}` : undefined}>
                    <select className={cx(inputCls, 'min-h-11')} value={installments} onChange={(e) => setInstallments(Number(e.target.value))} aria-label="Parcelas">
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

        <div className="overflow-hidden rounded-xl bg-surface">
          <button type="button" onClick={() => setMore(!more)} className="flex min-h-11 w-full items-center justify-between px-3 text-[15px]" aria-expanded={more}>
            Mais opções <ChevronDown size={18} className={cx('text-ink3 transition-transform', more && 'rotate-180')} />
          </button>
        </div>
        {more && (
          <div className="space-y-3">
            <Field label="Descrição" hint={!editing && !description.trim() ? `Opcional. Sem descrição, será salvo como “${selectedCat?.name ?? 'nome da categoria'}”.` : undefined}>
              <input
                aria-label="Descrição"
                className={inputCls}
                placeholder={selectedCat?.name ?? (kind === 'income' ? 'Ex.: salário' : 'Ex.: mercado')}
                value={description}
                maxLength={200}
                onChange={(e) => setDescription(e.target.value)}
                enterKeyHint="done"
              />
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
