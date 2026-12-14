import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { useStore } from '../data/store';
import { useActions, norm, type TxInput } from '../data/actions';
import type { PaymentMethod, Transaction, TxKind, TxStatus } from '../data/types';
import { PAYMENT_LABELS, STATUS_LABELS } from '../data/types';
import { centsToInput, formatBRL, parseBRL } from '../lib/money';
import { formatDate, isValidISODate, todayISO } from '../lib/dates';
import { Button, Field, Modal, Segmented, cx, inputCls, useFeedback } from './ui';
import { CategoryIcon } from './icons';

interface EditorCtx {
  openNew: (defaults?: Partial<TxInput>) => void;
  openEdit: (tx: Transaction) => void;
}

const Ctx = createContext<EditorCtx | null>(null);

export function useTxEditor() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useTxEditor fora do provider');
  return c;
}

/** Hook compartilhado para excluir com confirmação e "Desfazer". */
export function useDeleteTx() {
  const actions = useActions();
  const { confirm, toast } = useFeedback();
  return useCallback(
    async (tx: Transaction) => {
      const ok = await confirm({
        title: 'Excluir lançamento?',
        message: (
          <>
            <strong className="text-ink">{tx.description}</strong> · {formatBRL(tx.amount_cents)} · {formatDate(tx.date)}
          </>
        ),
        confirmLabel: 'Excluir',
        danger: true,
      });
      if (!ok) return false;
      try {
        await actions.deleteTx(tx.id);
        toast('Lançamento excluído.', 'ok', {
          label: 'Desfazer',
          run: () => actions.restoreTx(tx).catch((e) => toast(String(e.message ?? e), 'error')),
        });
        return true;
      } catch (e) {
        toast((e as Error).message, 'error');
        return false;
      }
    },
    [actions, confirm, toast],
  );
}

export function TxEditorProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ tx?: Transaction; defaults?: Partial<TxInput>; key: number } | null>(null);
  const openNew = useCallback((defaults?: Partial<TxInput>) => setState({ defaults, key: Date.now() }), []);
  const openEdit = useCallback((tx: Transaction) => setState({ tx, key: Date.now() }), []);
  const value = useMemo(() => ({ openNew, openEdit }), [openNew, openEdit]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {state && <TxForm key={state.key} tx={state.tx} defaults={state.defaults} onClose={() => setState(null)} />}
    </Ctx.Provider>
  );
}

const KIND_OPTIONS: { value: TxKind; label: string }[] = [
  { value: 'expense', label: 'Despesa' },
  { value: 'income', label: 'Receita' },
  { value: 'transfer', label: 'Transf.' },
  { value: 'refund', label: 'Estorno' },
];

