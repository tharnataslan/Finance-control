import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, BarChart3, Bell, Database, FolderOpen, Landmark, LogOut, RefreshCw, Scale, Tags } from 'lucide-react';
import { addMonths, lastMonths, todayISO } from '../lib/dates';
import {
  alerts, categoryDistribution, compareWithPrevious, currentBalance, investedAt, monthSummary, wealthEvolution, wealthSummary,
} from '../domain/finance';
import { newId } from '../domain/ids';
import { adjustBalance, put, remove } from '../domain/operations';
import { SETTINGS_ID, type Category, type Investment, type InvestmentType } from '../domain/types';
import { useStore } from '../app/store';
import { useUI } from '../app/ui';
import { useAuth } from '../app/auth';
import { createBackup, parseBackup, restoreChanges, type BackupFile } from '../app/backup';
import { openLocalDB } from '../sync/localdb';
import { Button, Empty, Field, Money, MoneyInput, MonthSwitcher, Row, Screen, Section, Segmented, Sheet, cx, inputCls, useAsk, useToast } from '../ui/kit';
import { CategoryBars, LineChart, PairedColumns } from '../ui/charts';
import { brl, dateBR, monthName, monthShortLabel, pct } from '../ui/format';
import { CATEGORY_COLORS, CATEGORY_ICONS, CategoryIcon } from '../components/icons';
import { TxRow, categoryOf } from '../components/common';
import { SyncBadge } from '../components/SyncBadge';
import { alertText } from './Home';

const Icon = ({ children }: { children: React.ReactNode }) => (
  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-fill text-ink2" aria-hidden>{children}</span>
);

export function More() {
  const { route, go } = useUI();
  const { status, conflicts, ledger } = useStore();
  const sub = route[1];
  if (sub === 'patrimonio') return <Wealth />;
  if (sub === 'relatorios') return <Reports />;
  if (sub === 'pendencias') return <Pending />;
  if (sub === 'categorias') return <Categories />;
  if (sub === 'saldo') return <Balance />;
  if (sub === 'backup') return <Backup />;
  if (sub === 'conflitos') return <Conflicts />;
  if (sub === 'conta') return <Account />;
  const nAlerts = alerts(ledger).length;
  return (
    <Screen title="Mais" right={<SyncBadge />}>
      {conflicts.length > 0 && (
        <Section>
          <Row icon={<Icon><AlertTriangle size={18} className="text-neg" /></Icon>} title="Conflitos de sincronização" subtitle="Os dois celulares alteraram o mesmo dado" value={String(conflicts.length)} tone="neg" onClick={() => go('mais/conflitos')} chevron />
        </Section>
      )}
      <Section>
        <Row icon={<Icon><Landmark size={18} /></Icon>} title="Patrimônio" onClick={() => go('mais/patrimonio')} chevron />
        <Row icon={<Icon><BarChart3 size={18} /></Icon>} title="Relatórios" onClick={() => go('mais/relatorios')} chevron />
        <Row icon={<Icon><Bell size={18} /></Icon>} title="Pendências e alertas" value={nAlerts ? String(nAlerts) : undefined} tone={nAlerts ? 'warn' : undefined} onClick={() => go('mais/pendencias')} chevron />
      </Section>
      <Section title="Configurações">
        <Row icon={<Icon><Scale size={18} /></Icon>} title="Saldo inicial e ajustes" onClick={() => go('mais/saldo')} chevron />
        <Row icon={<Icon><Tags size={18} /></Icon>} title="Categorias" onClick={() => go('mais/categorias')} chevron />
        <Row icon={<Icon><Database size={18} /></Icon>} title="Backup e restauração" onClick={() => go('mais/backup')} chevron />
        <Row icon={<Icon><RefreshCw size={18} /></Icon>} title="Conta e sincronização" subtitle={status.pending ? `${status.pending} alteração(ões) a enviar` : undefined} onClick={() => go('mais/conta')} chevron />
      </Section>
    </Screen>
  );
}

/* ------------------------------ Patrimônio ------------------------------ */

