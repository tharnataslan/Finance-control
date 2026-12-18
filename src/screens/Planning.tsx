import { useState } from 'react';
import { Plus } from 'lucide-react';
import { budget, goalProgress, projection, monthSummary } from '../domain/finance';
import { newId } from '../domain/ids';
import { put, remove } from '../domain/operations';
import { SETTINGS_ID, type Category, type Goal } from '../domain/types';
import { useStore } from '../app/store';
import { useUI } from '../app/ui';
import { Button, Empty, Field, Money, MoneyInput, MonthSwitcher, Progress, Row, Screen, Section, Segmented, Sheet, inputCls, useAsk, useToast } from '../ui/kit';
import { LineChart } from '../ui/charts';
import { brl, dateBR, monthName, monthShortLabel } from '../ui/format';
import { CategoryIcon } from '../components/icons';
import { SyncBadge } from '../components/SyncBadge';

type Tab = 'orcamento' | 'projecao' | 'metas';

export function Planning() {
  const { route, go } = useUI();
  const tab = (route[1] as Tab) || 'orcamento';
  return (
    <Screen title="Planejamento" right={<SyncBadge />}>
      <Segmented label="Seção" value={tab} onChange={(t) => go(`planejamento/${t}`)}
        options={[{ value: 'orcamento', label: 'Orçamento' }, { value: 'projecao', label: 'Projeção' }, { value: 'metas', label: 'Metas' }]} />
      {tab === 'orcamento' && <Budget />}
      {tab === 'projecao' && <Projection />}
      {tab === 'metas' && <Goals />}
    </Screen>
  );
}

