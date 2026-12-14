import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileDown, FileSpreadsheet, FileText, Trophy, TriangleAlert } from 'lucide-react';
import { useStore } from '../data/store';
import { annualSummary, expensesByCategory, inRange, type Basis } from '../finance/calc';
import { monthLabel, type MonthKey } from '../lib/dates';
import { formatBRL, formatPercent } from '../lib/money';
import { PageHeader } from '../components/Layout';
import { YearPicker, usePeriod } from '../components/period';
import { Button, Card, EmptyState, Segmented, cx, useFeedback } from '../components/ui';
import { BalanceBars, CategoryDonut, IncomeExpenseBars, ValueLine } from '../components/charts';
import { exportCSV, exportPDF, exportXLSX } from '../export/reports';

export default function Annual() {
  const { data } = useStore();
  const { year, setMonth } = usePeriod();
  const navigate = useNavigate();
  const { toast } = useFeedback();
  const [basis, setBasis] = useState<Basis>('realized');
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<'chart' | 'table'>('chart');

  const s = useMemo(() => annualSummary(data.transactions, year, basis), [data.transactions, year, basis]);
  const slices = useMemo(() => expensesByCategory(inRange(data.transactions, `${year}-01-01`, `${year}-12-31`), data.categories, basis), [data.transactions, data.categories, year, basis]);

  const openMonth = (m: MonthKey) => {
    setMonth(m);
    navigate('/');
  };

  const run = async (kind: string, fn: () => Promise<void>) => {
    setBusy(kind);
    try {
      await fn();
    } catch (e) {
      toast(`Não foi possível exportar: ${(e as Error).message}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Relatórios anuais"
        subtitle="Evolução financeira ao longo do ano"
        actions={
          <>
            <YearPicker />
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

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Receita anual" value={formatBRL(s.income)} />
        <Stat label="Despesa anual" value={formatBRL(s.expense)} />
        <Stat label="Economia acumulada" value={formatBRL(s.balance)} tone={s.balance < 0 ? 'text-over' : 'text-income'} hint={s.balance < 0 ? 'Gastos maiores que receitas' : undefined} />
        <Stat label="Taxa de economia do ano" value={formatPercent(s.savingsRate)} />
        <Stat label="Média mensal de receitas" value={s.avgIncome === null ? '—' : formatBRL(s.avgIncome)} hint={`${s.activeMonths} mês(es) com movimentação`} />
        <Stat label="Média mensal de gastos" value={s.avgExpense === null ? '—' : formatBRL(s.avgExpense)} hint={`${s.activeMonths} mês(es) com movimentação`} />
        <Stat label="Taxa média de economia" value={formatPercent(s.avgSavingsRate)} hint="Média dos meses com receita" />
        <div className="rounded-2xl border border-line bg-surface p-4">
          <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-ink-2">
            <Trophy size={14} className="text-income" /> Melhor mês
          </p>
          {s.best ? (
            <button className="text-left text-sm font-semibold capitalize hover:underline" onClick={() => openMonth(s.best!.month)}>
              {monthLabel(s.best.month)} <span className="font-normal text-ink-3 num">{formatBRL(s.best.balance)}</span>
            </button>
          ) : (
            <p className="text-sm text-ink-3">—</p>
          )}
          <p className="mb-1 mt-2 flex items-center gap-1.5 text-xs font-medium text-ink-2">
            <TriangleAlert size={14} className="text-over" /> Pior mês
          </p>
          {s.worst ? (
            <button className="text-left text-sm font-semibold capitalize hover:underline" onClick={() => openMonth(s.worst!.month)}>
              {monthLabel(s.worst.month)} <span className="font-normal text-ink-3 num">{formatBRL(s.worst.balance)}</span>
            </button>
          ) : (
            <p className="text-sm text-ink-3">—</p>
          )}
        </div>
      </div>

      {s.activeMonths === 0 ? (
        <Card>
          <EmptyState title={`Nenhum lançamento em ${year}`} text="Os relatórios aparecem assim que houver lançamentos neste ano." />
        </Card>
      ) : (
        <>
          <Card
            title="Receitas x despesas · 12 meses"
            action={
              <Segmented
                size="sm"
                value={view}
                onChange={setView}
                options={[
                  { value: 'chart', label: 'Gráfico' },
                  { value: 'table', label: 'Tabela' },
                ]}
              />
            }
          >
            {view === 'chart' ? (
              <>
                <IncomeExpenseBars rows={s.months} onSelect={openMonth} height={260} />
                <p className="mt-1 text-xs text-ink-3">Toque em um mês para ver os detalhes.</p>
              </>
            ) : (
              <div className="-mx-1 overflow-x-auto">
                <table className="w-full min-w-[520px] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-ink-3">
                      <th className="px-1 py-2 font-medium">Mês</th>
                      <th className="px-1 py-2 text-right font-medium">Receitas</th>
                      <th className="px-1 py-2 text-right font-medium">Despesas</th>
                      <th className="px-1 py-2 text-right font-medium">Saldo</th>
                      <th className="px-1 py-2 text-right font-medium">Economia</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {s.months.map((m) => (
                      <tr key={m.month} className="cursor-pointer hover:bg-surface-2" onClick={() => openMonth(m.month)}>
                        <td className="px-1 py-2 capitalize">{monthLabel(m.month)}</td>
                        <td className="px-1 py-2 text-right num">{formatBRL(m.income)}</td>
                        <td className="px-1 py-2 text-right num">{formatBRL(m.expense)}</td>
                        <td className={cx('px-1 py-2 text-right font-medium num', m.balance < 0 && 'text-over')}>{formatBRL(m.balance)}</td>
                        <td className="px-1 py-2 text-right num">{formatPercent(m.savingsRate)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-line font-semibold">
                      <td className="px-1 py-2">Total</td>
                      <td className="px-1 py-2 text-right num">{formatBRL(s.income)}</td>
                      <td className="px-1 py-2 text-right num">{formatBRL(s.expense)}</td>
                      <td className="px-1 py-2 text-right num">{formatBRL(s.balance)}</td>
                      <td className="px-1 py-2 text-right num">{formatPercent(s.savingsRate)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Saldo mensal">
              <BalanceBars rows={s.months} onSelect={openMonth} />
            </Card>
            <Card title="Economia acumulada no ano">
              <ValueLine points={s.cumulative} area name="Acumulado" onSelect={openMonth} />
            </Card>
          </div>

          <Card title="Despesas por categoria no ano">{slices.length ? <CategoryDonut slices={slices} max={8} /> : <EmptyState title="Sem despesas no ano" />}</Card>
        </>
      )}

      <Card title="Exportar relatório">
        <p className="mb-3 text-sm text-ink-2">Gerado a partir dos lançamentos registrados em {year} (valores realizados).</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={busy === 'pdf'} onClick={() => run('pdf', () => exportPDF(data, year))}>
            <FileText size={16} /> PDF
          </Button>
          <Button variant="secondary" loading={busy === 'xlsx'} onClick={() => run('xlsx', () => exportXLSX(data, year))}>
            <FileSpreadsheet size={16} /> Excel
          </Button>
          <Button variant="secondary" loading={busy === 'csv'} onClick={() => run('csv', () => exportCSV(data, year))}>
            <FileDown size={16} /> CSV
          </Button>
        </div>
      </Card>
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="animate-in rounded-2xl border border-line bg-surface p-4">
      <p className="mb-1 text-xs font-medium text-ink-2">{label}</p>
      <p className={cx('truncate text-lg font-semibold tracking-tight num sm:text-xl', tone)}>{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-ink-3">{hint}</p>}
    </div>
  );
}
