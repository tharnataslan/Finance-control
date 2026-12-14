import { useMemo, useState } from 'react';
import { Filter, Search, SearchX, X } from 'lucide-react';
import { useStore } from '../data/store';
import type { PaymentMethod, TxKind, TxStatus } from '../data/types';
import { KIND_LABELS, PAYMENT_LABELS } from '../data/types';
import { norm } from '../data/actions';
import { totals } from '../finance/calc';
import { currentMonth, monthEnd, monthLabel, monthStart, type ISODate } from '../lib/dates';
import { formatBRL } from '../lib/money';
import { PageHeader } from '../components/Layout';
import { MonthPicker, usePeriod } from '../components/period';
import { Button, Card, EmptyState, Field, Segmented, cx, inputCls } from '../components/ui';
import { TxRow } from '../components/TxRow';
import { useTxEditor } from '../components/TxForm';

type PeriodMode = 'month' | 'year' | 'custom' | 'all';
type Sort = 'date_desc' | 'date_asc' | 'value_desc' | 'value_asc';

export default function Transactions() {
  const { data } = useStore();
  const { month } = usePeriod();
  const { openEdit, openNew } = useTxEditor();

  const [q, setQ] = useState('');
  const [mode, setMode] = useState<PeriodMode>('month');
  const [year, setYear] = useState(Number(currentMonth().slice(0, 4)));
  const [from, setFrom] = useState<ISODate>(monthStart(currentMonth()));
  const [to, setTo] = useState<ISODate>(monthEnd(currentMonth()));
  const [kind, setKind] = useState<TxKind | ''>('');
  const [categoryId, setCategoryId] = useState('');
  const [status, setStatus] = useState<TxStatus | ''>('');
  const [payment, setPayment] = useState<PaymentMethod | ''>('');
  const [sort, setSort] = useState<Sort>('date_desc');
  const [showFilters, setShowFilters] = useState(false);
  const [limit, setLimit] = useState(100);

  const catMap = useMemo(() => new Map(data.categories.map((c) => [c.id, c])), [data.categories]);
  const years = useMemo(() => {
    const ys = new Set(data.transactions.map((t) => Number(t.date.slice(0, 4))));
    ys.add(Number(currentMonth().slice(0, 4)));
    return [...ys].sort((a, b) => b - a);
  }, [data.transactions]);

  const filtered = useMemo(() => {
    const nq = norm(q);
    let range: [string, string] | null = null;
    if (mode === 'month') range = [monthStart(month), monthEnd(month)];
    else if (mode === 'year') range = [`${year}-01-01`, `${year}-12-31`];
    else if (mode === 'custom') range = from <= to ? [from, to] : [to, from];
    const list = data.transactions.filter(
      (t) =>
        (!range || (t.date >= range[0] && t.date <= range[1])) &&
        (!kind || t.kind === kind) &&
        (!categoryId || t.category_id === categoryId) &&
        (!status || t.status === status) &&
        (!payment || t.payment_method === payment) &&
        (!nq || norm(t.description).includes(nq) || (t.notes && norm(t.notes).includes(nq))),
    );
    const cmp: Record<Sort, (a: (typeof list)[0], b: (typeof list)[0]) => number> = {
      date_desc: (a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at),
      date_asc: (a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at),
      value_desc: (a, b) => b.amount_cents - a.amount_cents,
      value_asc: (a, b) => a.amount_cents - b.amount_cents,
    };
    return list.sort(cmp[sort]);
  }, [data.transactions, q, mode, month, year, from, to, kind, categoryId, status, payment, sort]);

  const realized = totals(filtered, 'realized');
  const forecast = totals(filtered, 'forecast');
  const activeFilters = [kind, categoryId, status, payment].filter(Boolean).length;
  const clear = () => {
    setKind('');
    setCategoryId('');
    setStatus('');
    setPayment('');
    setQ('');
  };

  const periodLabel =
    mode === 'month' ? monthLabel(month) : mode === 'year' ? String(year) : mode === 'custom' ? 'Período personalizado' : 'Todo o histórico';

  return (
    <div className="space-y-4">
      <PageHeader title="Lançamentos" subtitle={`${filtered.length} lançamento(s) · ${periodLabel}`} actions={<Button className="hidden md:inline-flex" onClick={() => openNew()}>Novo lançamento</Button>} />

      <Card className="space-y-3">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
            <input className={cx(inputCls, 'pl-9')} placeholder="Pesquisar descrição ou observação" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Button variant="secondary" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters} aria-label="Filtros">
            <Filter size={16} />
            <span className="hidden sm:inline">Filtros</span>
            {activeFilters > 0 && <span className="rounded-full bg-brand px-1.5 text-[11px] text-white">{activeFilters}</span>}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            size="sm"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'month', label: 'Mês' },
              { value: 'year', label: 'Ano' },
              { value: 'custom', label: 'Período' },
              { value: 'all', label: 'Tudo' },
            ]}
          />
          {mode === 'month' && <MonthPicker />}
          {mode === 'year' && (
            <select className={cx(inputCls, 'h-10 w-28')} value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Ano">
              {years.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          )}
          {mode === 'custom' && (
            <div className="flex items-center gap-2">
              <input type="date" className={cx(inputCls, 'h-10 w-40')} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="De" />
              <span className="text-ink-3">até</span>
              <input type="date" className={cx(inputCls, 'h-10 w-40')} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Até" />
            </div>
          )}
        </div>

        {showFilters && (
          <div className="grid grid-cols-2 gap-3 border-t border-line pt-3 md:grid-cols-5">
            <Field label="Tipo">
              <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as TxKind | '')}>
                <option value="">Todos</option>
                {Object.entries(KIND_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Categoria">
              <select className={inputCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">Todas</option>
                <optgroup label="Despesas">
                  {data.categories
                    .filter((c) => c.kind === 'expense')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.archived ? ' (arquivada)' : ''}
                      </option>
                    ))}
                </optgroup>
                <optgroup label="Receitas">
                  {data.categories
                    .filter((c) => c.kind === 'income')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.archived ? ' (arquivada)' : ''}
                      </option>
                    ))}
                </optgroup>
              </select>
            </Field>
            <Field label="Situação">
              <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value as TxStatus | '')}>
                <option value="">Todas</option>
                <option value="done">Pago / recebido</option>
                <option value="pending">Pendente</option>
              </select>
            </Field>
            <Field label="Pagamento">
              <select className={inputCls} value={payment} onChange={(e) => setPayment(e.target.value as PaymentMethod | '')}>
                <option value="">Todas</option>
                {Object.entries(PAYMENT_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Ordenar por">
              <select className={inputCls} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="date_desc">Data (recentes)</option>
                <option value="date_asc">Data (antigos)</option>
                <option value="value_desc">Valor (maior)</option>
                <option value="value_asc">Valor (menor)</option>
              </select>
            </Field>
            {activeFilters > 0 && (
              <button className="col-span-2 flex items-center gap-1 text-sm font-medium text-brand md:col-span-5" onClick={clear}>
                <X size={14} /> Limpar filtros
              </button>
            )}
          </div>
        )}
      </Card>

      {/* Totais do filtro: realizado e previsto lado a lado */}
      <div className="grid grid-cols-3 gap-3 text-center">
        <Mini label="Receitas" realized={realized.income} forecast={forecast.income} />
        <Mini label="Despesas" realized={realized.expense} forecast={forecast.expense} />
        <Mini label="Saldo" realized={realized.balance} forecast={forecast.balance} />
      </div>

      <Card>
        {filtered.length === 0 ? (
          <EmptyState icon={<SearchX size={32} />} title="Nenhum lançamento encontrado" text="Ajuste a pesquisa, o período ou os filtros." />
        ) : (
          <>
            <div className="divide-y divide-line">
              {filtered.slice(0, limit).map((t) => (
                <TxRow key={t.id} tx={t} category={t.category_id ? catMap.get(t.category_id) : undefined} onClick={() => openEdit(t)} />
              ))}
            </div>
            {filtered.length > limit && (
              <div className="pt-3 text-center">
                <Button variant="secondary" onClick={() => setLimit((l) => l + 200)}>
                  Mostrar mais ({filtered.length - limit})
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

function Mini({ label, realized, forecast }: { label: string; realized: number; forecast: number }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-3">
      <p className="text-[11px] font-medium text-ink-3">{label}</p>
      <p className={cx('truncate text-[13px] font-semibold num sm:text-base', realized < 0 && 'text-over')}>{formatBRL(realized)}</p>
      {forecast !== realized && <p className="truncate text-[11px] text-ink-3 num" title="Previsto, incluindo pendentes">prev. {formatBRL(forecast)}</p>}
    </div>
  );
}