function Budget() {
  const { ledger, state, commit } = useStore();
  const { month, setMonth } = useUI();
  const [editGeneral, setEditGeneral] = useState(false);
  const [editCat, setEditCat] = useState<Category | null>(null);
  const [picking, setPicking] = useState(false);
  const b = budget(ledger, month);
  const s = monthSummary(ledger, month);
  const settings = state.settings ?? { id: SETTINGS_ID, createdAt: new Date().toISOString(), initialBalanceCents: 0, monthlyBudgetCents: null };
  const withoutLimit = state.categories.filter((c) => c.kind === 'expense' && !c.archived && !(c.budgetCents && c.budgetCents > 0));
  return (
    <>
      <MonthSwitcher month={month} onChange={setMonth} />
      <Section title="Limite geral mensal">
        {b.general ? (
          <button className="block w-full px-4 py-3 text-left" onClick={() => setEditGeneral(true)}>
            <BudgetBody planned={b.general.limitCents} used={b.general.usedCents} remaining={b.general.remainingCents} pct={b.general.pct} state={b.general.state} label="Orçamento geral" />
          </button>
        ) : (
          <Row title="Definir limite geral" subtitle={`Despesas do mês: ${brl(s.expenseTotal)}`} onClick={() => setEditGeneral(true)} chevron />
        )}
      </Section>

      <Section title="Limites por categoria" action={withoutLimit.length > 0 && <button className="flex min-h-9 items-center gap-1 px-1 text-[14px] text-accent" onClick={() => setPicking(true)}><Plus size={16} /> Adicionar</button>}>
        {b.categories.length === 0 && <Empty>Opcional. Defina limites só para as categorias que quiser acompanhar.</Empty>}
        {b.categories.map((line) => {
          const c = ledger.categoriesById.get(line.categoryId!)!;
          return (
            <button key={c.id} className="flex w-full gap-3 border-b border-line px-4 py-3 text-left last:border-b-0" onClick={() => setEditCat(c)}>
              <CategoryIcon icon={c.icon} color={c.color} />
              <div className="min-w-0 flex-1">
                <div className="mb-1 text-[15px]">{c.name}</div>
                <BudgetBody planned={line.limitCents} used={line.usedCents} remaining={line.remainingCents} pct={line.pct} state={line.state} label={`Orçamento ${c.name}`} />
              </div>
            </button>
          );
        })}
      </Section>
      <p className="px-1 text-[13px] text-ink2">O limite geral e os limites por categoria são controles independentes. Ultrapassar um limite não bloqueia lançamentos. Compras no cartão contam no mês da fatura de cada parcela.</p>

      {editGeneral && (
        <LimitSheet title="Limite geral mensal" value={settings.monthlyBudgetCents} onClose={() => setEditGeneral(false)}
          onSave={(v) => commit([put('settings', { ...settings, monthlyBudgetCents: v })])} />
      )}
      {editCat && (
        <LimitSheet title={`Limite: ${editCat.name}`} value={editCat.budgetCents} onClose={() => setEditCat(null)}
          onSave={(v) => commit([put('categories', { ...editCat, budgetCents: v })])} />
      )}
      {picking && (
        <Sheet open onClose={() => setPicking(false)} title="Escolha a categoria">
          <div className="overflow-hidden rounded-2xl bg-surface">
            {withoutLimit.map((c) => (
              <Row key={c.id} icon={<CategoryIcon icon={c.icon} color={c.color} />} title={c.name} onClick={() => { setPicking(false); setEditCat(c); }} chevron />
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}

function BudgetBody({ planned, used, remaining, pct, state, label }: { planned: number; used: number; remaining: number; pct: number | null; state: 'ok' | 'warning' | 'exceeded'; label: string }) {
  return (
    <div>
      <div className="mb-1.5 grid grid-cols-3 gap-2 text-[12px] text-ink2">
        <div>Planejado<div className="num text-[14px] text-ink">{brl(planned)}</div></div>
        <div>Utilizado<div className="num text-[14px] text-ink">{brl(used)}</div></div>
        <div className="text-right">{remaining >= 0 ? 'Restante' : 'Excedido'}<div className={`num text-[14px] ${remaining < 0 ? 'text-neg' : 'text-ink'}`}>{brl(Math.abs(remaining))}</div></div>
      </div>
      <Progress pct={pct} state={state} label={label} />
      <div className={`mt-1 text-[12px] ${state === 'exceeded' ? 'text-neg' : state === 'warning' ? 'text-warn' : 'text-ink2'}`}>
        {pct === null ? '—' : `${pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% consumido`}{state === 'exceeded' ? ' · ultrapassado' : state === 'warning' ? ' · perto do limite' : ''}
      </div>
    </div>
  );
}

function LimitSheet({ title, value, onSave, onClose }: { title: string; value: number | null; onSave: (v: number | null) => Promise<void>; onClose: () => void }) {
  const [v, setV] = useState(value ?? 0);
  return (
    <Sheet open onClose={onClose} title={title} footer={
      <div className="grid gap-2">
        <Button full onClick={async () => { await onSave(v > 0 ? v : null); onClose(); }}>Salvar</Button>
        {value !== null && <Button variant="danger" full onClick={async () => { await onSave(null); onClose(); }}>Remover limite</Button>}
      </div>
    }>
      <Field label="Valor mensal"><MoneyInput label="Valor mensal" value={v} onChange={setV} autoFocus /></Field>
    </Sheet>
  );
}

function Projection() {
  const { ledger } = useStore();
  const p = projection(ledger, 12);
  const negative = p.find((x) => x.closing < 0);
  return (
    <>
      <div className="rounded-2xl bg-warnbg px-4 py-3 text-[13px] text-warn">
        Valores futuros são estimativas baseadas nos compromissos conhecidos: receitas e despesas recorrentes ou pendentes, faturas e parcelas do cartão.
      </div>
      {negative && <div className="rounded-2xl bg-neg/10 px-4 py-3 text-[14px] text-neg">Previsão de saldo negativo em {monthName(negative.month).toLowerCase()}: {brl(negative.closing)}.</div>}
      <Section title="Saldo previsto">
        <LineChart data={p.map((x) => ({ label: monthShortLabel(x.month, false), v: x.closing }))} label="Saldo previsto nos próximos 12 meses" />
      </Section>
      <Section title="Mês a mês">
        {p.map((x) => (
          <Row key={x.month} title={monthName(x.month)} subtitle={`entradas ${brl(x.inflow)} · saídas ${brl(x.outflow)}`} value={<Money cents={x.closing} tone={x.closing < 0 ? 'neg' : 'none'} />} valueSub="no fechamento" />
        ))}
      </Section>
    </>
  );
}

function Goals() {
  const { state, ledger } = useStore();
  const [editing, setEditing] = useState<Goal | 'new' | null>(null);
  const active = state.goals.filter((g) => !g.archived);
  const archived = state.goals.filter((g) => g.archived);
  return (
    <>
      <Section>
        {active.length === 0 && <Empty>Nenhuma meta. Metas são apenas informativas: não reservam nem descontam o saldo.</Empty>}
        {active.map((g) => {
          const p = goalProgress(g, ledger.today);
          return (
            <button key={g.id} className="block w-full border-b border-line px-4 py-3 text-left last:border-b-0" onClick={() => setEditing(g)}>
              <div className="mb-1 flex items-baseline justify-between gap-2">
                <span className="truncate text-[15px] font-medium">{g.name}</span>
                <span className="num shrink-0 text-[14px]">{p.pct === null ? '—' : `${p.pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}</span>
              </div>
              <Progress pct={p.pct} state="ok" label={`Meta ${g.name}`} />
              <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-[12px] text-ink2">
                <span className="num">{brl(g.savedCents)} de {brl(g.targetCents)}</span>
                {g.deadline && <span>prazo {dateBR(g.deadline)}</span>}
              </div>
              <div className="mt-0.5 text-[12px] text-ink2">
                {g.monthlyCents !== null && <>planejado {brl(g.monthlyCents)}/mês</>}
                {p.neededMonthlyCents !== null && p.remainingCents > 0 && <> · necessário {brl(p.neededMonthlyCents)}/mês</>}
                {p.onTrack === false && <span className="text-warn"> · abaixo do necessário</span>}
                {p.remainingCents === 0 && <span className="text-pos"> · concluída</span>}
              </div>
            </button>
          );
        })}
      </Section>
      <Button variant="secondary" full onClick={() => setEditing('new')}><Plus size={18} /> Nova meta</Button>
      {archived.length > 0 && (
        <Section title="Arquivadas">
          {archived.map((g) => <Row key={g.id} title={g.name} value={brl(g.savedCents)} tone="muted" onClick={() => setEditing(g)} chevron />)}
        </Section>
      )}
      {editing && <GoalSheet goal={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function GoalSheet({ goal, onClose }: { goal: Goal | null; onClose: () => void }) {
  const { commit } = useStore();
  const ask = useAsk();
  const toast = useToast();
  const [name, setName] = useState(goal?.name ?? '');
  const [target, setTarget] = useState(goal?.targetCents ?? 0);
  const [saved, setSaved] = useState(goal?.savedCents ?? 0);
  const [deadline, setDeadline] = useState(goal?.deadline ?? '');
  const [monthly, setMonthly] = useState(goal?.monthlyCents ?? 0);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    if (!name.trim()) return setError('Informe o nome.');
    if (target <= 0) return setError('Informe o valor desejado.');
    await commit([put('goals', { id: goal?.id ?? newId(), createdAt: goal?.createdAt ?? new Date().toISOString(), name: name.trim(), targetCents: target, savedCents: saved, deadline: deadline || null, monthlyCents: monthly > 0 ? monthly : null, archived: goal?.archived ?? false })]);
    toast('Meta salva');
    onClose();
  }
  return (
    <Sheet open onClose={onClose} title={goal ? 'Meta' : 'Nova meta'} footer={<Button full onClick={save}>Salvar</Button>}>
      <div className="space-y-3">
        <Field label="Nome"><input className={inputCls} value={name} maxLength={80} placeholder="Ex.: Reserva de emergência" onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Valor desejado"><MoneyInput label="Valor desejado" value={target} onChange={setTarget} /></Field>
        <Field label="Valor acumulado" hint="Atualize manualmente conforme guardarem."><MoneyInput label="Valor acumulado" value={saved} onChange={setSaved} /></Field>
        <Field label="Prazo"><input type="date" className={inputCls} value={deadline} onChange={(e) => setDeadline(e.target.value)} /></Field>
        <Field label="Contribuição mensal planejada"><MoneyInput label="Contribuição mensal" value={monthly} onChange={setMonthly} /></Field>
        {error && <p className="px-1 text-[14px] text-neg">{error}</p>}
        {goal && (
          <div className="grid grid-cols-2 gap-2 pt-2">
            <Button variant="secondary" onClick={async () => { await commit([put('goals', { ...goal, archived: !goal.archived })]); onClose(); }}>{goal.archived ? 'Reativar' : 'Arquivar'}</Button>
            <Button variant="danger" onClick={async () => {
              if (await ask({ title: 'Excluir meta?', choices: [{ value: 'y', label: 'Excluir', danger: true }] })) { await commit([remove('goals', goal)]); onClose(); }
            }}>Excluir</Button>
          </div>
        )}
      </div>
    </Sheet>
  );
}
