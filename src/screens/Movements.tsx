import { useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, CreditCard, Plus, Receipt } from 'lucide-react';
import { dateInMonth, monthOf, todayISO } from '../lib/dates';
import { cardSummary } from '../domain/finance';
import { splitIsCurrent, virtualOccurrence, type EffectiveTx } from '../domain/ledger';
import { editTx, endRecurrence } from '../domain/operations';
import type { Recurrence } from '../domain/types';
import { useStore } from '../app/store';
import { useUI } from '../app/ui';
import { Button, Empty, Field, MoneyInput, MonthSwitcher, Row, Screen, Section, Segmented, Sheet, inputCls, useAsk, useToast } from '../ui/kit';
import { brl, dayLabel, shortDate } from '../ui/format';
import { TxRow, categoryOf } from '../components/common';
import { CategoryIcon } from '../components/icons';
import { SyncBadge } from '../components/SyncBadge';
import { CardFormSheet } from './CardDetail';

type Tab = 'historico' | 'cartoes' | 'recorrencias';

export function Movements() {
  const { route, go } = useUI();
  const tab = (route[1] as Tab) || 'historico';
  return (
    <Screen title="Movimentações" right={<SyncBadge />}>
      <Segmented
        label="Seção"
        value={tab}
        onChange={(t) => go(`movimentacoes/${t}`)}
        options={[{ value: 'historico', label: 'Histórico' }, { value: 'cartoes', label: 'Cartões' }, { value: 'recorrencias', label: 'Recorrentes' }]}
      />
      {tab === 'historico' && <History />}
      {tab === 'cartoes' && <Cards />}
      {tab === 'recorrencias' && <Recurrences />}
    </Screen>
  );
}

type Item =
  | { type: 'tx'; date: string; tx: EffectiveTx; key: string }
  | { type: 'invoice'; date: string; key: string; cardId: string; month: string; amount: number; label: string }
  | { type: 'inv'; date: string; key: string; label: string; amount: number; positive: boolean };