function Wealth() {
  const { ledger, state, commit } = useStore();
  const { go } = useUI();
  const ask = useAsk();
  const [form, setForm] = useState<InvestmentType | null>(null);
  const w = wealthSummary(ledger);
  const months = lastMonths(ledger.currentMonth, 12);
  const ev = wealthEvolution(ledger, months);
  const entries = [...state.investments].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const label = { contribution: 'Aporte', withdrawal: 'Resgate', valuation: 'Atualização do valor' };
  return (
    <Screen title="Patrimônio" back={() => go('mais')}>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-surface p-4"><div className="text-[13px] text-ink2">Investido</div><Money cents={w.invested} className="mt-1 block text-[22px] font-semibold" /></div>
        <div className="rounded-2xl bg-surface p-4"><div className="text-[13px] text-ink2">Patrimônio líquido</div><Money cents={w.netWorth} tone={w.netWorth < 0 ? 'neg' : 'none'} className="mt-1 block text-[22px] font-semibold" /></div>
      </div>
      <Section>
        <Row title="Saldo disponível" value={brl(w.balance)} tone="muted" />
        <Row title="Patrimônio investido" value={brl(w.invested)} tone="muted" />
        <Row title="Obrigações no cartão" subtitle="Faturas em aberto e parcelas futuras" value={`− ${brl(w.obligations)}`} tone="muted" />
        <Row title="Patrimônio líquido" value={<Money cents={w.netWorth} tone="none" />} />
      </Section>
      <div className="grid grid-cols-3 gap-2">
        <Button variant="secondary" small onClick={() => setForm('contribution')}>Aporte</Button>
        <Button variant="secondary" small onClick={() => setForm('withdrawal')}>Resgate</Button>
        <Button variant="secondary" small onClick={() => setForm('valuation')}>Atualizar valor</Button>
      </div>
      <Section title="Evolução do investido (12 meses)">
        {state.investments.length ? <LineChart data={ev.map((e) => ({ label: monthShortLabel(e.month, false), v: e.invested }))} label="Patrimônio investido por mês" /> : <Empty>Registre o valor investido atual em “Atualizar valor”.</Empty>}
      </Section>
      {entries.length > 0 && (
        <Section title="Movimentações">
          {entries.map((e) => (
            <Row key={e.id} title={label[e.type]} subtitle={[dateBR(e.date), e.type !== 'valuation' && !e.affectsBalance && 'fora do saldo disponível', e.notes].filter(Boolean).join(' · ')}
              value={e.type === 'valuation' ? brl(e.amountCents) : `${e.type === 'contribution' ? '+' : '−'} ${brl(e.amountCents)}`}
              onClick={async () => {
                if (await ask({ title: `Excluir ${label[e.type].toLowerCase()}?`, message: `${brl(e.amountCents)} em ${dateBR(e.date)}`, choices: [{ value: 'y', label: 'Excluir', danger: true }] })) await commit([remove('investments', e)]);
              }} />
          ))}
        </Section>
      )}
      <p className="px-1 text-[13px] text-ink2">Aporte com dinheiro disponível reduz o saldo e aumenta o investido. Resgate faz o inverso. Atualizar valor registra valorização ou desvalorização e não altera o saldo. Nada disso conta como receita ou despesa.</p>
      {form && <InvestmentSheet type={form} onClose={() => setForm(null)} />}
    </Screen>
  );
}

