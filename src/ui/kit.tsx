/** Componentes visuais básicos (minimalistas, consistentes, com áreas de toque ≥ 44 px). */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { addMonths, type MonthKey } from '../lib/dates';
import { brl, monthName } from './format';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

export function Screen({ title, back, right, children }: { title: string; back?: () => void; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-2xl px-4 pb-32 pt-safe">
      <header className="flex min-h-14 items-end justify-between gap-2 pb-2 pt-3">
        <div className="flex min-w-0 items-center gap-1">
          {back && (
            <button onClick={back} className="-ml-2 flex h-11 w-11 items-center justify-center rounded-full text-accent" aria-label="Voltar">
              <ChevronLeft size={26} />
            </button>
          )}
          <h1 className={cx('truncate font-semibold tracking-tight', back ? 'text-xl' : 'text-[28px] leading-tight')}>{title}</h1>
        </div>
        {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
      </header>
      <div className="space-y-6">{children}</div>
    </div>
  );
}

export function Section({ title, action, children, flush }: { title?: string; action?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section>
      {(title || action) && (
        <div className="mb-1.5 flex items-center justify-between px-1">
          {title && <h2 className="text-[13px] font-medium uppercase tracking-wide text-ink2">{title}</h2>}
          {action}
        </div>
      )}
      {flush ? children : <div className="overflow-hidden rounded-2xl bg-surface">{children}</div>}
    </section>
  );
}

export function Row({
  icon, title, subtitle, value, valueSub, tone, onClick, chevron, children,
}: {
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  value?: ReactNode;
  valueSub?: ReactNode;
  tone?: 'pos' | 'neg' | 'warn' | 'muted';
  onClick?: () => void;
  chevron?: boolean;
  children?: ReactNode;
}) {
  const content = (
    <>
      {icon}
      <div className="min-w-0 flex-1 text-left">
        <div className="truncate text-[15px]">{title}</div>
        {subtitle && <div className="truncate text-[13px] text-ink2">{subtitle}</div>}
        {children}
      </div>
      {(value !== undefined || valueSub) && (
        <div className="shrink-0 text-right">
          <div className={cx('num text-[15px]', tone === 'pos' && 'text-pos', tone === 'neg' && 'text-neg', tone === 'warn' && 'text-warn', tone === 'muted' && 'text-ink2')}>{value}</div>
          {valueSub && <div className="text-[12px] text-ink2">{valueSub}</div>}
        </div>
      )}
      {chevron && <ChevronRight size={18} className="shrink-0 text-ink3" aria-hidden />}
    </>
  );
  const cls = 'flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 border-b border-line last:border-b-0';
  return onClick ? (
    <button type="button" onClick={onClick} className={cx(cls, 'active:bg-fill')}>
      {content}
    </button>
  ) : (
    <div className={cls}>{content}</div>
  );
}

export function Button({
  children, onClick, variant = 'primary', type = 'button', disabled, full, small,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'plain';
  type?: 'button' | 'submit';
  disabled?: boolean;
  full?: boolean;
  small?: boolean;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-xl font-medium transition-opacity disabled:opacity-40',
        small ? 'min-h-9 px-3 text-[14px]' : 'min-h-12 px-4 text-[16px]',
        full && 'w-full',
        variant === 'primary' && 'bg-accent text-white active:opacity-80',
        variant === 'secondary' && 'bg-fill text-accent active:opacity-70',
        variant === 'danger' && 'bg-fill text-neg active:opacity-70',
        variant === 'plain' && 'text-accent active:opacity-60',
      )}
    >
      {children}
    </button>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-xl bg-fill p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx('min-h-9 flex-1 rounded-[10px] px-2 text-[14px] font-medium', o.value === value ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(0,0,0,0.08)]' : 'text-ink2')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function MonthSwitcher({ month, onChange }: { month: MonthKey; onChange: (m: MonthKey) => void }) {
  return (
    <div className="flex items-center justify-between rounded-2xl bg-surface px-1">
      <button className="flex h-11 w-11 items-center justify-center text-accent" onClick={() => onChange(addMonths(month, -1))} aria-label="Mês anterior">
        <ChevronLeft size={22} />
      </button>
      <label className="relative flex-1 text-center text-[15px] font-medium">
        {monthName(month)}
        <input
          type="month"
          aria-label="Escolher mês"
          value={month}
          onChange={(e) => e.target.value && onChange(e.target.value)}
          className="absolute inset-0 cursor-pointer opacity-0"
        />
      </label>
      <button className="flex h-11 w-11 items-center justify-center text-accent" onClick={() => onChange(addMonths(month, 1))} aria-label="Próximo mês">
        <ChevronRight size={22} />
      </button>
    </div>
  );
}

