import { createContext, useContext, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addMonths, currentMonth, monthLabel, type MonthKey } from '../lib/dates';
import { IconButton } from './ui';

interface PeriodCtx {
  month: MonthKey;
  setMonth: (m: MonthKey) => void;
  year: number;
  setYear: (y: number) => void;
}

const Ctx = createContext<PeriodCtx | null>(null);

/** Mês/ano selecionados, compartilhados entre as telas. */
export function PeriodProvider({ children }: { children: ReactNode }) {
  const [month, setMonth] = useState<MonthKey>(currentMonth());
  const [year, setYear] = useState<number>(Number(currentMonth().slice(0, 4)));
  return <Ctx.Provider value={{ month, setMonth, year, setYear }}>{children}</Ctx.Provider>;
}

export function usePeriod() {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePeriod fora do provider');
  return c;
}

export function MonthPicker() {
  const { month, setMonth } = usePeriod();
  const isCurrent = month === currentMonth();
  return (
    <div className="flex items-center gap-1 rounded-xl border border-line bg-surface p-1">
      <IconButton label="Mês anterior" className="size-8" onClick={() => setMonth(addMonths(month, -1))}>
        <ChevronLeft size={18} />
      </IconButton>
      <label className="relative min-w-[9.5rem] cursor-pointer text-center text-sm font-medium capitalize">
        {monthLabel(month)}
        <input
          type="month"
          aria-label="Escolher mês"
          className="absolute inset-0 cursor-pointer opacity-0"
          value={month}
          onChange={(e) => e.target.value && setMonth(e.target.value)}
        />
      </label>
      <IconButton label="Próximo mês" className="size-8" onClick={() => setMonth(addMonths(month, 1))}>
        <ChevronRight size={18} />
      </IconButton>
      {!isCurrent && (
        <button className="mr-1 rounded-lg px-2 text-xs font-medium text-brand" onClick={() => setMonth(currentMonth())}>
          Hoje
        </button>
      )}
    </div>
  );
}

export function YearPicker() {
  const { year, setYear } = usePeriod();
  return (
    <div className="flex items-center gap-1 rounded-xl border border-line bg-surface p-1">
      <IconButton label="Ano anterior" className="size-8" onClick={() => setYear(year - 1)}>
        <ChevronLeft size={18} />
      </IconButton>
      <span className="min-w-[4rem] text-center text-sm font-medium num">{year}</span>
      <IconButton label="Próximo ano" className="size-8" onClick={() => setYear(year + 1)}>
        <ChevronRight size={18} />
      </IconButton>
    </div>
  );
}