function InvestmentSheet({ type, onClose }: { type: InvestmentType; onClose: () => void }) {
  const { commit, ledger } = useStore();
  const toast = useToast();
  const current = wealthSummary(ledger).invested;
  const [amount, setAmount] = useState(type === 'valuation' ? current : 0);
  const [date, setDate] = useState(todayISO());
  const [affects, setAffects] = useState(true);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const title = { contribution: 'Novo aporte', withdrawal: 'Novo resgate', valuation: 'Atualizar valor investido' }[type];
  async function save() {
    if (amount <= 0 && type !== 'valuation') return;
    if (type === 'withdrawal') {
      const available = investedAt(ledger, date);
      if (amount > available) return setError(`O resgate não pode ser maior que o patrimônio registrado nessa data (${brl(available)}). Registre antes o aporte ou atualize o valor investido.`);
    }
    const rec: Investment = { id: newId(), createdAt: new Date().toISOString(), type, amountCents: amount, date, affectsBalance: type === 'valuation' ? false : affects, notes: notes.trim() };
    await commit([put('investments', rec)]);
    toast('Registrado');
    onClose();
  }
  return (
    <Sheet open onClose={onClose} title={title} footer={<Button full onClick={save}>Salvar</Button>}>
      <div className="space-y-3">
        <Field label={type === 'valuation' ? 'Valor total investido hoje' : 'Valor'} hint={type === 'valuation' ? `Valor atual registrado: ${brl(current)}` : undefined}>
          <MoneyInput label="Valor" value={amount} onChange={setAmount} autoFocus />
        </Field>
        <Field label="Data"><input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        {type !== 'valuation' && (
          <label className="flex min-h-12 items-center justify-between rounded-xl bg-surface px-3">
            <span>{type === 'contribution' ? 'Saiu do saldo disponível' : 'Voltou para o saldo disponível'}</span>
            <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent)]" checked={affects} onChange={(e) => setAffects(e.target.checked)} />
          </label>
        )}
        <Field label="Observações"><input className={inputCls} value={notes} maxLength={200} onChange={(e) => setNotes(e.target.value)} /></Field>
        {error && <p className="px-1 text-[14px] text-neg">{error}</p>}
      </div>
    </Sheet>
  );
}

/* ------------------------------ Relatórios ------------------------------ */

function Delta({ v, invert }: { v: number | null; invert?: boolean }) {
  if (v === null) return <span className="text-ink3">—</span>;
  const good = invert ? v <= 0 : v >= 0;
  return <span className={good ? 'text-pos' : 'text-neg'}>{v > 0 ? '+' : ''}{pct(v)}</span>;
}

