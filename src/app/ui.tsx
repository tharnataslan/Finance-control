/** Estado de navegação e de interface (mês selecionado, telas, formulários abertos). */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { currentMonth, type MonthKey } from '../lib/dates';
import type { EffectiveTx } from '../domain/ledger';

/** Valores iniciais quando o formulário é aberto por uma ação específica (ex.: "Nova compra" no cartão). */
export type AddPreset = { kind?: 'income' | 'expense'; method?: 'cash' | 'card'; cardId?: string; date?: string };
export interface TxContext {
  installment?: number;
}

interface UI {
  route: string[];
  go: (path: string) => void;
  back: (fallback?: string) => void;
  month: MonthKey;
  setMonth: (m: MonthKey) => void;
  adding: AddPreset | null;
  openAdd: (p?: AddPreset) => void;
  closeAdd: () => void;
  editing: EffectiveTx | null;
  openEdit: (t: EffectiveTx) => void;
  closeEdit: () => void;
  viewing: { tx: EffectiveTx; ctx?: TxContext } | null;
  openTx: (t: EffectiveTx, ctx?: TxContext) => void;
  closeTx: () => void;
}

const Ctx = createContext<UI | null>(null);
export const useUI = () => {
  const u = useContext(Ctx);
  if (!u) throw new Error('useUI fora do provider');
  return u;
};

const parse = () => (location.hash.replace(/^#\/?/, '') || 'inicio').split('/').filter(Boolean);

export function UIProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<string[]>(parse);
  const [month, setMonth] = useState<MonthKey>(currentMonth());
  const [adding, setAdding] = useState<AddPreset | null>(null);
  const [editing, setEditing] = useState<EffectiveTx | null>(null);
  const [viewing, setViewing] = useState<{ tx: EffectiveTx; ctx?: TxContext } | null>(null);

  useEffect(() => {
    const on = () => {
      setRoute(parse());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  const go = useCallback((path: string) => {
    location.hash = `/${path}`;
  }, []);

  const value = useMemo<UI>(
    () => ({
      route,
      go,
      back: (fb?: string) => {
        if (window.history.length > 1) window.history.back();
        else go(fb ?? 'inicio');
      },
      month,
      setMonth,
      adding,
      openAdd: (p = {}) => setAdding(p),
      closeAdd: () => setAdding(null),
      editing,
      openEdit: (t) => {
        setViewing(null);
        setEditing(t);
      },
      closeEdit: () => setEditing(null),
      viewing,
      openTx: (tx, ctx) => setViewing({ tx, ctx }),
      closeTx: () => setViewing(null),
    }),
    [route, go, month, adding, editing, viewing],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
