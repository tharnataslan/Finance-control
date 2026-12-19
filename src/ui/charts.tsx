/** Gráficos minimalistas em SVG (sem bibliotecas). Valores sempre acompanhados de rótulo em texto. */
import { formatCompactBRL } from '../lib/money';
import { brl } from './format';

export function CategoryBars({ items }: { items: { label: string; color: string; cents: number; pct: number | null }[] }) {
  const max = Math.max(1, ...items.map((i) => i.cents));
  return (
    <ul className="space-y-3 px-4 py-3">
      {items.map((i) => (
        <li key={i.label}>
          <div className="mb-1 flex items-baseline justify-between gap-2 text-[14px]">
            <span className="truncate">{i.label}</span>
            <span className="num shrink-0 text-ink2">
              {brl(i.cents)}
              {i.pct !== null && <span className="ml-1.5 text-[12px] text-ink3">{i.pct.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%</span>}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-fill">
            <div className="h-full rounded-full" style={{ width: `${(Math.max(0, i.cents) / max) * 100}%`, background: i.color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function PairedColumns({ data, labels }: { data: { label: string; a: number; b: number }[]; labels: [string, string] }) {
  const W = 320, H = 150, pad = 18;
  const max = Math.max(1, ...data.flatMap((d) => [d.a, d.b]));
  const slot = (W - 8) / Math.max(1, data.length);
  const bw = Math.min(10, slot / 3);
  return (
    <figure className="px-3 py-3">
      <svg viewBox={`0 0 ${W} ${H + pad}`} className="w-full" role="img" aria-label={`${labels[0]} e ${labels[1]} por mês`}>
        <line x1="0" x2={W} y1={H} y2={H} stroke="var(--color-line)" />
        {data.map((d, i) => {
          const x = 4 + i * slot + slot / 2;
          const ha = (Math.max(0, d.a) / max) * (H - 8);
          const hb = (Math.max(0, d.b) / max) * (H - 8);
          return (
            <g key={d.label}>
              <rect x={x - bw - 1} y={H - ha} width={bw} height={ha} rx="2" fill="var(--color-pos)">
                <title>{`${d.label} · ${labels[0]}: ${brl(d.a)}`}</title>
              </rect>
              <rect x={x + 1} y={H - hb} width={bw} height={hb} rx="2" fill="var(--color-neg)" opacity="0.85">
                <title>{`${d.label} · ${labels[1]}: ${brl(d.b)}`}</title>
              </rect>
              <text x={x} y={H + 13} textAnchor="middle" fontSize="9" fill="var(--color-ink2)">{d.label}</text>
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-1 flex gap-4 px-1 text-[12px] text-ink2">
        <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-sm bg-pos" />{labels[0]}</span>
        <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-sm bg-neg" />{labels[1]}</span>
      </figcaption>
    </figure>
  );
}

export function LineChart({ data, label, color = 'var(--color-accent)' }: { data: { label: string; v: number }[]; label: string; color?: string }) {
  const W = 320, H = 140, pad = 18, left = 40;
  if (!data.length) return null;
  const vals = data.map((d) => d.v);
  let min = Math.min(0, ...vals), max = Math.max(0, ...vals);
  if (min === max) max = min + 1;
  const x = (i: number) => left + (data.length === 1 ? (W - left) / 2 : (i * (W - left - 6)) / (data.length - 1));
  const y = (v: number) => 6 + ((max - v) / (max - min)) * (H - 12);
  const path = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.v).toFixed(1)}`).join(' ');
  return (
    <figure className="px-3 py-3">
      <svg viewBox={`0 0 ${W} ${H + pad}`} className="w-full" role="img" aria-label={label}>
        <line x1={left} x2={W} y1={y(0)} y2={y(0)} stroke="var(--color-line)" />
        <text x={left - 4} y={y(max) + 4} textAnchor="end" fontSize="9" fill="var(--color-ink2)">{formatCompactBRL(max)}</text>
        {min < 0 && <text x={left - 4} y={y(min) + 3} textAnchor="end" fontSize="9" fill="var(--color-ink2)">{formatCompactBRL(min)}</text>}
        <text x={left - 4} y={y(0) + 3} textAnchor="end" fontSize="9" fill="var(--color-ink2)">0</text>
        <path d={path} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {data.map((d, i) => (
          <g key={d.label}>
            <circle cx={x(i)} cy={y(d.v)} r="2.5" fill={d.v < 0 ? 'var(--color-neg)' : color}>
              <title>{`${d.label}: ${brl(d.v)}`}</title>
            </circle>
            {(data.length <= 7 || i % 2 === 0 || i === data.length - 1) && (
              <text x={x(i)} y={H + 13} textAnchor="middle" fontSize="9" fill="var(--color-ink2)">{d.label}</text>
            )}
          </g>
        ))}
      </svg>
    </figure>
  );
}