function Reports() {
  const { ledger } = useStore();
  const { month, setMonth, go } = useUI();
  const s = monthSummary(ledger, month);
  const cmp = compareWithPrevious(ledger, month);
  const dist = categoryDistribution(ledger, month);
  const six = lastMonths(month, 6);
  const twelve = lastMonths(month, 12);
  const summaries = useMemo(() => twelve.map((m) => monthSummary(ledger, m)), [ledger, month]); // eslint-disable-line react-hooks/exhaustive-deps
  const balanceSeries = summaries.map((x) => ({ label: monthShortLabel(x.month, false), v: x.month === ledger.currentMonth ? currentBalance(ledger) : x.closingBalance }));
  const topCats = dist.slice(0, 5).map((d) => d.categoryId);
  const ev = wealthEvolution(ledger, twelve);
  const hasData = ledger.txs.length > 0;
  return (
    <Screen title="Relatórios" back={() => go('mais')}>
      <MonthSwitcher month={month} onChange={setMonth} />
      {!hasData && <Section><Empty>Os relatórios aparecem conforme vocês registrarem movimentações.</Empty></Section>}

      <Section title="Comparação com o mês anterior">
        <Row title="Receitas" subtitle={`${monthName(addMonths(month, -1))}: ${brl(cmp.prev.incomeTotal)}`} value={brl(cmp.cur.incomeTotal)} valueSub={<Delta v={cmp.incomeDeltaPct} />} />
        <Row title="Despesas" subtitle={`${monthName(addMonths(month, -1))}: ${brl(cmp.prev.expenseTotal)}`} value={brl(cmp.cur.expenseTotal)} valueSub={<Delta v={cmp.expenseDeltaPct} invert />} />
        <Row title="Resultado" subtitle={`${monthName(addMonths(month, -1))}: ${brl(cmp.prev.result)}`} value={<Money cents={cmp.cur.result} tone="auto" signed />} />
      </Section>

      <Section title="Indicadores do mês">
        <Row title="Taxa de economia" subtitle="(receitas − despesas) ÷ receitas" value={s.savingsRate === null ? 'Indisponível' : pct(s.savingsRate)} tone={s.savingsRate === null ? 'muted' : s.savingsRate < 0 ? 'neg' : 'pos'} valueSub={s.savingsRate === null ? 'sem receitas' : undefined} />
        <Row title="Renda comprometida" subtitle="despesas ÷ receitas" value={s.committedRate === null ? 'Indisponível' : pct(s.committedRate)} tone={s.committedRate === null ? 'muted' : s.committedRate > 100 ? 'neg' : undefined} valueSub={s.committedRate === null ? 'sem receitas' : undefined} />
      </Section>

      <Section title="Despesas por categoria">
        {dist.length ? <CategoryBars items={dist.map((d) => { const c = categoryOf(ledger, d.categoryId); return { label: c?.name ?? 'Sem categoria', color: c?.color ?? '#8a8f98', cents: d.cents, pct: d.pct }; })} /> : <Empty>Sem despesas neste mês.</Empty>}
      </Section>

      <Section title="Receitas × despesas (6 meses)">
        <PairedColumns data={six.map((m) => { const x = summaries.find((y) => y.month === m) ?? monthSummary(ledger, m); return { label: monthShortLabel(m, false), a: x.incomeTotal, b: x.expenseTotal }; })} labels={['Receitas', 'Despesas']} />
      </Section>

      <Section title="Saldo acumulado (12 meses)">
        <LineChart data={balanceSeries} label="Saldo disponível no fim de cada mês" />
      </Section>

      <Section title="Gastos por categoria (6 meses)">
        {topCats.length === 0 && <Empty>Sem dados suficientes.</Empty>}
        {topCats.map((id) => {
          const c = categoryOf(ledger, id);
          const vals = six.map((m) => (summaries.find((y) => y.month === m) ?? monthSummary(ledger, m)).byCategory.get(id ?? '__none__') ?? 0);
          const max = Math.max(1, ...vals);
          return (
            <div key={id ?? 'none'} className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0">
              <CategoryIcon icon={c?.icon ?? 'tag'} color={c?.color ?? '#8a8f98'} size={30} />
              <div className="min-w-0 flex-1 truncate text-[14px]">{c?.name ?? 'Sem categoria'}</div>
              <svg viewBox="0 0 66 24" className="h-6 w-[66px] shrink-0" role="img" aria-label={`Evolução de ${c?.name}: ${vals.map((v, i) => `${monthShortLabel(six[i], false)} ${brl(v)}`).join(', ')}`}>
                {vals.map((v, i) => <rect key={i} x={i * 11} y={24 - (v / max) * 22} width="8" height={(v / max) * 22} rx="1.5" fill={c?.color ?? '#8a8f98'} opacity={i === 5 ? 1 : 0.45} />)}
              </svg>
              <div className="num w-20 shrink-0 text-right text-[14px]">{brl(vals[5])}</div>
            </div>
          );
        })}
      </Section>

      <Section title="Evolução patrimonial (12 meses)">
        {ev.some((e) => e.invested !== 0) ? <LineChart data={ev.map((e) => ({ label: monthShortLabel(e.month, false), v: e.invested }))} label="Patrimônio investido por mês" color="var(--color-pos)" /> : <Empty>Sem registros de patrimônio.</Empty>}
      </Section>
    </Screen>
  );
}

/* ------------------------------ Pendências ------------------------------ */

