import { AlertTriangle, ChevronRight } from 'lucide-react';
import { alerts, budget, categoryDistribution, currentBalance, forecastClosing, monthSummary, upcomingBills, type Alert } from '../domain/finance';
import { useStore } from '../app/store';
import { useUI } from '../app/ui';
import { Money, MonthSwitcher, Progress, Row, Screen, Section, Empty, cx } from '../ui/kit';
import { CategoryBars } from '../ui/charts';
import { brl, dayLabel, monthShortLabel, shortDate } from '../ui/format';
import { TxRow, categoryOf } from '../components/common';
import { SyncBadge } from '../components/SyncBadge';

export function alertText(a: Alert) {
  const parts = [a.detail];
  if (a.type === 'negative_forecast' && a.month) parts[0] = `em ${monthShortLabel(a.month)}`;
  if (a.amountCents !== undefined) parts.push(brl(a.amountCents));
  if (a.date) parts.push(shortDate(a.date));
  return parts.join(' · ');
}

export function Home() {
  const { ledger } = useStore();
  const { month, setMonth, openTx, go } = useUI();
  const s = monthSummary(ledger, month);
  const isCurrent = month === ledger.currentMonth;
  const isPast = month < ledger.currentMonth;
  const balance = currentBalance(ledger);
  const forecast = forecastClosing(ledger, month);
  const b = budget(ledger, month);
  const dist = categoryDistribution(ledger, month).slice(0, 6);
  const bills = isCurrent || !isPast ? upcomingBills(ledger, 30).filter((x) => x.date.slice(0, 7) <= month).slice(0, 5) : [];
  const recent = [...ledger.txs]
    .filter((t) => !t.virtual && t.date.slice(0, 7) === month && !(t.status === 'pending' && t.method === 'cash'))
    .sort((a, c) => c.date.localeCompare(a.date) || c.createdAt.localeCompare(a.createdAt))
    .slice(0, 5);
  const topAlerts = isCurrent ? alerts(ledger).slice(0, 3) : [];

  return (
    <Screen title="Início" right={<SyncBadge />}>
      <MonthSwitcher month={month} onChange={setMonth} />

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-surface p-4">
          <div className="text-[13px] text-ink2">{isPast ? 'Saldo no fim do mês' : 'Saldo atual'}</div>
          <Money cents={isPast ? s.closingBalance : balance} tone={(isPast ? s.closingBalance : balance) < 0 ? 'neg' : 'none'} className="mt-1 block text-[22px] font-semibold sm:text-[26px]" />
        </div>
        <div className="rounded-2xl bg-surface p-4">
          <div className="text-[13px] text-ink2">{isPast ? 'Resultado do mês' : 'Previsto no fechamento'}</div>
          <Money cents={isPast ? s.result : forecast} tone={(isPast ? s.result : forecast) < 0 ? 'neg' : 'none'} className="mt-1 block text-[22px] font-semibold sm:text-[26px]" />
          {!isPast && <div className="mt-0.5 text-[11px] text-ink3">estimativa</div>}
        </div>
      </div>

      <Section>
        <Row title="Receitas do mês" subtitle={s.incomePending > 0 ? `${brl(s.incomePending)} a receber` : undefined} value={brl(s.incomeTotal)} tone="pos" onClick={() => go('movimentacoes/historico/receitas')} chevron />
        <Row title="Despesas do mês" subtitle={s.expenseCashPending > 0 || s.expenseCard > 0 ? [s.expenseCard > 0 && `${brl(s.expenseCard)} no cartão`, s.expenseCashPending > 0 && `${brl(s.expenseCashPending)} pendente`].filter(Boolean).join(' · ') : undefined} value={brl(s.expenseTotal)} tone="neg" onClick={() => go('movimentacoes/historico/despesas')} chevron />
        <Row title="Resultado do mês" value={<Money cents={s.result} tone="auto" signed />} />
      </Section>

      {topAlerts.length > 0 && (
        <Section title="Atenção" action={<button className="min-h-9 px-1 text-[14px] text-accent" onClick={() => go('mais/pendencias')}>Ver todas</button>}>
          {topAlerts.map((a, i) => (
            <Row key={i} icon={<AlertTriangle size={18} className={cx('shrink-0', a.priority <= 2 ? 'text-neg' : 'text-warn')} aria-hidden />} title={a.title} subtitle={alertText(a)}
              onClick={() => (a.tx ? openTx(a.tx) : a.invoice ? go(`cartao/${a.invoice.cardId}/${a.invoice.month}`) : a.type.startsWith('budget') ? go('planejamento/orcamento') : a.type === 'withdrawal_uncovered' ? go('mais/patrimonio') : go('planejamento/projecao'))} chevron />
          ))}
        </Section>
      )}

      {b.general && (
        <Section title="Orçamento do mês">
          <button className="block w-full px-4 py-3 text-left" onClick={() => go('planejamento/orcamento')}>
            <div className="mb-2 flex items-baseline justify-between text-[14px]">
              <span>{b.general.remainingCents >= 0 ? <>Disponível <b className="num font-semibold">{brl(b.general.remainingCents)}</b></> : <span className="text-neg">Ultrapassado em <b className="num">{brl(-b.general.remainingCents)}</b></span>}</span>
              <span className="num text-ink2">{brl(b.general.usedCents)} de {brl(b.general.limitCents)}</span>
            </div>
            <Progress pct={b.general.pct} state={b.general.state} label="Orçamento geral" />
          </button>
        </Section>
      )}

      <Section title="Despesas por categoria">
        {dist.length ? (
          <CategoryBars items={dist.map((d) => { const c = categoryOf(ledger, d.categoryId); return { label: c?.name ?? 'Sem categoria', color: c?.color ?? '#8a8f98', cents: d.cents, pct: d.pct }; })} />
        ) : (
          <Empty>Nenhuma despesa neste mês.</Empty>
        )}
      </Section>

      {bills.length > 0 && (
        <Section title="Próximas contas">
          {bills.map((bill, i) => (
            <Row key={i} title={bill.label} subtitle={bill.overdue ? `Atrasada · ${shortDate(bill.date)}` : dayLabel(bill.date, ledger.today)} value={brl(bill.amountCents)} tone={bill.overdue ? 'neg' : undefined}
              onClick={() => (bill.tx ? openTx(bill.tx) : go(`cartao/${bill.invoice!.cardId}/${bill.invoice!.month}`))} chevron />
          ))}
        </Section>
      )}

      <Section title="Últimas movimentações" action={<button className="flex min-h-9 items-center px-1 text-[14px] text-accent" onClick={() => go('movimentacoes')}>Histórico <ChevronRight size={16} /></button>}>
        {recent.length ? recent.map((t) => <TxRow key={t.id} ledger={ledger} tx={t} onClick={() => openTx(t)} showDate />) : <Empty>Toque em + para registrar o primeiro gasto.</Empty>}
      </Section>
    </Screen>
  );
}