function History() {
  const { ledger, state } = useStore();
  const { month, setMonth, openTx, go, route } = useUI();
  const filter = (route[2] as 'receitas' | 'despesas' | undefined) ?? 'todas';
  const items = useMemo(() => {
    const out: Item[] = [];
    for (const t of ledger.txs) {
      if (monthOf(t.date) !== month) continue;
      if (filter === 'receitas' && t.kind !== 'income') continue;
      if (filter === 'despesas' && t.kind !== 'expense') continue;
      out.push({ type: 'tx', date: t.date, tx: t, key: t.id });
    }
    if (filter === 'todas') {
      for (const p of state.invoicePayments) {
        if (monthOf(p.date) !== month) continue;
        const card = ledger.cardsById.get(p.cardId);
        out.push({ type: 'invoice', date: p.date, key: p.id, cardId: p.cardId, month: p.invoiceMonth, amount: p.amountCents, label: card ? `Pagamento da fatura ${card.name}` : 'Pagamento de fatura (cartão excluído)' });
      }
      for (const i of state.investments) {
        if (monthOf(i.date) !== month || i.type === 'valuation') continue;
        out.push({ type: 'inv', date: i.date, key: i.id, label: i.type === 'contribution' ? 'Aporte em investimentos' : 'Resgate de investimentos', amount: i.amountCents, positive: i.type === 'withdrawal' });
      }
    }
    return out.sort((a, b) => b.date.localeCompare(a.date) || (b.type === 'tx' && a.type === 'tx' ? b.tx.createdAt.localeCompare(a.tx.createdAt) : 0));
  }, [ledger, state, month, filter]);
  const groups = useMemo(() => {
    const g = new Map<string, Item[]>();
    for (const i of items) g.set(i.date, [...(g.get(i.date) ?? []), i]);
    return [...g.entries()];
  }, [items]);

  return (
    <>
      <MonthSwitcher month={month} onChange={setMonth} />
      <Segmented
        label="Filtro"
        value={filter}
        onChange={(f) => go(f === 'todas' ? 'movimentacoes/historico' : `movimentacoes/historico/${f}`)}
        options={[{ value: 'todas', label: 'Todas' }, { value: 'receitas', label: 'Receitas' }, { value: 'despesas', label: 'Despesas' }]}
      />
      {groups.length === 0 && (
        <Section>
          <Empty>Nenhuma movimentação neste mês.</Empty>
        </Section>
      )}
      {groups.map(([date, list]) => (
        <Section key={date} title={dayLabel(date, ledger.today)}>
          {list.map((i) =>
            i.type === 'tx' ? (
              <TxRow key={i.key} ledger={ledger} tx={i.tx} onClick={() => openTx(i.tx)} />
            ) : i.type === 'invoice' ? (
              <Row key={i.key} icon={<span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-fill text-ink2"><Receipt size={18} /></span>} title={i.label} subtitle="Não é despesa nova: as compras já contam no mês da fatura" value={`− ${brl(i.amount)}`} onClick={() => go(`cartao/${i.cardId}/${i.month}`)} />
            ) : (
              <Row key={i.key} icon={<span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-fill text-ink2">{i.positive ? <ArrowDownToLine size={18} /> : <ArrowUpFromLine size={18} />}</span>} title={i.label} subtitle="Movimentação patrimonial" value={`${i.positive ? '+' : '−'} ${brl(i.amount)}`} onClick={() => go('mais/patrimonio')} />
            ),
          )}
        </Section>
      ))}
    </>
  );
}

function Cards() {
  const { ledger, state } = useStore();
  const { go } = useUI();
  const [adding, setAdding] = useState(false);
  const active = state.cards.filter((c) => !c.archived);
  const archived = state.cards.filter((c) => c.archived);
  return (
    <>
      <Section>
        {active.length === 0 && <Empty>Nenhum cartão cadastrado.</Empty>}
        {active.map((c) => {
          const s = cardSummary(ledger, c);
          return (
            <Row key={c.id} icon={<span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-fill text-ink2"><CreditCard size={18} /></span>}
              title={c.name}
              subtitle={s.nextDue ? `${s.nextDue.status === 'overdue' ? 'Atrasada' : 'Vence'} ${shortDate(s.nextDue.dueDate)} · ${brl(s.nextDue.openCents)}` : 'Sem faturas em aberto'}
              value={brl(s.current.totalCents)} valueSub={`disponível ${brl(s.availableCents)}`} onClick={() => go(`cartao/${c.id}`)} chevron />
          );
        })}
      </Section>
      <Button variant="secondary" full onClick={() => setAdding(true)}><Plus size={18} /> Adicionar cartão</Button>
      {archived.length > 0 && (
        <Section title="Arquivados">
          {archived.map((c) => <Row key={c.id} title={c.name} onClick={() => go(`cartao/${c.id}`)} chevron />)}
        </Section>
      )}
      {adding && <CardFormSheet onClose={() => setAdding(false)} />}
    </>
  );
}

function Recurrences() {
  const { ledger, state } = useStore();
  const [editing, setEditing] = useState<Recurrence | null>(null);
  const cur = ledger.currentMonth;
  const byId = new Map(state.recurrences.map((r) => [r.id, r]));
  const active = state.recurrences.filter((r) => (!r.endMonth || r.endMonth >= cur) && splitIsCurrent(r, byId));
  const groups: [string, Recurrence[]][] = [
    ['Receitas', active.filter((r) => r.kind === 'income')],
    ['Despesas', active.filter((r) => r.kind === 'expense')],
  ];
  return (
    <>
      {active.length === 0 && (
        <Section>
          <Empty>Nenhuma recorrência. Ao lançar, use “Mais opções → Repetir todo mês”.</Empty>
        </Section>
      )}
      {groups.map(([title, list]) =>
        list.length ? (
          <Section key={title} title={title}>
            {list.map((r) => {
              const c = categoryOf(ledger, r.categoryId);
              const card = r.cardId ? ledger.cardsById.get(r.cardId) : null;
              return (
                <Row key={r.id} icon={<CategoryIcon icon={c?.icon ?? 'tag'} color={c?.color ?? '#8a8f98'} />} title={r.description}
                  subtitle={[`todo dia ${r.day}`, card?.name, r.variable && 'valor variável', r.startMonth > cur && `a partir de ${r.startMonth.slice(5)}/${r.startMonth.slice(0, 4)}`].filter(Boolean).join(' · ')}
                  value={brl(r.amountCents)} tone={r.kind === 'income' ? 'pos' : undefined} onClick={() => setEditing(r)} chevron />
              );
            })}
          </Section>
        ) : null,
      )}
      {editing && <RecurrenceSheet rec={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function RecurrenceSheet({ rec, onClose }: { rec: Recurrence; onClose: () => void }) {
  const { state, ledger, commit } = useStore();
  const ask = useAsk();
  const toast = useToast();
  const [description, setDescription] = useState(rec.description);
  const [amount, setAmount] = useState(rec.amountCents);
  const [day, setDay] = useState(rec.day);
  const [categoryId, setCategoryId] = useState(rec.categoryId);
  const from = rec.startMonth > ledger.currentMonth ? rec.startMonth : ledger.currentMonth;
  const occ = virtualOccurrence(rec, from);
  const cats = state.categories.filter((c) => c.kind === rec.kind && (!c.archived || c.id === rec.categoryId));

  async function save() {
    if (!description.trim() || amount <= 0) return;
    const date = dateInMonth(from, day);
    const changes = editTx(state, occ, { description: description.trim(), amountCents: amount, categoryId, date }, 'future').map((c) =>
      c.table === 'recurrences' && !c.deleted && (c.record as Recurrence).startMonth === from ? { ...c, record: { ...(c.record as Recurrence), day } } : c,
    );
    await commit(changes);
    toast('Recorrência atualizada');
    onClose();
  }
  async function end() {
    const ok = await ask({ title: 'Encerrar recorrência?', message: 'Os lançamentos pendentes a partir deste mês serão removidos. Os já pagos ou recebidos são mantidos.', choices: [{ value: 'yes', label: 'Encerrar', danger: true }] });
    if (!ok) return;
    await commit(endRecurrence(state, rec, from));
    toast('Recorrência encerrada');
    onClose();
  }
  return (
    <Sheet open onClose={onClose} title="Recorrência" footer={<Button full onClick={save}>Salvar a partir deste mês</Button>}>
      <div className="space-y-3">
        <Field label="Descrição"><input className={inputCls} value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label={rec.variable ? 'Valor estimado' : 'Valor'}><MoneyInput label="Valor" value={amount} onChange={setAmount} /></Field>
        <Field label="Dia do mês">
          <select className={inputCls} value={day} onChange={(e) => setDay(Number(e.target.value))}>
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </Field>
        <Field label="Categoria">
          <select className={inputCls} value={categoryId ?? ''} onChange={(e) => setCategoryId(e.target.value || null)}>
            <option value="">Sem categoria</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <p className="px-1 text-[13px] text-ink2">As alterações valem a partir de {from.slice(5)}/{from.slice(0, 4)}. Meses anteriores e lançamentos já confirmados não mudam.</p>
        <Button variant="danger" full onClick={end}>Encerrar recorrência</Button>
        <p className="px-1 text-[12px] text-ink3">Criada em {todayISO(new Date(rec.createdAt)).split('-').reverse().join('/')}</p>
      </div>
    </Sheet>
  );
}