function Pending() {
  const { ledger } = useStore();
  const { go, openTx } = useUI();
  const list = alerts(ledger);
  return (
    <Screen title="Pendências" back={() => go('mais')}>
      <Section>
        {list.length === 0 && <Empty>Nenhuma pendência. Tudo em dia.</Empty>}
        {list.map((a, i) => (
          <Row key={i} icon={<AlertTriangle size={18} className={cx('shrink-0', a.priority <= 2 ? 'text-neg' : 'text-warn')} aria-hidden />} title={a.title} subtitle={alertText(a)}
            onClick={() => (a.tx ? openTx(a.tx) : a.invoice ? go(`cartao/${a.invoice.cardId}/${a.invoice.month}`) : a.type.startsWith('budget') ? go('planejamento/orcamento') : a.type === 'withdrawal_uncovered' ? go('mais/patrimonio') : go('planejamento/projecao'))} chevron />
        ))}
      </Section>
      <p className="px-1 text-[13px] text-ink2">Alertas internos: contas atrasadas ou que vencem em até 5 dias, faturas, receitas a confirmar, orçamento perto do limite (80%) ou ultrapassado e previsão de saldo negativo nos próximos 12 meses.</p>
    </Screen>
  );
}

/* ------------------------------ Categorias ------------------------------ */

function Categories() {
  const { state } = useStore();
  const { go } = useUI();
  const [kind, setKind] = useState<'expense' | 'income'>('expense');
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const list = state.categories.filter((c) => c.kind === kind);
  return (
    <Screen title="Categorias" back={() => go('mais')}>
      <Segmented label="Tipo" value={kind} onChange={setKind} options={[{ value: 'expense', label: 'Despesas' }, { value: 'income', label: 'Receitas' }]} />
      <Section>
        {list.filter((c) => !c.archived).map((c) => <Row key={c.id} icon={<CategoryIcon icon={c.icon} color={c.color} />} title={c.name} onClick={() => setEditing(c)} chevron />)}
      </Section>
      <Button variant="secondary" full onClick={() => setEditing('new')}>Nova categoria</Button>
      {list.some((c) => c.archived) && (
        <Section title="Arquivadas">
          {list.filter((c) => c.archived).map((c) => <Row key={c.id} icon={<CategoryIcon icon={c.icon} color={c.color} />} title={c.name} onClick={() => setEditing(c)} chevron />)}
        </Section>
      )}
      <p className="px-1 text-[13px] text-ink2">Arquivar esconde a categoria dos formulários, mas mantém todos os lançamentos antigos.</p>
      {editing && <CategorySheet cat={editing === 'new' ? null : editing} kind={kind} onClose={() => setEditing(null)} />}
    </Screen>
  );
}

function CategorySheet({ cat, kind, onClose }: { cat: Category | null; kind: 'income' | 'expense'; onClose: () => void }) {
  const { commit, state } = useStore();
  const [name, setName] = useState(cat?.name ?? '');
  const [color, setColor] = useState(cat?.color ?? CATEGORY_COLORS[0]);
  const [icon, setIcon] = useState(cat?.icon ?? 'tag');
  const [error, setError] = useState<string | null>(null);
  async function save(archived = cat?.archived ?? false) {
    if (!name.trim()) return setError('Informe o nome.');
    const dup = state.categories.find((c) => c.kind === (cat?.kind ?? kind) && c.id !== cat?.id && !c.archived && c.name.toLowerCase() === name.trim().toLowerCase());
    if (dup && !archived) return setError('Já existe uma categoria com esse nome.');
    const maxSort = Math.max(0, ...state.categories.map((c) => c.sort));
    await commit([put('categories', { id: cat?.id ?? newId(), createdAt: cat?.createdAt ?? new Date().toISOString(), kind: cat?.kind ?? kind, name: name.trim(), color, icon, archived, budgetCents: archived ? null : cat?.budgetCents ?? null, sort: cat?.sort ?? maxSort + 1 })]);
    onClose();
  }
  return (
    <Sheet open onClose={onClose} title={cat ? 'Editar categoria' : 'Nova categoria'} footer={<Button full onClick={() => save()}>Salvar</Button>}>
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <CategoryIcon icon={icon} color={color} size={44} />
          <input className={inputCls} aria-label="Nome" value={name} maxLength={40} placeholder="Nome" onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <div className="mb-1 px-1 text-[13px] text-ink2">Cor</div>
          <div className="flex flex-wrap gap-2">
            {CATEGORY_COLORS.map((c) => (
              <button key={c} type="button" aria-label={`Cor ${c}`} aria-pressed={c === color} onClick={() => setColor(c)} className={cx('h-9 w-9 rounded-full border-2', c === color ? 'border-ink' : 'border-transparent')} style={{ background: c }} />
            ))}
          </div>
        </div>
        <div>
          <div className="mb-1 px-1 text-[13px] text-ink2">Ícone</div>
          <div className="grid grid-cols-8 gap-1.5">
            {Object.keys(CATEGORY_ICONS).map((k) => (
              <button key={k} type="button" aria-label={`Ícone ${k}`} aria-pressed={k === icon} onClick={() => setIcon(k)} className={cx('flex h-10 items-center justify-center rounded-lg border', k === icon ? 'border-accent' : 'border-transparent')}>
                <CategoryIcon icon={k} color={k === icon ? color : '#8a8f98'} size={30} />
              </button>
            ))}
          </div>
        </div>
        {error && <p className="px-1 text-[14px] text-neg">{error}</p>}
        {cat && <Button variant={cat.archived ? 'secondary' : 'danger'} full onClick={() => save(!cat.archived)}>{cat.archived ? 'Reativar categoria' : 'Arquivar categoria'}</Button>}
      </div>
    </Sheet>
  );
}

