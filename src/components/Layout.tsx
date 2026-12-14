import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { LayoutDashboard, ListOrdered, CalendarRange, BarChart3, Landmark, Plus, Settings, RefreshCw } from 'lucide-react';
import { useTxEditor } from './TxForm';
import { useData } from '../data/store';
import { IconButton, cx } from './ui';

export const NAV = [
  { to: '/', label: 'Dashboard', short: 'Início', icon: LayoutDashboard },
  { to: '/lancamentos', label: 'Lançamentos', short: 'Lançamentos', icon: ListOrdered },
  { to: '/mensal', label: 'Controle mensal', short: 'Mensal', icon: CalendarRange },
  { to: '/anual', label: 'Relatórios anuais', short: 'Anual', icon: BarChart3 },
  { to: '/patrimonio', label: 'Patrimônio', short: 'Patrimônio', icon: Landmark },
];

export function Layout() {
  const { openNew } = useTxEditor();
  const { data, error, reload } = useData();
  const loc = useLocation();
  const current = NAV.find((n) => n.to === loc.pathname) ?? (loc.pathname.startsWith('/config') ? { label: 'Configurações' } : NAV[0]);

  return (
    <div className="min-h-dvh md:flex">
      {/* Barra lateral (computador) */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line bg-surface px-3 py-5 md:flex">
        <div className="mb-6 flex items-center gap-2 px-3">
          <img src="/icons/icon-192.png" alt="" className="size-8 rounded-lg" />
          <div className="leading-tight">
            <p className="text-sm font-semibold">Finance Control</p>
            <p className="truncate text-xs text-ink-3">{data?.household.name}</p>
          </div>
        </div>
        <button onClick={() => openNew()} className="mb-4 flex h-11 items-center justify-center gap-2 rounded-xl bg-brand text-sm font-medium text-white transition hover:brightness-110">
          <Plus size={18} /> Novo lançamento
        </button>
        <nav className="flex flex-1 flex-col gap-1">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              className={({ isActive }) => cx('flex h-10 items-center gap-3 rounded-xl px-3 text-sm transition', isActive ? 'bg-brand/10 font-medium text-brand' : 'text-ink-2 hover:bg-surface-2')}
            >
              <n.icon size={18} /> {n.label}
            </NavLink>
          ))}
        </nav>
        <NavLink
          to="/config"
          className={({ isActive }) => cx('flex h-10 items-center gap-3 rounded-xl px-3 text-sm transition', isActive ? 'bg-brand/10 font-medium text-brand' : 'text-ink-2 hover:bg-surface-2')}
        >
          <Settings size={18} /> Configurações
        </NavLink>
      </aside>

      <div className="min-w-0 flex-1">
        {/* Topo (celular) */}
        <header className="safe-top sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur md:hidden">
          <div className="flex h-12 items-center justify-between px-4">
            <h1 className="text-base font-semibold">{current.label}</h1>
            <NavLink to="/config" aria-label="Configurações" className="inline-flex size-10 items-center justify-center rounded-xl text-ink-2">
              <Settings size={20} />
            </NavLink>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl px-4 pb-32 pt-4 md:px-8 md:pb-12 md:pt-8">
          {error && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-over/30 bg-over/5 px-4 py-3 text-sm text-over">
              <span>{error}</span>
              <IconButton label="Tentar novamente" onClick={() => reload()}>
                <RefreshCw size={16} />
              </IconButton>
            </div>
          )}
          <Outlet />
        </main>

        {/* Botão flutuante (celular) */}
        <button
          onClick={() => openNew()}
          aria-label="Novo lançamento"
          className="fixed bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] right-4 z-40 inline-flex size-14 items-center justify-center rounded-2xl bg-brand text-white shadow-lg shadow-brand/30 transition active:scale-95 md:hidden"
        >
          <Plus size={26} />
        </button>

        {/* Navegação inferior (celular) */}
        <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 backdrop-blur md:hidden">
          <div className="grid h-16 grid-cols-5">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.to === '/'}
                className={({ isActive }) => cx('flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition', isActive ? 'text-brand' : 'text-ink-3')}
              >
                <n.icon size={21} />
                {n.short}
              </NavLink>
            ))}
          </div>
        </nav>
      </div>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="hidden md:block">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-ink-2">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
