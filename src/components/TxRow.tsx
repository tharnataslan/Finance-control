import { ArrowLeftRight, Repeat } from 'lucide-react';
import type { Category, Transaction } from '../data/types';
import { KIND_LABELS, STATUS_LABELS } from '../data/types';
import { formatBRL } from '../lib/money';
import { formatDate } from '../lib/dates';
import { CategoryIcon } from './icons';
import { Badge, cx } from './ui';

export function TxRow({ tx, category, onClick, action }: { tx: Transaction; category?: Category; onClick?: () => void; action?: React.ReactNode }) {
  const sign = tx.kind === 'income' || tx.kind === 'refund' ? '+' : tx.kind === 'expense' ? '−' : '';
  const tone = tx.kind === 'income' || tx.kind === 'refund' ? 'text-income' : tx.kind === 'expense' ? 'text-ink' : 'text-ink-2';
  return (
    <div className="flex items-center gap-3 py-2.5">
      <button type="button" onClick={onClick} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        {tx.kind === 'transfer' ? (
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-ink-2">
            <ArrowLeftRight size={18} />
          </span>
        ) : (
          <CategoryIcon icon={category?.icon ?? 'tag'} color={category?.color ?? '#808080'} />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium text-ink">{tx.description}</span>
            {tx.recurrence_id && <Repeat size={12} className="shrink-0 text-ink-3" aria-label="Recorrente" />}
          </span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-3">
            <span>{formatDate(tx.date)}</span>
            <span>·</span>
            <span className="truncate">{tx.kind === 'transfer' ? KIND_LABELS.transfer : (category?.name ?? 'Sem categoria')}</span>
            {tx.kind === 'refund' && <Badge tone="income">Estorno</Badge>}
            {tx.status === 'pending' && <Badge tone="warn">{STATUS_LABELS[tx.kind].pending}</Badge>}
          </span>
        </span>
        <span className={cx('shrink-0 text-sm font-semibold num', tone, tx.status === 'pending' && 'opacity-60')}>
          {sign} {formatBRL(tx.amount_cents)}
        </span>
      </button>
      {action}
    </div>
  );
}