/* ------------------------------ Saldo ------------------------------ */

function Balance() {
  const { ledger, state, commit } = useStore();
  const { go, openTx } = useUI();
  const toast = useToast();
  const settings = state.settings ?? { id: SETTINGS_ID, createdAt: new Date().toISOString(), initialBalanceCents: 0, monthlyBudgetCents: null };
  const [initial, setInitial] = useState(settings.initialBalanceCents);
  const balance = currentBalance(ledger);
  const [target, setTarget] = useState(balance);
  const adjustments = ledger.txs.filter((t) => t.kind === 'adjustment').reverse();
  return (
    <Screen title="Saldo" back={() => go('mais')}>
      <Section title="Saldo inicial">
        <div className="space-y-3 p-4">
          <p className="text-[13px] text-ink2">Quanto vocês tinham disponível (somando todas as contas) antes do primeiro lançamento no app. Não conta como receita.</p>
          <MoneyInput label="Saldo inicial" value={initial} onChange={setInitial} allowNegative />
          <Button full disabled={initial === settings.initialBalanceCents} onClick={async () => { await commit([put('settings', { ...settings, initialBalanceCents: initial })]); toast('Saldo inicial salvo'); }}>Salvar saldo inicial</Button>
        </div>
      </Section>
      <Section title="Corrigir saldo atual">
        <div className="space-y-3 p-4">
          <p className="text-[13px] text-ink2">Saldo atual no app: <b className="num">{brl(balance)}</b>. Se o valor real nas contas for diferente, informe-o e o app registra um ajuste (não é receita nem despesa).</p>
          <MoneyInput label="Saldo real" value={target} onChange={setTarget} allowNegative />
          <Button full variant="secondary" disabled={target === balance} onClick={async () => { await commit(adjustBalance(balance, target, todayISO())); toast('Ajuste registrado'); }}>Registrar ajuste de {brl(target - balance)}</Button>
        </div>
      </Section>
      {adjustments.length > 0 && <Section title="Ajustes">{adjustments.map((t) => <TxRow key={t.id} ledger={ledger} tx={t} showDate onClick={() => openTx(t)} />)}</Section>}
    </Screen>
  );
}

/* ------------------------------ Backup ------------------------------ */

