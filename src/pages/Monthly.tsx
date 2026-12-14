import { useMemo, useState } from 'react';
import { AlertTriangle, Copy, OctagonAlert, Pencil, Target } from 'lucide-react';
import { useStore } from '../data/store';
import { useActions } from '../data/actions';
import { budgetStatus, expensesByCategory, groupByMonth, type AlertLevel } from '../finance/calc';
import { addMonths, monthLabel, type MonthKey } from '../lib/dates';
import { centsToInput, formatBRL, formatPercent, parseBRL } from '../lib/money';
import { PageHeader } from '../components/Layout';
import { MonthPicker, usePeriod } from '../components/period';
import { Badge, Button, Card, EmptyState, Field, Modal, ProgressBar, cx, inputCls, useFeedback } from '../components/ui';
import { CategoryIcon } from '../components/icons';

export default function Monthly() {
  const { data } = useStore();
  const { month } = usePeriod();
  const actions = useActions();
  const { toast, confirm } = useFeedback();
  const [editing, setEditing] = useState(false);

  const monthTxs = useMemo(() => groupByMonth(data.transactions).get(month) ?? [], [data.transactions, month]);
  const budget = data.budgets.find((b) => b.month === month);
  const lines = data.budgetCategories.filter((l) => l.month === month);
  const status = budgetStatus(month, monthTxs, budget, data.budgetCategories, data.categories);
  const hasBudget = !!budget || lines.length > 0;
  const prevMonth = addMonths(month, -1);
  const prevHas = data.budgets.some((b) => b.month === prevMonth) || data.budgetCategories.some((l) => l.month === prevMonth);

  // Categorias com gasto mas sem limite definido.
  const unbudgeted = expensesByCategory(monthTxs, data.categories).filter((s) => !lines.some((l) => l.category_id === s.categoryId));

  const alerts: { level: AlertLevel; text: string }[] = [];
  if (status.totalLimit !== null && status.level !== 'ok')
    alerts.push({
      level: status.level,
      text:
        status.level === 'over'
          ? `Orçamento total ultrapassado em ${formatBRL(-(status.remaining ?? 0))}.`
          : `Orçamento total em ${formatPercent(status.usedPct)}. Restam ${formatBRL(status.remaining ?? 0)}.`,
    });
  for (const l of status.lines)
    if (l.level !== 'ok')
      alerts.push({
        level: l.level,
        text: l.level === 'over' ? `${l.name}: ultrapassou o limite em ${formatBRL(-l.remaining)}.` : `${l.name}: ${formatPercent(l.usedPct)} do limite utilizado.`,
      });

  const copyPrev = async () => {
    if (hasBudget && !(await confirm({ title: 'Substituir orçamento?', message: `O orçamento de ${monthLabel(month)} será substituído pelo de ${monthLabel(prevMonth)}.`, confirmLabel: 'Substituir' })))
      return;
    try {
      await actions.copyBudget(prevMonth, month);
      toast('Orçamento copiado.');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Controle mensal"
        subtitle="Planejamento e acompanhamento do orçamento"
        actions={
          <>
            <MonthPicker />
            {prevHas && (
              <Button variant="secondary" onClick={copyPrev}>
                <Copy size={16} /> Copiar mês anterior
              </Button>
            )}
            <Button onClick={() => setEditing(true)}>
              <Pencil size={16} /> {hasBudget ? 'Editar orçamento' : 'Definir orçamento'}
            </Button>
          </>
        }
      />

      {!hasBudget ? (
        <Card>
          <EmptyState
            icon={<Target size={36} />}
            title={`Sem orçamento para ${monthLabel(month)}`}
            text="Defina um limite de gastos, limites por categoria e uma meta de economia. Cada mês tem seu próprio planejamento."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => setEditing(true)}>Definir orçamento</Button>
                {prevHas && (
                  <Button variant="secondary" onClick={copyPrev}>
                    Copiar de {monthLabel(prevMonth)}
                  </Button>
                )}
              </div>
            }
          />
        </Card>
      ) : (
        <>
          {alerts.length > 0 && (
            <div className="space-y-2">
              {alerts.map((a, i) => (
                <div key={i} className={cx('flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm', a.level === 'over' ? 'bg-over/10 text-over' : 'bg-warn/15 text-warn')}>
                  {a.level === 'over' ? <OctagonAlert size={16} /> : <AlertTriangle size={16} />}
                  <span className="font-medium">{a.text}</span>
                </div>
              ))}
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <Card title="Orçamento do mês">
              {status.totalLimit === null ? (
                <p className="text-sm text-ink-2">Sem limite total definido. Gasto realizado: {formatBRL(status.spent)}.</p>
              ) : (
                <>
                  <div className="mb-3 grid grid-cols-3 gap-2">
                    <Stat label="Orçamento" value={formatBRL(status.totalLimit)} />
                    <Stat label="Gasto" value={formatBRL(status.spent)} />
                    <Stat label={status.remaining! >= 0 ? 'Disponível' : 'Excedido'} value={formatBRL(Math.abs(status.remaining!))} tone={status.remaining! < 0 ? 'text-over' : 'text-income'} />
                  </div>
                  <ProgressBar pct={status.usedPct} level={status.level} />
                  <p className="mt-2 text-xs text-ink-3">
                    {formatPercent(status.usedPct)} utilizado · alerta a partir de {status.warnPct}%
                    {status.pending > 0 && ` · ${formatBRL(status.pending)} em despesas pendentes`}
                  </p>
                </>
              )}
            </Card>
            <Card title="Meta de economia">
              {status.savingsGoal === null ? (
                <p className="text-sm text-ink-2">Sem meta definida. Economizado até agora: {formatBRL(status.savings)}.</p>
              ) : (
                <>
                  <div className="mb-3 grid grid-cols-2 gap-2">
                    <Stat label="Meta" value={formatBRL(status.savingsGoal)} />
                    <Stat label="Economizado" value={formatBRL(status.savings)} tone={status.savings >= status.savingsGoal ? 'text-income' : undefined} />
                  </div>
                  <ProgressBar pct={status.savingsGoalPct} color="var(--color-income)" />
                  <p className="mt-2 text-xs text-ink-3">
                    {status.savings >= status.savingsGoal ? 'Meta atingida.' : `Faltam ${formatBRL(status.savingsGoal - status.savings)} (${formatPercent(status.savingsGoalPct)} atingido).`}
                  </p>
                </>
              )}
            </Card>
          </div>

          <Card title="Por categoria">
            {status.lines.length === 0 ? (
              <p className="text-sm text-ink-2">Nenhum limite por categoria. Use “Editar orçamento” para definir.</p>
            ) : (
              <div className="divide-y divide-line">
                {status.lines.map((l) => (
                  <div key={l.categoryId} className="py-3">
                    <div className="mb-2 flex items-center gap-3">
                      <CategoryIcon icon={l.icon} color={l.color} size={32} />
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2 truncate text-sm font-medium">
                          {l.name}
                          {l.level === 'over' && <Badge tone="over">Ultrapassado</Badge>}
                          {l.level === 'warn' && <Badge tone="warn">Atenção</Badge>}
                        </p>
                        <p className="text-xs text-ink-3 num">
                          {formatBRL(l.spent)} de {formatBRL(l.limit)} · {formatPercent(l.usedPct)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className={cx('text-sm font-semibold num', l.remaining < 0 && 'text-over')}>{formatBRL(l.remaining)}</p>
                        <p className="text-[11px] text-ink-3">{l.remaining < 0 ? 'excedido' : 'restante'}</p>
                      </div>
                    </div>
                    <ProgressBar pct={l.usedPct} level={l.level} color={l.color} />
                  </div>
                ))}
              </div>
            )}
            {unbudgeted.length > 0 && (
              <div className="mt-3 border-t border-line pt-3">
                <p className="mb-2 text-xs font-medium text-ink-3">Gastos em categorias sem limite</p>
                {unbudgeted.map((s) => (
                  <p key={s.categoryId} className="flex justify-between py-0.5 text-sm text-ink-2">
                    <span>{s.name}</span>
                    <span className="num">{formatBRL(s.value)}</span>
                  </p>
                ))}
              </div>
            )}
          </Card>
        </>
      )}

      {editing && <BudgetEditor month={month} onClose={() => setEditing(false)} />}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <p className="text-[11px] font-medium text-ink-3">{label}</p>
      <p className={cx('truncate text-base font-semibold num', tone)}>{value}</p>
    </div>
  );
}

function BudgetEditor({ month, onClose }: { month: MonthKey; onClose: () => void }) {
  const { data } = useStore();
  const actions = useActions();
  const { toast } = useFeedback();
  const budget = data.budgets.find((b) => b.month === month);
  const existing = new Map(data.budgetCategories.filter((l) => l.month === month).map((l) => [l.category_id, l.limit_cents]));
  const cats = data.categories.filter((c) => c.kind === 'expense' && (!c.archived || existing.has(c.id)));

  const [total, setTotal] = useState(budget?.total_limit_cents != null ? centsToInput(budget.total_limit_cents) : '');
  const [goal, setGoal] = useState(budget?.savings_goal_cents != null ? centsToInput(budget.savings_goal_cents) : '');
  const [warn, setWarn] = useState(String(budget?.warn_pct ?? 80));
  const [limits, setLimits] = useState<Record<string, string>>(() =>
    Object.fromEntries(cats.map((c) => [c.id, existing.has(c.id) ? centsToInput(existing.get(c.id)!) : ''])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const parseOpt = (v: string, key: string, e: Record<string, string>): number | null => {
    if (!v.trim()) return null;
    const r = parseBRL(v);
    if (!r.ok) e[key] = r.error;
    else if (r.cents < 0) e[key] = 'Use um valor positivo.';
    else return r.cents;
    return null;
  };

  const sumLimits = Object.values(limits).reduce((acc, v) => {
    const r = parseBRL(v);
    return acc + (v.trim() && r.ok && r.cents > 0 ? r.cents : 0);
  }, 0);

  const save = async () => {
    const e: Record<string, string> = {};
    const totalC = parseOpt(total, 'total', e);
    const goalC = parseOpt(goal, 'goal', e);
    const warnN = Number(warn);
    if (!Number.isInteger(warnN) || warnN < 1 || warnN > 100) e.warn = 'Use um número entre 1 e 100.';
    const lines: { category_id: string; limit_cents: number }[] = [];
    for (const c of cats) {
      const v = parseOpt(limits[c.id] ?? '', c.id, e);
      if (v !== null && v > 0) lines.push({ category_id: c.id, limit_cents: v });
    }
    setErrors(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    try {
      await actions.saveBudget(month, { total_limit_cents: totalC, savings_goal_cents: goalC, warn_pct: warnN }, lines);
      toast('Orçamento salvo.');
      onClose();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const moneyInput = (value: string, onChange: (v: string) => void, invalid?: boolean) => (
    <input className={cx(inputCls, 'num')} inputMode="decimal" placeholder="Sem limite" value={value} aria-invalid={invalid} onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ''))} />
  );

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`Orçamento · ${monthLabel(month)}`}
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
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Limite total de gastos (R$)" error={errors.total} hint={sumLimits > 0 ? `Soma dos limites por categoria: ${formatBRL(sumLimits)}` : undefined}>
            {moneyInput(total, setTotal, !!errors.total)}
          </Field>
          <Field label="Meta de economia (R$)" error={errors.goal}>
            {moneyInput(goal, setGoal, !!errors.goal)}
          </Field>
          <Field label="Alertar ao atingir (%)" error={errors.warn}>
            <input className={inputCls} inputMode="numeric" value={warn} onChange={(e) => setWarn(e.target.value.replace(/\D/g, ''))} />
          </Field>
        </div>
        <div>
          <p className="mb-2 text-xs font-medium text-ink-2">Limite por categoria (deixe vazio para não limitar)</p>
          <div className="divide-y divide-line rounded-xl border border-line">
            {cats.map((c) => (
              <div key={c.id} className="flex items-center gap-3 px-3 py-2">
                <CategoryIcon icon={c.icon} color={c.color} size={30} />
                <span className="flex-1 text-sm">{c.name}</span>
                <div className="w-36">
                  {moneyInput(limits[c.id] ?? '', (v) => setLimits((l) => ({ ...l, [c.id]: v })), !!errors[c.id])}
                  {errors[c.id] && <span className="text-xs text-over">{errors[c.id]}</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
