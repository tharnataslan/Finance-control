import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, Area, AreaChart } from 'recharts';
import type { CategorySlice, MonthRow } from '../finance/calc';
import { formatBRL, formatCompactBRL, formatPercent } from '../lib/money';
import { monthLabel, monthShort, type MonthKey } from '../lib/dates';

const AXIS = { fontSize: 11, fill: 'var(--color-ink-3)' };

function TooltipBox({ title, rows }: { title: string; rows: { label: string; value: string; color?: string }[] }) {
  return (
    <div className="min-w-40 rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-ink">{title.charAt(0).toUpperCase() + title.slice(1)}</p>
      {rows.map((r) => (
        <p key={r.label} className="flex items-center justify-between gap-4 text-ink-2">
          <span className="flex items-center gap-1.5">
            {r.color && <span className="size-2 rounded-full" style={{ background: r.color }} />}
            {r.label}
          </span>
          <span className="font-medium text-ink num">{r.value}</span>
        </p>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

const INCOME = 'var(--color-series-income)';
const EXPENSE = 'var(--color-series-expense)';

/** Barras agrupadas: receitas x despesas por mês. Clique abre o mês. */
export function IncomeExpenseBars({ rows, onSelect, height = 240, withYear = false }: { rows: MonthRow[]; onSelect?: (m: MonthKey) => void; height?: number; withYear?: boolean }) {
  const data = rows.map((r) => ({ month: r.month, label: monthShort(r.month, withYear), Receitas: r.income, Despesas: r.expense, balance: r.balance }));
  return (
    <div>
      <Legend items={[{ label: 'Receitas', color: INCOME }, { label: 'Despesas', color: EXPENSE }]} />
      <div style={{ height }} className="mt-2 -ml-2">
        <ResponsiveContainer>
          <BarChart
            data={data}
            barGap={2}
            barCategoryGap="22%"
            onClick={(s) => {
              const idx = s?.activeTooltipIndex;
              if (onSelect && idx != null) onSelect(data[Number(idx)].month);
            }}
            style={{ cursor: onSelect ? 'pointer' : undefined }}
          >
            <CartesianGrid vertical={false} stroke="var(--color-line)" />
            <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} />
            <YAxis tick={AXIS} tickLine={false} axisLine={false} tickFormatter={formatCompactBRL} width={52} />
            <Tooltip
              cursor={{ fill: 'var(--color-surface-2)' }}
              content={({ active, payload }) =>
                active && payload?.length ? (
                  <TooltipBox
                    title={monthLabel(payload[0].payload.month)}
                    rows={[
                      { label: 'Receitas', value: formatBRL(payload[0].payload.Receitas), color: INCOME },
                      { label: 'Despesas', value: formatBRL(payload[0].payload.Despesas), color: EXPENSE },
                      { label: 'Saldo', value: formatBRL(payload[0].payload.balance) },
                    ]}
                  />
                ) : null
              }
            />
            <Bar dataKey="Receitas" fill={INCOME} radius={[4, 4, 0, 0]} maxBarSize={22} />
            <Bar dataKey="Despesas" fill={EXPENSE} radius={[4, 4, 0, 0]} maxBarSize={22} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Rosca de despesas por categoria + lista com valores (legenda e tabela ao mesmo tempo). */
export function CategoryDonut({ slices, max = 7 }: { slices: CategorySlice[]; max?: number }) {
  // Agrupa o excedente em "Outras" para não gerar cores demais.
  const top = slices.slice(0, max);
  const rest = slices.slice(max);
  const data = rest.length
    ? [...top, { categoryId: '_rest', name: 'Outras', color: '#9aa0a6', icon: 'ellipsis', value: rest.reduce((a, s) => a + s.value, 0), share: null }]
    : top;
  const total = slices.reduce((a, s) => a + s.value, 0);
  const restShare = rest.reduce((a, s) => a + (s.share ?? 0), 0);
  return (
    <div className="@container">
    <div className="flex flex-col items-center gap-4 @md:flex-row @md:items-start">
      <div className="relative size-44 shrink-0">
        <ResponsiveContainer>
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius="68%" outerRadius="100%" paddingAngle={data.length > 1 ? 1.5 : 0} stroke="var(--color-surface)" strokeWidth={data.length > 1 ? 2 : 0} isAnimationActive={false}>
              {data.map((s) => (
                <Cell key={s.categoryId} fill={s.color} />
              ))}
            </Pie>
            <Tooltip
              content={({ active, payload }) =>
                active && payload?.length ? (
                  <TooltipBox title={String(payload[0].name)} rows={[{ label: 'Valor', value: formatBRL(Number(payload[0].value)) }]} />
                ) : null
              }
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[11px] text-ink-3">Total</span>
          <span className="text-sm font-semibold num">{formatBRL(total)}</span>
        </div>
      </div>
      <ul className="w-full min-w-0 flex-1 space-y-1.5">
        {data.map((s) => (
          <li key={s.categoryId} className="flex items-center gap-2 text-sm">
            <span className="size-2.5 shrink-0 rounded-sm" style={{ background: s.color }} />
            <span className="flex-1 truncate text-ink-2">{s.name}</span>
            <span className="text-xs text-ink-3 num">{formatPercent(s.categoryId === '_rest' ? Math.round(restShare * 10) / 10 : s.share)}</span>
            <span className="shrink-0 text-right font-medium num">{formatBRL(s.value)}</span>
          </li>
        ))}
      </ul>
    </div>
    </div>
  );
}

/** Linha simples (saldo mensal, economia acumulada, patrimônio). */
export function ValueLine({ points, height = 220, area = false, color = 'var(--color-brand)', name = 'Valor', onSelect }: { points: { month: MonthKey; value: number }[]; height?: number; area?: boolean; color?: string; name?: string; onSelect?: (m: MonthKey) => void }) {
  const data = points.map((p) => ({ ...p, label: monthShort(p.month) }));
  const hasNegative = data.some((d) => d.value < 0);
  const tooltip = (
    <Tooltip
      cursor={{ stroke: 'var(--color-ink-3)', strokeDasharray: '3 3' }}
      content={({ active, payload }) =>
        active && payload?.length ? <TooltipBox title={monthLabel(payload[0].payload.month)} rows={[{ label: name, value: formatBRL(payload[0].payload.value), color }]} /> : null
      }
    />
  );
  const common = {
    data,
    onClick: (s: { activeTooltipIndex?: number | string | null }) => {
      const idx = s?.activeTooltipIndex;
      if (onSelect && idx != null) onSelect(data[Number(idx)].month);
    },
    style: { cursor: onSelect ? 'pointer' : undefined },
  };
  const axes = (
    <>
      <CartesianGrid vertical={false} stroke="var(--color-line)" />
      <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} />
      <YAxis tick={AXIS} tickLine={false} axisLine={false} tickFormatter={formatCompactBRL} width={52} />
      {hasNegative && <ReferenceLine y={0} stroke="var(--color-ink-3)" />}
    </>
  );
  return (
    <div style={{ height }} className="-ml-2">
      <ResponsiveContainer>
        {area ? (
          <AreaChart {...common}>
            <defs>
              <linearGradient id="fc-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={0.25} />
                <stop offset="100%" stopColor={color} stopOpacity={0} />
              </linearGradient>
            </defs>
            {axes}
            {tooltip}
            <Area animationDuration={500} type="monotone" dataKey="value" stroke={color} strokeWidth={2} fill="url(#fc-area)" dot={false} activeDot={{ r: 4 }} />
          </AreaChart>
        ) : (
          <LineChart {...common}>
            {axes}
            {tooltip}
            <Line animationDuration={500} type="monotone" dataKey="value" stroke={color} strokeWidth={2} dot={{ r: 3, fill: color, strokeWidth: 0 }} activeDot={{ r: 5 }} />
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

/** Barras de saldo mensal (positivo/negativo com cores diferentes). */
export function BalanceBars({ rows, onSelect, height = 220 }: { rows: MonthRow[]; onSelect?: (m: MonthKey) => void; height?: number }) {
  const data = rows.map((r) => ({ month: r.month, label: monthShort(r.month), value: r.balance }));
  return (
    <div style={{ height }} className="-ml-2">
      <ResponsiveContainer>
        <BarChart
          data={data}
          onClick={(s) => {
            const idx = s?.activeTooltipIndex;
            if (onSelect && idx != null) onSelect(data[Number(idx)].month);
          }}
          style={{ cursor: onSelect ? 'pointer' : undefined }}
        >
          <CartesianGrid vertical={false} stroke="var(--color-line)" />
          <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} tickFormatter={formatCompactBRL} width={52} />
          <ReferenceLine y={0} stroke="var(--color-ink-3)" />
          <Tooltip
            cursor={{ fill: 'var(--color-surface-2)' }}
            content={({ active, payload }) =>
              active && payload?.length ? <TooltipBox title={monthLabel(payload[0].payload.month)} rows={[{ label: 'Saldo', value: formatBRL(payload[0].payload.value) }]} /> : null
            }
          />
          <Bar dataKey="value" radius={4} maxBarSize={28}>
            {data.map((d) => (
              <Cell key={d.month} fill={d.value >= 0 ? 'var(--color-series-income)' : 'var(--color-expense)'} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