function Backup() {
  const { go } = useUI();
  const { commit } = useStore();
  const { session } = useAuth();
  const ask = useAsk();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ backup: BackupFile; counts: Record<string, number> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const userId = session!.user.id;

  async function loadRecords() {
    const db = await openLocalDB(userId);
    const rec = await db.getAll('records');
    db.close();
    return rec;
  }
  async function exportFile() {
    const b = createBackup(await loadRecords());
    const blob = new Blob([JSON.stringify(b, null, 2)], { type: 'application/json' });
    const name = `finance-control-backup-${todayISO()}.json`;
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name });
        return;
      } catch { /* cancelado: baixa normalmente */ }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Backup gerado');
  }
  async function onFile(f: File) {
    setError(null);
    const r = parseBackup(await f.text());
    if (!r.ok) return setError(r.error);
    setPreview({ backup: r.backup, counts: r.counts });
  }
  async function restore() {
    if (!preview) return;
    const ok = await ask({ title: 'Substituir todos os dados?', message: 'Os dados atuais dos dois celulares serão substituídos pelo conteúdo do backup. Recomenda-se gerar um backup atual antes.', choices: [{ value: 'y', label: 'Restaurar backup', danger: true }] });
    if (!ok) return;
    await commit(restoreChanges(preview.backup, await loadRecords()));
    setPreview(null);
    toast('Backup restaurado');
  }
  const labels: Record<string, string> = { transactions: 'Lançamentos', recurrences: 'Recorrências', cards: 'Cartões', categories: 'Categorias', invoice_payments: 'Pagamentos de fatura', investments: 'Patrimônio', goals: 'Metas', settings: 'Configurações' };
  return (
    <Screen title="Backup" back={() => go('mais')}>
      <Section title="Gerar backup">
        <div className="space-y-3 p-4">
          <p className="text-[13px] text-ink2">Arquivo JSON com todos os dados, para guardar em local seguro (ex.: iCloud Drive ou Google Drive). Não é um relatório.</p>
          <Button full onClick={exportFile}>Gerar arquivo de backup</Button>
        </div>
      </Section>
      <Section title="Restaurar backup">
        <div className="space-y-3 p-4">
          <p className="text-[13px] text-ink2">O arquivo é verificado antes. Nada é alterado sem sua confirmação.</p>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          <Button full variant="secondary" onClick={() => fileRef.current?.click()}><FolderOpen size={18} /> Escolher arquivo</Button>
          {error && <p className="text-[14px] text-neg" role="alert">{error}</p>}
          {preview && (
            <div className="space-y-2 rounded-xl bg-fill p-3 text-[14px]">
              <div>Backup de {dateBR(preview.backup.exportedAt.slice(0, 10))}:</div>
              <ul className="text-ink2">{Object.entries(preview.counts).filter(([, n]) => n > 0).map(([t, n]) => <li key={t}>{labels[t]}: {n}</li>)}</ul>
              <Button full variant="danger" onClick={restore}>Restaurar este backup</Button>
            </div>
          )}
        </div>
      </Section>
    </Screen>
  );
}

/* ------------------------------ Conflitos ------------------------------ */

const FIELD_LABELS: Record<string, string> = { amountCents: 'Valor', description: 'Descrição', date: 'Data', categoryId: 'Categoria', status: 'Situação', notes: 'Observações', cardId: 'Cartão', installments: 'Parcelas', name: 'Nome', limitCents: 'Limite', targetCents: 'Valor desejado', savedCents: 'Acumulado' };
const TABLE_LABELS: Record<string, string> = { transactions: 'Lançamento', recurrences: 'Recorrência', cards: 'Cartão', categories: 'Categoria', invoice_payments: 'Pagamento de fatura', investments: 'Patrimônio', goals: 'Meta', settings: 'Configurações' };

function fmtValue(k: string, v: unknown) {
  if (v === null || v === undefined || v === '') return '—';
  if (k.endsWith('Cents') && typeof v === 'number') return brl(v);
  if (k === 'status') return v === 'paid' ? 'pago/recebido' : 'pendente';
  if (k === 'date' && typeof v === 'string') return dateBR(v);
  return String(v);
}