export function Money({ cents, tone, signed, className }: { cents: number; tone?: 'auto' | 'pos' | 'neg' | 'none'; signed?: boolean; className?: string }) {
  const t = tone === 'auto' ? (cents < 0 ? 'neg' : cents > 0 ? 'pos' : 'none') : tone;
  const text = signed && cents > 0 ? `+${brl(cents)}` : brl(cents);
  return <span className={cx('num', t === 'pos' && 'text-pos', t === 'neg' && 'text-neg', className)}>{text}</span>;
}

export function Progress({ pct, state, label }: { pct: number | null; state: 'ok' | 'warning' | 'exceeded'; label: string }) {
  const w = Math.max(0, Math.min(100, pct ?? 0));
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-fill" role="progressbar" aria-label={label} aria-valuenow={Math.round(pct ?? 0)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx('h-full rounded-full', state === 'exceeded' ? 'bg-neg' : state === 'warning' ? 'bg-warn' : 'bg-accent')} style={{ width: `${w}%` }} />
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-8 text-center text-[14px] text-ink2">{children}</div>;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block px-1 text-[13px] text-ink2">{label}</span>
      {children}
      {hint && <span className="mt-1 block px-1 text-[12px] text-ink2">{hint}</span>}
    </label>
  );
}

export const inputCls = 'block min-h-12 w-full rounded-xl border border-line bg-surface px-3 outline-none focus:border-accent';

/** Campo de valor em reais: digitar números preenche da direita (centavos), como em apps de banco. */
export function MoneyInput({ value, onChange, autoFocus, large, label, allowNegative, caretEnd, className }: { value: number; onChange: (cents: number) => void; autoFocus?: boolean; large?: boolean; label: string; allowNegative?: boolean; caretEnd?: boolean; className?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [neg, setNeg] = useState(value < 0);
  useEffect(() => {
    if (!autoFocus) return;
    // Foco imediato (ainda dentro do toque) abre o teclado no iPhone; o atraso é só reserva.
    if (caretEnd) ref.current?.focus({ preventScroll: true });
    const t = setTimeout(() => ref.current?.focus({ preventScroll: true }), 50);
    return () => clearTimeout(t);
  }, [autoFocus, caretEnd]);
  // caretEnd: cursor no fim, sem selecionar o campo (os dígitos entram pela direita). Um toque no
  // meio do valor (iPhone) volta o cursor para o fim; seleções feitas pela pessoa são respeitadas.
  const toEnd = (el: HTMLInputElement) => {
    const n = el.value.length;
    if (el.selectionStart === el.selectionEnd && el.selectionStart !== n) el.setSelectionRange(n, n);
  };
  const abs = Math.abs(value);
  return (
    <div className="flex items-center gap-2">
      {allowNegative && (
        <button type="button" onClick={() => { setNeg(!neg); onChange(-value); }} className="min-h-12 rounded-xl bg-fill px-3 text-[15px]" aria-label="Inverter sinal">
          {value < 0 || neg ? '−' : '+'}
        </button>
      )}
      <input
        ref={ref}
        aria-label={label}
        inputMode="numeric"
        autoComplete="off"
        value={brl(abs)}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, '').slice(0, 12);
          const cents = Number(digits || '0');
          onChange((value < 0 || neg) && allowNegative ? -cents : cents);
        }}
        onFocus={(e) => {
          if (!caretEnd) return e.target.select();
          const n = e.target.value.length;
          e.target.setSelectionRange(n, n);
        }}
        onSelect={caretEnd ? (e) => toEnd(e.currentTarget) : undefined}
        className={cx('num w-full bg-transparent outline-none', large ? 'text-[40px] font-semibold tracking-tight' : cx(inputCls, 'text-[17px]'), className)}
      />
    </div>
  );
}

