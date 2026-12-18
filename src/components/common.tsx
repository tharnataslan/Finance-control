import { CreditCard, Repeat, Scale } from 'lucide-react';
import type { EffectiveTx, Ledger } from '../domain/ledger';
import { CategoryIcon } from './icons';
import { Row, cx } from '../ui/kit';
import { brl, shortDate } from '../ui/format';

export function categoryOf(ledger: Ledger, id: string | null) {
  return id ? ledger.categoriesById.get(id) ?? null : null;
}

export function TxIcon({ ledger, tx }: { ledger: Ledger; tx: EffectiveTx }) {
  if (tx.kind === 'adjustment')
    return (
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-fill text-ink2" aria-hidden>
        <Scale size={18} />
      </span>
    );
  const c = categoryOf(ledger, tx.categoryId);
  return <CategoryIcon icon={c?.icon ?? 'tag'} color={c?.color ?? '#8a8f98'} />;
}

export function txTitle(ledger: Ledger, tx: EffectiveTx) {
  return tx.description.trim() || categoryOf(ledger, tx.categoryId)?.name || (tx.kind === 'income' ? 'Receita' : tx.kind === 'adjustment' ? 'Ajuste de saldo' : 'Despesa');
}

export function StatusTag({ tx, today }: { tx: EffectiveTx; today: string }) {
  if (tx.kind === 'adjustment' || tx.method === 'card') return null;
  const pending = tx.virtual || tx.status === 'pending';
  if (!pending) return null;
  const late = tx.date < today;
  return (
    <span className={cx('ml-1 rounded px-1 text-[11px] font-medium', late ? 'bg-neg/10 text-neg' : 'bg-warnbg text-warn')}>
      {late ? (tx.kind === 'income' ? 'Atrasada' : 'Atrasada') : tx.kind === 'income' ? 'A receber' : 'Pendente'}
    </span>
  );
}

export function TxRow({ ledger, tx, onClick, showDate, amountOverride, sub }: { ledger: Ledger; tx: EffectiveTx; onClick?: () => void; showDate?: boolean; amountOverride?: number; sub?: string }) {
  const cat = categoryOf(ledger, tx.categoryId);
  const card = tx.cardId ? ledger.cardsById.get(tx.cardId) : null;
  const amount = amountOverride ?? tx.amountCents;
  const parts: string[] = [];
  if (showDate) parts.push(shortDate(tx.date));
  if (tx.kind !== 'adjustment' && cat && tx.description.trim()) parts.push(cat.name);
  if (card) parts.push(tx.installments > 1 ? `${card.name} · ${tx.installments}x` : card.name);
  if (sub) parts.push(sub);
  const sign = tx.kind === 'income' ? '+' : tx.kind === 'adjustment' ? (amount >= 0 ? '+' : '−') : '−';
  return (
    <Row
      icon={<TxIcon ledger={ledger} tx={tx} />}
      title={
        <span className="inline-flex max-w-full items-center">
          <span className="truncate">{txTitle(ledger, tx)}</span>
          {tx.recurrenceId && <Repeat size={12} className="ml-1 shrink-0 text-ink3" aria-label="recorrente" />}
          {tx.method === 'card' && tx.kind === 'expense' && <CreditCard size={12} className="ml-1 shrink-0 text-ink3" aria-label="cartão" />}
          <StatusTag tx={tx} today={ledger.today} />
        </span>
      }
      subtitle={parts.join(' · ') || undefined}
      value={`${sign} ${brl(Math.abs(amount))}`}
      tone={tx.kind === 'income' ? 'pos' : undefined}
      onClick={onClick}
    />
  );
}
