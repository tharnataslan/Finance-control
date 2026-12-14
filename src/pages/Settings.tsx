import { useEffect, useRef, useState } from 'react';
import { Archive, ArchiveRestore, Copy, DatabaseBackup, LogOut, Monitor, Moon, Pencil, Plus, RefreshCw, Repeat, Sun, Tags, Trash2, Upload, Users } from 'lucide-react';
import { useStore } from '../data/store';
import { supabase } from '../data/supabase';
import { useActions, type RecurrenceInput } from '../data/actions';
import type { Category, CategoryKind, Frequency, PaymentMethod, Recurrence } from '../data/types';
import { FREQUENCY_LABELS, PAYMENT_LABELS } from '../data/types';
import { formatDate, isValidISODate, todayISO } from '../lib/dates';
import { centsToInput, formatBRL, parseBRL } from '../lib/money';
import { occurrences } from '../finance/recurrence';
import { PageHeader } from '../components/Layout';
import { Badge, Button, Card, EmptyState, Field, IconButton, Modal, Segmented, cx, inputCls, useFeedback } from '../components/ui';
import { CATEGORY_COLORS, CATEGORY_ICONS, CategoryIcon } from '../components/icons';
import { downloadBackup, validateBackup, type BackupFile } from '../export/backup';

type Tab = 'categories' | 'recurrences' | 'data' | 'general';

