import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowDownRight, ArrowUpRight, Check, Inbox, PiggyBank, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { useStore } from '../data/store';
import { useActions } from '../data/actions';
import { annualSummary, budgetStatus, change, expensesByCategory, groupByMonth, monthlySeries, totals, type Basis } from '../finance/calc';
import { addMonths, lastMonths, monthLabel, todayISO, yearOf } from '../lib/dates';
import { formatBRL, formatPercent } from '../lib/money';
import { MonthPicker, usePeriod } from '../components/period';
import { PageHeader } from '../components/Layout';
import { Badge, Button, Card, EmptyState, IconButton, ProgressBar, Segmented, cx, useFeedback } from '../components/ui';
import { CategoryDonut, IncomeExpenseBars } from '../components/charts';
import { TxRow } from '../components/TxRow';
import { useTxEditor } from '../components/TxForm';

export default function Dashboard() {
  const { data } = useStore();
  const { month, setMonth } = usePeriod();
  const [basis, setBasis] = useState<Basis>('realized');
  const { openEdit, openNew } = useTxEditor();
  const actions = useActions();
  const { toast } = useFeedback();
  const navigate = useNavigate();

  const byMonth = useMemo(() => groupByMonth(data.transactions), [data.transactions]);
  const monthTxs = byMonth.get(month) ?? [];
  const prevTxs = byMonth.get(addMonths(month, -1)) ?? [];
  const cur = totals(monthTxs, basis);
  const prev = totals(prevTxs, basis);
  const series = useMemo(() => monthlySeries(data.transactions, lastMonths(month, 6), basis), [data.transactions, month, basis]);
  const slices = useMemo(() => expensesByCategory(monthTxs, data.categories, basis), [monthTxs, data.categories, basis]);
  const year = useMemo(() => annualSummary(data.transactions, yearOf(month), basis), [data.transactions, month, basis]);
  const budget = budgetStatus(
    month,
    monthTxs,
    data.budgets.find((b) => b.month === month),
    data.budgetCategories,
    data.categories,
  );
  const catMap = useMemo(() => new Map(data.categories.map((c) => [c.id, c])), [data.categories]);

  const today = todayISO();
  const recent = useMemo(
    () => data.transactions.filter((t) => t.date <= today).sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at)).slice(0, 8),
    [data.transactions, today],
  );
  const pending = monthTxs.filter((t) => t.status === 'pending').sort((a, b) => a.date.localeCompare(b.date));

  const hasAny = data.transactions.length > 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Visão geral"
        subtitle={`Situação de ${monthLabel(month)}`}
        actions={
          <>
            <MonthPicker />
            <Segmented
              size="sm"
              value={basis}
              onChange={setBasis}
              options={[
                { value: 'realized', label: 'Realizado' },
                { value: 'forecast', label: 'Previsto' },
              ]}
            />
          </>
        }
      />

      {/* Indicadores */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Receitas" value={formatBRL(cur.income)} delta={change(cur.income, prev.income)} goodWhenUp icon={<TrendingUp size={16} />} tone="income" />
        <Kpi label="Despesas" value={formatBRL(cur.expense)} delta={change(cur.expense, prev.expense)} goodWhenUp={false} icon={<TrendingDown size={16} />} tone="expense" />
        <Kpi label="Saldo do mês" value={formatBRL(cur.balance)} valueTone={cur.balance < 0 ? 'text-over' : undefined} icon={<Wallet size={16} />} tone="brand" />
        <Kpi
          label="Taxa de economia"
          value={formatPercent(cur.savingsRate)}
          hint={cur.income === 0 ? 'Sem receitas no mês' : `${formatBRL(cur.savings)} poupados`}
          icon={<PiggyBank size={16} />}
          tone="brand"
        />
      </div>

      {basis === 'realized' && (cur.pendingIncome > 0 || cur.pendingExpense > 0) && (
        <p className="text-xs text-ink-3">
          Fora dos números acima: {formatBRL(cur.pendingIncome)} a receber e {formatBRL(Math.max(cur.pendingExpense, 0))} a pagar neste mês. Veja em “Previsto”.
        </p>
      )}

      {!hasAny ? (
        <Card>
          <EmptyState
            icon={<Inbox size={36} />}
            title="Nenhum lançamento ainda"
            text="Registre sua primeira receita ou despesa para ver os gráficos e indicadores."
            action={<Button onClick={() => openNew()}>Novo lançamento</Button>}
          />
        </Card>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-5">
            <Card title="Receitas x despesas · últimos 6 meses" className="lg:col-span-3">
              <IncomeExpenseBars rows={series} onSelect={setMonth} withYear={series[0].month.slice(0, 4) !== series[5].month.slice(0, 4)} />
            </Card>
            <Card title="Despesas por categoria" className="lg:col-span-2">
              {slices.length ? <CategoryDonut slices={slices} /> : <EmptyState title="Sem despesas neste mês" />}
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <Card title="Resumo" className="lg:col-span-2">
              <dl className="space-y-2.5 text-sm">
                <Row label="Total de receitas" value={formatBRL(cur.income)} />
                <Row label="Total de despesas" value={formatBRL(cur.expense)} />
                <Row label="Saldo disponível no mês" value={formatBRL(cur.balance)} strong />
                <Row label={`Economizado em ${yearOf(month)}`} value={formatBRL(year.savings)} />
                <div className="border-t border-line pt-2.5">
                  <p className="mb-1.5 text-xs font-medium text-ink-3">Comparação com {monthLabel(addMonths(month, -1))}</p>
                  <Row label="Receitas" value={deltaText(cur.income - prev.income)} />
                  <Row label="Despesas" value={deltaText(cur.expense - prev.expense)} />
                  <Row label="Saldo" value={deltaText(cur.balance - prev.balance)} />
                </div>
                {budget.totalLimit !== null && (
                  <div className="border-t border-line pt-2.5">
                    <Link to="/mensal" className="mb-1.5 flex items-center justify-between text-xs font-medium text-ink-3">
                      <span>Orçamento do mês</span>
                      <span className="num">
                        {formatBRL(budget.spent)} de {formatBRL(budget.totalLimit)}
                      </span>
                    </Link>
                    <ProgressBar pct={budget.usedPct} level={budget.level} />
                    <p className={cx('mt-1.5 text-xs', budget.remaining! < 0 ? 'text-over' : 'text-ink-2')}>
                      {budget.remaining! >= 0 ? `Ainda pode gastar ${formatBRL(budget.remaining!)}` : `Ultrapassado em ${formatBRL(-budget.remaining!)}`}
                    </p>
                  </div>
                )}
              </dl>
            </Card>

            <Card
              title="Últimos lançamentos"
              className="lg:col-span-3"
              action={
                <button className="text-xs font-medium text-brand" onClick={() => navigate('/lancamentos')}>
                  Ver todos
                </button>
              }
            >
              <div className="divide-y divide-line">
                {recent.map((t) => (
                  <TxRow key={t.id} tx={t} category={t.category_id ? catMap.get(t.category_id) : undefined} onClick={() => openEdit(t)} />
                ))}
              </div>
            </Card>
          </div>

          {pending.length > 0 && (
            <Card title={`Pendentes em ${monthLabel(month)}`} action={<Badge tone="warn">{pending.length}</Badge>}>
              <div className="divide-y divide-line">
                {pending.map((t) => (
                  <TxRow
                    key={t.id}
                    tx={t}
                    category={t.category_id ? catMap.get(t.category_id) : undefined}
                    onClick={() => openEdit(t)}
                    action={
                      <IconButton
                        label={t.kind === 'income' ? 'Marcar como recebido' : 'Marcar como pago'}
                        className="text-income"
                        onClick={() =>
                          actions
                            .setTxStatus([t.id], 'done')
                            .then(() => toast(t.kind === 'income' ? 'Marcado como recebido.' : 'Marcado como pago.'))
                            .catch((e) => toast(e.message, 'error'))
                        }
                      >
                        <Check size={18} />
                      </IconButton>
                    }
                  />
                ))}
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function deltaText(d: number) {
  if (d === 0) return 'sem variação';
  return `${d > 0 ? '+' : '−'} ${formatBRL(Math.abs(d))}`;
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-ink-2">{label}</dt>
      <dd className={cx('num', strong ? 'font-semibold' : 'font-medium')}>{value}</dd>
    </div>
  );
}

function Kpi({ label, value, delta, goodWhenUp, hint, icon, tone, valueTone }: { label: string; value: string; delta?: number | null; goodWhenUp?: boolean; hint?: string; icon: React.ReactNode; tone: 'income' | 'expense' | 'brand'; valueTone?: string }) {
  const toneCls = tone === 'income' ? 'bg-income/10 text-income' : tone === 'expense' ? 'bg-expense/10 text-expense' : 'bg-brand/10 text-brand';
  const good = delta != null && delta !== 0 && (delta > 0) === goodWhenUp;
  return (
    <div className="animate-in rounded-2xl border border-line bg-surface p-4">
      <div className="mb-2 flex items-center gap-2">
        <span className={cx('inline-flex size-7 items-center justify-center rounded-lg', toneCls)}>{icon}</span>
        <span className="text-xs font-medium text-ink-2">{label}</span>
      </div>
      <p className={cx('truncate text-lg font-semibold tracking-tight num sm:text-2xl', valueTone)}>{value}</p>
      {delta !== undefined ? (
        <p className="mt-1 flex items-center gap-1 text-xs text-ink-3">
          {delta === null ? (
            'sem mês anterior'
          ) : (
            <>
              <span className={cx('inline-flex items-center font-medium', delta === 0 ? 'text-ink-3' : good ? 'text-income' : 'text-over')}>
                {delta > 0 ? <ArrowUpRight size={14} /> : delta < 0 ? <ArrowDownRight size={14} /> : null}
                {formatPercent(Math.abs(delta))}
              </span>
              <span className="truncate">vs. anterior</span>
            </>
          )}
        </p>
      ) : (
        hint && <p className="mt-1 truncate text-xs text-ink-3">{hint}</p>
      )}
    </div>
  );
}