function TxForm({ tx, defaults, onClose }: { tx?: Transaction; defaults?: Partial<TxInput>; onClose: () => void }) {
  const { data } = useStore();
  const actions = useActions();
  const deleteTx = useDeleteTx();
  const { confirm, toast } = useFeedback();
  const init = tx ?? defaults ?? {};

  const [kind, setKind] = useState<TxKind>(init.kind ?? 'expense');
  const [amount, setAmount] = useState(init.amount_cents ? centsToInput(init.amount_cents) : '');
  const [description, setDescription] = useState(init.description ?? '');
  const [categoryId, setCategoryId] = useState<string | null>(init.category_id ?? null);
  const [date, setDate] = useState(init.date ?? todayISO());
  const [status, setStatus] = useState<TxStatus>(init.status ?? (init.date && init.date > todayISO() ? 'pending' : 'done'));
  const [payment, setPayment] = useState<PaymentMethod | ''>(init.payment_method ?? '');
  const [notes, setNotes] = useState(init.notes ?? '');
  const [fromAcc, setFromAcc] = useState(init.from_account_id ?? '');
  const [toAcc, setToAcc] = useState(init.to_account_id ?? '');
  const [showMore, setShowMore] = useState(Boolean(init.notes || init.payment_method));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!tx) setTimeout(() => amountRef.current?.focus(), 250);
  }, [tx]);

  // Estorno usa categorias de despesa (abate o gasto daquela categoria).
  const catKind = kind === 'income' ? 'income' : 'expense';
  const cats = data.categories.filter((c) => c.kind === catKind && (!c.archived || c.id === categoryId));
  const accounts = data.accounts.filter((a) => !a.archived);

  // Ao trocar de tipo, limpa categoria incompatível.
  useEffect(() => {
    if (kind === 'transfer') return setCategoryId(null);
    const cat = data.categories.find((c) => c.id === categoryId);
    if (cat && cat.kind !== catKind) setCategoryId(null);
  }, [kind, catKind, categoryId, data.categories]);

  // Sugestões de descrição (as mais usadas) e categoria automática.
  const suggestions = useMemo(() => {
    const map = new Map<string, { text: string; categoryId: string | null; count: number }>();
    for (const t of data.transactions) {
      if (t.kind !== kind) continue;
      const k = norm(t.description);
      const cur = map.get(k);
      if (cur) cur.count++;
      else map.set(k, { text: t.description, categoryId: t.category_id, count: 1 });
    }
    return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 50);
  }, [data.transactions, kind]);

  const onDescriptionChange = (v: string) => {
    setDescription(v);
    if (!categoryId) {
      const hit = suggestions.find((s) => norm(s.text) === norm(v));
      if (hit?.categoryId) setCategoryId(hit.categoryId);
    }
  };

  const validate = (): TxInput | null => {
    const e: Record<string, string> = {};
    const parsed = parseBRL(amount);
    if (!parsed.ok) e.amount = parsed.error;
    else if (parsed.cents <= 0) e.amount = 'O valor deve ser maior que zero. Para devoluções, use "Estorno".';
    if (!description.trim()) e.description = 'Informe uma descrição.';
    else if (description.trim().length > 120) e.description = 'Máximo de 120 caracteres.';
    if (kind !== 'transfer' && !categoryId) e.category = 'Escolha uma categoria.';
    if (!isValidISODate(date)) e.date = 'Data inválida.';
    if (kind === 'transfer' && fromAcc && fromAcc === toAcc) e.accounts = 'Origem e destino devem ser diferentes.';
    if (notes.length > 1000) e.notes = 'Máximo de 1000 caracteres.';
    setErrors(e);
    if (Object.keys(e).length || !parsed.ok) return null;
    return {
      kind,
      amount_cents: parsed.cents,
      description: description.trim(),
      category_id: kind === 'transfer' ? null : categoryId,
      date,
      status,
      payment_method: payment || null,
      notes: notes.trim() || null,
      from_account_id: kind === 'transfer' ? fromAcc || null : null,
      to_account_id: kind === 'transfer' ? toAcc || null : null,
    };
  };

  const save = async (again = false) => {
    if (saving) return;
    const input = validate();
    if (!input) return;
    const dup = actions.findDuplicate(input, tx?.id);
    if (dup) {
      const ok = await confirm({
        title: 'Possível lançamento duplicado',
        message: `Já existe "${dup.description}" de ${formatBRL(dup.amount_cents)} em ${formatDate(dup.date)}. Deseja salvar mesmo assim?`,
        confirmLabel: 'Salvar mesmo assim',
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      if (tx) await actions.updateTx(tx.id, input);
      else await actions.createTx(input);
      toast(tx ? 'Lançamento atualizado.' : 'Lançamento salvo.');
      if (again) {
        setAmount('');
        setDescription('');
        setNotes('');
        amountRef.current?.focus();
      } else onClose();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const statusLabels = STATUS_LABELS[kind];

  return (
    <Modal
      open
      onClose={onClose}
      title={tx ? 'Editar lançamento' : 'Novo lançamento'}
      footer={
        <>
          {tx ? (
            <Button
              variant="ghost"
              className="text-over"
              aria-label="Excluir"
              onClick={async () => {
                if (await deleteTx(tx)) onClose();
              }}
            >
              <Trash2 size={18} />
            </Button>
          ) : (
            <Button variant="secondary" className="flex-1" onClick={() => save(true)} loading={saving}>
              Salvar e novo
            </Button>
          )}
          <Button className="flex-1" onClick={() => save(false)} loading={saving}>
            Salvar
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save(false);
        }}
      >
        <Segmented value={kind} onChange={setKind} options={KIND_OPTIONS} className="w-full" />

        <Field label="Valor" error={errors.amount}>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-lg text-ink-3">R$</span>
            <input
              ref={amountRef}
              className={cx(inputCls, 'h-14 pl-11 text-2xl font-semibold num')}
              inputMode="decimal"
              placeholder="0,00"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))}
              aria-invalid={!!errors.amount}
            />
          </div>
        </Field>

        <Field label="Descrição" error={errors.description}>
          <input
            className={inputCls}
            list="tx-suggestions"
            placeholder={kind === 'income' ? 'Ex.: Salário' : kind === 'transfer' ? 'Ex.: Aplicação no CDB' : 'Ex.: Mercado'}
            value={description}
            maxLength={120}
            onChange={(e) => onDescriptionChange(e.target.value)}
          />
          <datalist id="tx-suggestions">
            {suggestions.map((s) => (
              <option key={s.text} value={s.text} />
            ))}
          </datalist>
        </Field>

        {kind !== 'transfer' ? (
          <Field group label={kind === 'refund' ? 'Categoria do gasto estornado' : 'Categoria'} error={errors.category}>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {cats.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  onClick={() => setCategoryId(c.id)}
                  className={cx(
                    'flex flex-col items-center gap-1 rounded-xl border p-2 text-[11px] leading-tight transition',
                    categoryId === c.id ? 'border-brand bg-brand/5 text-ink' : 'border-line text-ink-2 hover:bg-surface-2',
                  )}
                  aria-pressed={categoryId === c.id}
                >
                  <CategoryIcon icon={c.icon} color={c.color} size={30} />
                  <span className="line-clamp-2 text-center">{c.name}</span>
                </button>
              ))}
            </div>
          </Field>
        ) : (
          <div className="space-y-3 rounded-xl bg-surface-2 p-3">
            <p className="text-xs text-ink-2">
              Transferências entre contas próprias e aplicações não contam como receita nem despesa. Atualize os saldos na tela Patrimônio.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="De (opcional)">
                <select className={inputCls} value={fromAcc} onChange={(e) => setFromAcc(e.target.value)}>
                  <option value="">—</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Para (opcional)" error={errors.accounts}>
                <select className={inputCls} value={toAcc} onChange={(e) => setToAcc(e.target.value)}>
                  <option value="">—</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Data" error={errors.date}>
            <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field group label="Situação">
            <Segmented
              value={status}
              onChange={setStatus}
              className="flex h-11 w-full"
              size="sm"
              options={[
                { value: 'done', label: statusLabels.done },
                { value: 'pending', label: statusLabels.pending },
              ]}
            />
          </Field>
        </div>

        {showMore ? (
          <>
            <Field label="Forma de pagamento">
              <select className={inputCls} value={payment} onChange={(e) => setPayment(e.target.value as PaymentMethod | '')}>
                <option value="">Não informada</option>
                {Object.entries(PAYMENT_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Observações" error={errors.notes}>
              <textarea className={cx(inputCls, 'h-20 py-2')} value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </>
        ) : (
          <button type="button" className="text-sm font-medium text-brand" onClick={() => setShowMore(true)}>
            + Forma de pagamento e observações
          </button>
        )}
        {tx?.recurrence_id && <p className="text-xs text-ink-3">Gerado por uma despesa recorrente. Alterações aqui valem só para este lançamento.</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