export default function Settings() {
  const [tab, setTab] = useState<Tab>('categories');
  return (
    <div className="space-y-4">
      <PageHeader title="Configurações" subtitle="Categorias, recorrências, backup e preferências" />
      <div>
        <Segmented
          size="sm"
          className="flex w-full sm:inline-flex sm:w-auto"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'categories', label: 'Categorias' },
            { value: 'recurrences', label: 'Recorrências' },
            { value: 'data', label: 'Backup' },
            { value: 'general', label: 'Geral' },
          ]}
        />
      </div>
      {tab === 'categories' && <Categories />}
      {tab === 'recurrences' && <Recurrences />}
      {tab === 'data' && <BackupSection />}
      {tab === 'general' && <General />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Categorias
// ---------------------------------------------------------------------------

function Categories() {
  const { data } = useStore();
  const actions = useActions();
  const { confirm, toast } = useFeedback();
  const [kind, setKind] = useState<CategoryKind>('expense');
  const [editing, setEditing] = useState<Category | 'new' | null>(null);

  const list = data.categories.filter((c) => c.kind === kind).sort((a, b) => Number(a.archived) - Number(b.archived) || a.sort - b.sort);

  const remove = async (c: Category) => {
    const usage = actions.categoryUsage(c.id);
    if (usage.transactions || usage.recurrences) {
      const ok = await confirm({
        title: `“${c.name}” está em uso`,
        message: `Há ${usage.transactions} lançamento(s) e ${usage.recurrences} recorrência(s) nesta categoria, por isso ela não pode ser excluída. Arquivar esconde a categoria de novos lançamentos e mantém todo o histórico.`,
        confirmLabel: 'Arquivar',
      });
      if (ok) await actions.updateCategory(c.id, { archived: true }).then(() => toast('Categoria arquivada.'), (e) => toast(e.message, 'error'));
      return;
    }
    if (!(await confirm({ title: `Excluir “${c.name}”?`, message: 'A categoria não tem lançamentos e será removida.', confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await actions.deleteCategory(c.id);
      toast('Categoria excluída.');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <Tags size={16} /> Categorias
        </span>
      }
      action={
        <Button variant="secondary" className="h-9" onClick={() => setEditing('new')}>
          <Plus size={16} /> Nova
        </Button>
      }
    >
      <Segmented
        size="sm"
        value={kind}
        onChange={setKind}
        className="mb-3"
        options={[
          { value: 'expense', label: 'Despesas' },
          { value: 'income', label: 'Receitas' },
        ]}
      />
      <div className="divide-y divide-line">
        {list.map((c) => {
          const usage = actions.categoryUsage(c.id);
          return (
            <div key={c.id} className={cx('flex items-center gap-3 py-2', c.archived && 'opacity-60')}>
              <CategoryIcon icon={c.icon} color={c.color} size={34} />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 truncate text-sm font-medium">
                  {c.name} {c.archived && <Badge>Arquivada</Badge>}
                </p>
                <p className="text-xs text-ink-3">{usage.transactions} lançamento(s)</p>
              </div>
              <IconButton label="Editar" onClick={() => setEditing(c)}>
                <Pencil size={16} />
              </IconButton>
              {c.archived ? (
                <IconButton label="Reativar" onClick={() => actions.updateCategory(c.id, { archived: false }).then(() => toast('Categoria reativada.'), (e) => toast(e.message, 'error'))}>
                  <ArchiveRestore size={16} />
                </IconButton>
              ) : (
                <IconButton label="Excluir ou arquivar" onClick={() => remove(c)}>
                  {usage.transactions || usage.recurrences ? <Archive size={16} /> : <Trash2 size={16} />}
                </IconButton>
              )}
            </div>
          );
        })}
      </div>
      {editing && <CategoryEditor category={editing === 'new' ? undefined : editing} kind={kind} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function CategoryEditor({ category, kind, onClose }: { category?: Category; kind: CategoryKind; onClose: () => void }) {
  const actions = useActions();
  const { toast } = useFeedback();
  const [name, setName] = useState(category?.name ?? '');
  const [icon, setIcon] = useState(category?.icon ?? 'tag');
  const [color, setColor] = useState(category?.color ?? CATEGORY_COLORS[0]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!name.trim()) return setError('Informe um nome.');
    setSaving(true);
    try {
      if (category) await actions.updateCategory(category.id, { name: name.trim(), icon, color });
      else await actions.createCategory({ kind, name: name.trim(), icon, color });
      toast('Categoria salva.');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={category ? 'Editar categoria' : `Nova categoria de ${kind === 'expense' ? 'despesa' : 'receita'}`}
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            Cancelar
          </Button>
          <Button className="flex-1" onClick={save} loading={saving}>
            Salvar
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <CategoryIcon icon={icon} color={color} size={44} />
          <Field label="Nome" error={error} className="flex-1">
            <input className={inputCls} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
        </div>
        <Field group label="Cor">
          <div className="flex flex-wrap gap-2">
            {CATEGORY_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Cor ${c}`}
                aria-pressed={color === c}
                onClick={() => setColor(c)}
                className={cx('size-8 rounded-full ring-offset-2 ring-offset-surface transition', color === c && 'ring-2 ring-ink')}
                style={{ background: c }}
              />
            ))}
          </div>
        </Field>
        <Field group label="Ícone">
          <div className="grid grid-cols-8 gap-1.5">
            {Object.entries(CATEGORY_ICONS).map(([key, Icon]) => (
              <button
                key={key}
                type="button"
                aria-label={key}
                aria-pressed={icon === key}
                onClick={() => setIcon(key)}
                className={cx('flex aspect-square items-center justify-center rounded-lg border transition', icon === key ? 'border-brand bg-brand/10 text-brand' : 'border-transparent text-ink-2 hover:bg-surface-2')}
              >
                <Icon size={18} />
              </button>
            ))}
          </div>
        </Field>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Recorrências
// ---------------------------------------------------------------------------

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

function Recurrences() {
  const { data } = useStore();
  const actions = useActions();
  const { confirm, toast } = useFeedback();
  const [editing, setEditing] = useState<Recurrence | 'new' | null>(null);
  const catMap = new Map(data.categories.map((c) => [c.id, c]));
  const today = todayISO();

  const remove = async (r: Recurrence) => {
    const future = data.transactions.filter((t) => t.recurrence_id === r.id && t.status === 'pending' && t.date >= today).length;
    const ok = await confirm({
      title: `Excluir “${r.description}”?`,
      message: `Os lançamentos já confirmados continuam no histórico.${future ? ` ${future} previsão(ões) futura(s) pendente(s) também serão removidas.` : ''}`,
      confirmLabel: 'Excluir',
      danger: true,
    });
    if (!ok) return;
    try {
      await actions.deleteRecurrence(r.id, true);
      toast('Recorrência excluída.');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const describe = (r: Recurrence) => {
    const when = r.frequency === 'weekly' ? `toda ${WEEKDAYS[r.due_day]}` : r.frequency === 'monthly' ? `todo dia ${r.due_day}` : `todo ano, dia ${r.due_day}/${r.start_date.slice(5, 7)}`;
    return `${when} · desde ${formatDate(r.start_date)}${r.end_date ? ` até ${formatDate(r.end_date)}` : ''}`;
  };

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <Repeat size={16} /> Receitas e despesas recorrentes
        </span>
      }
      action={
        <Button variant="secondary" className="h-9" onClick={() => setEditing('new')}>
          <Plus size={16} /> Nova
        </Button>
      }
    >
      <p className="mb-3 text-xs text-ink-3">
        As recorrências geram lançamentos pendentes até o fim do próximo mês, sem duplicar. Confirme cada um como pago quando acontecer (no Dashboard ou em Lançamentos).
      </p>
      {data.recurrences.length === 0 ? (
        <EmptyState title="Nenhuma recorrência" text="Cadastre aluguel, internet, academia, streaming e outras contas fixas." />
      ) : (
        <div className="divide-y divide-line">
          {data.recurrences.map((r) => {
            const c = catMap.get(r.category_id);
            const next = occurrences(r, today, `${Number(today.slice(0, 4)) + 2}-12-31`)[0];
            return (
              <div key={r.id} className={cx('flex items-center gap-3 py-2.5', !r.active && 'opacity-60')}>
                <CategoryIcon icon={c?.icon ?? 'tag'} color={c?.color ?? '#808080'} />
                <button className="min-w-0 flex-1 text-left" onClick={() => setEditing(r)}>
                  <p className="flex items-center gap-2 truncate text-sm font-medium">
                    {r.description} {!r.active && <Badge>Pausada</Badge>}
                  </p>
                  <p className="line-clamp-2 text-xs text-ink-3">
                    {FREQUENCY_LABELS[r.frequency]} · {describe(r)}
                    {r.active && next ? ` · próxima ${formatDate(next)}` : ''}
                  </p>
                </button>
                <span className={cx('text-sm font-semibold num', r.kind === 'income' && 'text-income')}>{formatBRL(r.amount_cents)}</span>
                <IconButton label="Excluir" onClick={() => remove(r)}>
                  <Trash2 size={16} />
                </IconButton>
              </div>
            );
          })}
        </div>
      )}
      {editing && <RecurrenceEditor rec={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function RecurrenceEditor({ rec, onClose }: { rec?: Recurrence; onClose: () => void }) {
  const { data } = useStore();
  const actions = useActions();
  const { toast } = useFeedback();
  const [kind, setKind] = useState<'income' | 'expense'>(rec?.kind ?? 'expense');
  const [description, setDescription] = useState(rec?.description ?? '');
  const [amount, setAmount] = useState(rec ? centsToInput(rec.amount_cents) : '');
  const [categoryId, setCategoryId] = useState(rec?.category_id ?? '');
  const [payment, setPayment] = useState<PaymentMethod | ''>(rec?.payment_method ?? '');
  const [frequency, setFrequency] = useState<Frequency>(rec?.frequency ?? 'monthly');
  const [dueDay, setDueDay] = useState(String(rec?.due_day ?? Number(todayISO().slice(8, 10))));
  const [start, setStart] = useState(rec?.start_date ?? todayISO());
  const [end, setEnd] = useState(rec?.end_date ?? '');
  const [active, setActive] = useState(rec?.active ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const cats = data.categories.filter((c) => c.kind === kind && (!c.archived || c.id === categoryId));

  useEffect(() => {
    if (frequency === 'weekly' && Number(dueDay) > 6) setDueDay('1');
  }, [frequency, dueDay]);

  const save = async () => {
    const e: Record<string, string> = {};
    if (!description.trim()) e.description = 'Informe uma descrição.';
    const p = parseBRL(amount);
    if (!p.ok) e.amount = p.error;
    else if (p.cents <= 0) e.amount = 'O valor deve ser maior que zero.';
    if (!categoryId || !cats.some((c) => c.id === categoryId)) e.category = 'Escolha uma categoria.';
    const day = Number(dueDay);
    if (frequency === 'weekly' ? !(day >= 0 && day <= 6) : !(Number.isInteger(day) && day >= 1 && day <= 31)) e.dueDay = 'Dia inválido.';
    if (!isValidISODate(start)) e.start = 'Data inválida.';
    if (end && (!isValidISODate(end) || end < start)) e.end = 'A data final deve ser depois do início.';
    setErrors(e);
    if (Object.keys(e).length || !p.ok) return;
    const input: RecurrenceInput = {
      kind,
      description: description.trim(),
      amount_cents: p.cents,
      category_id: categoryId,
      payment_method: payment || null,
      frequency,
      due_day: day,
      start_date: start,
      end_date: end || null,
      active,
    };
    setSaving(true);
    try {
      if (rec) await actions.updateRecurrence(rec.id, input);
      else await actions.createRecurrence(input);
      toast(rec ? 'Recorrência atualizada. Previsões futuras foram recalculadas.' : 'Recorrência criada.');
      onClose();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={rec ? 'Editar recorrência' : 'Nova recorrência'}
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            Cancelar
          </Button>
          <Button className="flex-1" onClick={save} loading={saving}>
            Salvar
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Segmented
          value={kind}
          onChange={(k) => {
            setKind(k);
            setCategoryId('');
          }}
          className="flex w-full"
          options={[
            { value: 'expense', label: 'Despesa' },
            { value: 'income', label: 'Receita' },
          ]}
        />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Descrição" error={errors.description} className="col-span-2 sm:col-span-1">
            <input className={inputCls} value={description} maxLength={120} placeholder="Ex.: Aluguel" onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field label="Valor (R$)" error={errors.amount} className="col-span-2 sm:col-span-1">
            <input className={cx(inputCls, 'num')} inputMode="decimal" value={amount} placeholder="0,00" onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} />
          </Field>
          <Field label="Categoria" error={errors.category}>
            <select className={inputCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Escolha…</option>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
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
          <Field label="Frequência">
            <select className={inputCls} value={frequency} onChange={(e) => setFrequency(e.target.value as Frequency)}>
              {Object.entries(FREQUENCY_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label={frequency === 'weekly' ? 'Dia da semana' : 'Dia do vencimento'} error={errors.dueDay} hint={frequency === 'yearly' ? 'No mês da data de início.' : frequency === 'monthly' ? 'Dia 31 vira o último dia em meses curtos.' : undefined}>
            {frequency === 'weekly' ? (
              <select className={inputCls} value={dueDay} onChange={(e) => setDueDay(e.target.value)}>
                {WEEKDAYS.map((w, i) => (
                  <option key={w} value={i}>
                    {w}
                  </option>
                ))}
              </select>
            ) : (
              <input className={inputCls} inputMode="numeric" value={dueDay} onChange={(e) => setDueDay(e.target.value.replace(/\D/g, '').slice(0, 2))} />
            )}
          </Field>
          <Field label="Data de início" error={errors.start}>
            <input type="date" className={inputCls} value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Data final (opcional)" error={errors.end}>
            <input type="date" className={inputCls} value={end} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Ativa (gerar previsões)
        </label>
        {rec && <p className="text-xs text-ink-3">Ao salvar, as previsões futuras ainda pendentes são recalculadas. Lançamentos já pagos não mudam.</p>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Backup
// ---------------------------------------------------------------------------

function BackupSection() {
  const { data } = useStore();
  const actions = useActions();
  const { confirm, toast } = useFeedback();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ backup: BackupFile; summary: Record<string, number> } | null>(null);

  const last = data.household.last_backup_at;

  const doBackup = async () => {
    setBusy(true);
    try {
      await downloadBackup(data);
      await actions.markBackup();
      toast('Backup gerado.');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const res = validateBackup(await f.text());
    if (fileRef.current) fileRef.current.value = '';
    if (!res.ok) return toast(res.error, 'error');
    setPending({ backup: res.backup, summary: res.summary });
  };

  const restore = async () => {
    if (!pending) return;
    const ok = await confirm({
      title: 'Substituir todos os dados?',
      message: 'Todos os dados atuais da casa serão substituídos pelos do arquivo, para os dois usuários. Antes disso, um backup do estado atual será gerado automaticamente.',
      confirmLabel: 'Restaurar',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await downloadBackup(data, '-antes-da-restauracao');
      await actions.restore(pending.backup);
      toast('Backup restaurado com sucesso.');
      setPending(null);
    } catch (e) {
      toast(`Falha na restauração. Nada foi alterado. ${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <DatabaseBackup size={16} /> Backup e restauração
        </span>
      }
    >
      <p className="text-sm text-ink-2">
        Os dados ficam salvos no banco online e sincronizados entre os aparelhos. Mesmo assim, guarde um backup de vez em quando (por exemplo, no iCloud Drive) para se proteger de exclusões acidentais.
      </p>
      <p className="mt-2 text-xs text-ink-3">Último backup: {last ? new Date(last).toLocaleString('pt-BR') : 'nunca'}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={doBackup} loading={busy}>
          <DatabaseBackup size={16} /> Fazer backup agora
        </Button>
        <Button variant="secondary" onClick={() => fileRef.current?.click()} disabled={busy}>
          <Upload size={16} /> Restaurar de arquivo
        </Button>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => onFile(e.target.files?.[0])} />
      </div>
      {pending && (
        <div className="mt-4 rounded-xl border border-warn/40 bg-warn/10 p-4 text-sm">
          <p className="font-medium">Arquivo válido · exportado em {new Date(pending.backup.exported_at).toLocaleString('pt-BR')}</p>
          <ul className="mt-2 grid grid-cols-2 gap-1 text-ink-2">
            {Object.entries(pending.summary).map(([k, v]) => (
              <li key={k}>
                {k}: <span className="font-medium text-ink num">{v}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2">
            <Button variant="secondary" onClick={() => setPending(null)}>
              Cancelar
            </Button>
            <Button variant="danger" onClick={restore} loading={busy}>
              Restaurar estes dados
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Geral: compartilhamento, tema, conta
// ---------------------------------------------------------------------------

type Theme = 'system' | 'light' | 'dark';

export function applyTheme(t: Theme) {
  localStorage.setItem('fc-theme', t);
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

function General() {
  const { data } = useStore();
  const actions = useActions();
  const { confirm, toast } = useFeedback();
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('fc-theme') as Theme) || 'system');
  const [name, setName] = useState(data.household.name);
  const [email, setEmail] = useState('');
  const [members, setMembers] = useState<number | null>(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: u }) => setEmail(u.user?.email ?? ''));
    supabase
      .from('household_members')
      .select('user_id', { count: 'exact', head: true })
      .eq('household_id', data.household.id)
      .then(({ count }) => setMembers(count ?? null));
  }, [data.household.id]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data.household.invite_code);
      toast('Código copiado.');
    } catch {
      toast(`Código: ${data.household.invite_code}`, 'info');
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card
        title={
          <span className="flex items-center gap-2">
            <Users size={16} /> Compartilhar com a família
          </span>
        }
      >
        <p className="text-sm text-ink-2">
          Para que outra pessoa use os mesmos dados: ela cria uma conta no app, escolhe “Tenho um código” e digita o código abaixo.
          {members !== null && ` Pessoas com acesso: ${members}.`}
        </p>
        <div className="mt-3 flex items-center gap-2">
          <code className="flex-1 rounded-xl bg-surface-2 px-4 py-3 text-center text-lg font-semibold tracking-[0.3em]">{data.household.invite_code}</code>
          <IconButton label="Copiar código" onClick={copy}>
            <Copy size={18} />
          </IconButton>
          <IconButton
            label="Gerar novo código"
            onClick={async () => {
              if (await confirm({ title: 'Gerar novo código?', message: 'O código atual deixa de funcionar. Quem já tem acesso continua com acesso.', confirmLabel: 'Gerar' }))
                actions.rotateInvite().then(() => toast('Novo código gerado.'), (e) => toast(e.message, 'error'));
            }}
          >
            <RefreshCw size={18} />
          </IconButton>
        </div>
        <div className="mt-4 flex items-end gap-2">
          <Field label="Nome da casa" className="flex-1">
            <input className={inputCls} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Button
            variant="secondary"
            disabled={!name.trim() || name.trim() === data.household.name}
            onClick={() => actions.renameHousehold(name.trim()).then(() => toast('Nome atualizado.'), (e) => toast(e.message, 'error'))}
          >
            Salvar
          </Button>
        </div>
      </Card>

      <Card title="Aparência">
        <Segmented
          value={theme}
          onChange={(t) => {
            setTheme(t);
            applyTheme(t);
          }}
          options={[
            { value: 'system', label: <span className="flex items-center gap-1.5"><Monitor size={14} /> Sistema</span> },
            { value: 'light', label: <span className="flex items-center gap-1.5"><Sun size={14} /> Claro</span> },
            { value: 'dark', label: <span className="flex items-center gap-1.5"><Moon size={14} /> Escuro</span> },
          ]}
        />
        <div className="mt-5 border-t border-line pt-4">
          <p className="text-xs text-ink-3">Conectado como</p>
          <p className="mb-3 text-sm font-medium">{email}</p>
          <Button
            variant="secondary"
            onClick={async () => {
              if (await confirm({ title: 'Sair da conta?', confirmLabel: 'Sair' })) supabase.auth.signOut();
            }}
          >
            <LogOut size={16} /> Sair
          </Button>
        </div>
      </Card>
    </div>
  );
}