function Conflicts() {
  const { conflicts, resolveConflict, ledger } = useStore();
  const { go } = useUI();
  return (
    <Screen title="Conflitos" back={() => go('mais')}>
      {conflicts.length === 0 && <Section><Empty>Nenhum conflito.</Empty></Section>}
      {conflicts.map((c) => {
        const title = (c.local.description as string) || (c.local.name as string) || TABLE_LABELS[c.table];
        return (
          <Section key={c.key} title={TABLE_LABELS[c.table]}>
            <div className="space-y-3 p-4">
              <div className="text-[15px] font-medium">{title}</div>
              {c.reason === 'rejected' ? (
                <p className="text-[14px] text-ink2">O servidor recusou esta alteração ({c.message}). Descarte-a para continuar sincronizando.</p>
              ) : c.reason === 'deleted_remotely' ? (
                <p className="text-[14px] text-ink2">Foi excluído no outro celular, mas alterado neste.</p>
              ) : c.reason === 'edited_remotely_deleted_locally' ? (
                <p className="text-[14px] text-ink2">Foi excluído neste celular, mas alterado no outro.</p>
              ) : (
                <div className="space-y-1 text-[14px]">
                  {c.fields.map((f) => (
                    <div key={f} className="grid grid-cols-3 gap-2">
                      <span className="text-ink2">{FIELD_LABELS[f] ?? f}</span>
                      <span>Este: <b>{f === 'categoryId' ? categoryOf(ledger, c.local[f] as string)?.name ?? '—' : fmtValue(f, c.local[f])}</b></span>
                      <span>Outro: <b>{f === 'categoryId' ? categoryOf(ledger, (c.remote?.[f] as string) ?? null)?.name ?? '—' : fmtValue(f, c.remote?.[f])}</b></span>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                {c.reason === 'rejected' ? (
                  <Button variant="danger" onClick={() => resolveConflict(c.key, 'theirs')}>Descartar alteração</Button>
                ) : (
                  <>
                    <Button variant="secondary" onClick={() => resolveConflict(c.key, 'mine')}>{c.localDeleted ? 'Manter excluído' : 'Manter a deste celular'}</Button>
                    <Button variant="secondary" onClick={() => resolveConflict(c.key, 'theirs')}>{c.remoteDeleted ? 'Aceitar exclusão' : 'Usar a do outro celular'}</Button>
                  </>
                )}
              </div>
            </div>
          </Section>
        );
      })}
    </Screen>
  );
}

/* ------------------------------ Conta ------------------------------ */

function Account() {
  const { go } = useUI();
  const { session } = useAuth();
  const { status, syncNow, signOut } = useStore();
  const ask = useAsk();
  const last = status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleString('pt-BR') : 'ainda não';
  async function doSignOut() {
    const ok = await ask({ title: 'Sair da conta?', message: 'Os dados ficam salvos na nuvem e são apagados deste aparelho.', choices: [{ value: 'y', label: 'Sair', danger: true }] });
    if (!ok) return;
    const r = await signOut();
    if (!r.ok) {
      const force = await ask({ title: 'Alterações não enviadas', message: `${r.pending} alteração(ões) ainda não chegaram à nuvem (sem internet?). Se sair agora, elas serão perdidas.`, choices: [{ value: 'y', label: 'Sair e descartar', danger: true }] });
      if (force) await signOut({ force: true });
    }
  }
  return (
    <Screen title="Conta" back={() => go('mais')}>
      <Section>
        <Row title="Conta" value={session?.user.email ?? ''} tone="muted" />
        <Row title="Última sincronização" value={last} tone="muted" />
        <Row title="Alterações a enviar" value={String(status.pending)} tone="muted" />
        <Row title="Estado" value={{ idle: 'ok', syncing: 'sincronizando', offline: 'offline', auth: 'sessão expirada', error: 'erro' }[status.state]} valueSub={status.state === 'error' ? status.message : undefined} tone="muted" />
      </Section>
      <Button variant="secondary" full onClick={syncNow}><RefreshCw size={18} /> Sincronizar agora</Button>
      <Button variant="danger" full onClick={doSignOut}><LogOut size={18} /> Sair</Button>
      <p className="px-1 text-[13px] text-ink2">Use a mesma conta nos dois celulares. Lançamentos feitos sem internet ficam guardados no aparelho e são enviados automaticamente quando a conexão voltar.</p>
      <p className="px-1 text-[12px] text-ink3">Finance Control v2.0.0</p>
    </Screen>
  );
}