/** Área visível acima do teclado virtual (iPhone): o teclado não reduz o `dvh`. */
function useVisualViewport(enabled: boolean) {
  const [vp, setVp] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!enabled || !vv) return;
    const on = () => setVp(window.innerHeight - vv.height > 80 ? { top: vv.offsetTop, height: vv.height } : null);
    on();
    vv.addEventListener('resize', on);
    vv.addEventListener('scroll', on);
    return () => {
      vv.removeEventListener('resize', on);
      vv.removeEventListener('scroll', on);
    };
  }, [enabled]);
  return vp;
}

export function Sheet({ open, onClose, title, children, footer, keyboardAware }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; keyboardAware?: boolean }) {
  const vp = useVisualViewport(open && !!keyboardAware);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={title} style={vp ? { top: vp.top, height: vp.height, bottom: 'auto' } : undefined}>
      <div className="fade-in absolute inset-0 bg-black/30" onClick={onClose} />
      <div className={cx('sheet-in relative flex w-full max-w-lg flex-col rounded-t-3xl bg-bg sm:rounded-3xl', vp ? 'max-h-[calc(100%-8px)]' : 'max-h-[92dvh]')}>
        <div className="flex items-center justify-between px-4 pb-2 pt-3">
          <h2 className="text-[17px] font-semibold">{title}</h2>
          <button onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full bg-fill text-ink2" aria-label="Fechar">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 pb-4">{children}</div>
        {footer && <div className="border-t border-line px-4 pb-safe pt-3"><div className="pb-3">{footer}</div></div>}
        {!footer && <div className="pb-safe" />}
      </div>
    </div>
  );
}

/* ---------------- Diálogo de confirmação/escolha ---------------- */

interface ChoiceOpts<T extends string> {
  title: string;
  message?: string;
  choices: { value: T; label: string; danger?: boolean }[];
}
type AskFn = <T extends string>(o: ChoiceOpts<T>) => Promise<T | null>;
const ConfirmCtx = createContext<AskFn>(async () => null);
export const useAsk = () => useContext(ConfirmCtx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ opts: ChoiceOpts<string>; resolve: (v: string | null) => void } | null>(null);
  const ask = useCallback(<T extends string>(opts: ChoiceOpts<T>) => new Promise<T | null>((resolve) => setState({ opts, resolve: resolve as (v: string | null) => void })), []) as AskFn;
  const close = (v: string | null) => {
    state?.resolve(v);
    setState(null);
  };
  return (
    <ConfirmCtx.Provider value={ask}>
      {children}
      {state && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center" role="alertdialog" aria-modal="true" aria-label={state.opts.title}>
          <div className="fade-in absolute inset-0 bg-black/30" onClick={() => close(null)} />
          <div className="sheet-in relative w-full max-w-sm space-y-2 p-3 pb-safe">
            <div className="overflow-hidden rounded-2xl bg-surface">
              <div className="px-4 py-3 text-center">
                <div className="text-[15px] font-semibold">{state.opts.title}</div>
                {state.opts.message && <div className="mt-1 text-[13px] text-ink2">{state.opts.message}</div>}
              </div>
              {state.opts.choices.map((c) => (
                <button key={c.value} onClick={() => close(c.value)} className={cx('block min-h-12 w-full border-t border-line text-[16px] active:bg-fill', c.danger ? 'text-neg' : 'text-accent')}>
                  {c.label}
                </button>
              ))}
            </div>
            <button onClick={() => close(null)} className="mb-2 block min-h-12 w-full rounded-2xl bg-surface text-[16px] font-semibold text-accent active:bg-fill">
              Cancelar
            </button>
          </div>
        </div>
      )}
    </ConfirmCtx.Provider>
  );
}

/* ---------------- Aviso rápido (toast) ---------------- */
const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((m: string) => {
    setMsg(m);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(null), 2600);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && (
        <div className="pointer-events-none fixed inset-x-0 bottom-28 z-[70] flex justify-center px-4" role="status" aria-live="polite">
          <div className="fade-in rounded-full bg-ink/90 px-4 py-2 text-[14px] text-white">{msg}</div>
        </div>
      )}
    </ToastCtx.Provider>
  );
}
