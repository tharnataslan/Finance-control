import { useMemo } from 'react';
import { BarChart2, Home as HomeIcon, Menu, Plus, ArrowLeftRight, TrendingUp } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useAuth } from './app/auth';
import { DataProvider, useStore } from './app/store';
import { UIProvider, useUI } from './app/ui';
import { isConfigured, supabase } from './app/supabase';
import { SupabaseRemote } from './sync/supabaseRemote';
import { ConfirmProvider, ToastProvider, cx } from './ui/kit';
import { Home } from './screens/Home';
import { Movements } from './screens/Movements';
import { CardDetail } from './screens/CardDetail';
import { Planning } from './screens/Planning';
import { Investments } from './screens/Investments';
import { More } from './screens/More';
import { Login, NotConfigured } from './screens/Login';
import { QuickAddSheet } from './components/TxForm';
import { TxDetailSheet } from './components/TxDetail';

export function App({ client = supabase, configured = isConfigured }: { client?: SupabaseClient | null; configured?: boolean }) {
  const { session, loading } = useAuth();
  const remote = useMemo(() => (client ? new SupabaseRemote(client) : null), [client]);
  if (!configured || !client || !remote) return <NotConfigured />;
  if (loading) return <div className="min-h-dvh" />;
  if (!session) return <Login />;
  return (
    <ToastProvider>
      <ConfirmProvider>
        <UIProvider>
          <DataProvider key={session.user.id} userId={session.user.id} remote={remote} client={client} onSignOut={async () => { await client.auth.signOut({ scope: 'local' }); }}>
            <Shell />
          </DataProvider>
        </UIProvider>
      </ConfirmProvider>
    </ToastProvider>
  );
}

const TABS = [
  { id: 'inicio', label: 'Início', icon: HomeIcon },
  { id: 'movimentacoes', label: 'Movimentações', icon: ArrowLeftRight },
  { id: 'planejamento', label: 'Planejamento', icon: BarChart2 },
  { id: 'investimentos', label: 'Investimentos', icon: TrendingUp },
  { id: 'mais', label: 'Mais', icon: Menu },
];

function Shell() {
  const { ready } = useStore();
  const { route, go, openAdd } = useUI();
  const top = route[0] === 'cartao' ? 'movimentacoes' : route[0];
  if (!ready) return <div className="flex min-h-dvh items-center justify-center text-ink2">Carregando…</div>;
  let screen;
  switch (route[0]) {
    case 'movimentacoes': screen = <Movements />; break;
    case 'cartao': screen = <CardDetail />; break;
    case 'planejamento': screen = <Planning />; break;
    case 'investimentos': screen = <Investments />; break;
    case 'mais': screen = <More />; break;
    default: screen = <Home />;
  }
  return (
    <div className="min-h-dvh">
      <main>{screen}</main>
      <button
        onClick={() => openAdd()}
        className="fixed right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-accent text-white shadow-[0_4px_14px_rgba(10,102,216,0.35)] active:scale-95 sm:right-[max(1.25rem,calc(50%-20rem))]"
        style={{ bottom: 'calc(72px + env(safe-area-inset-bottom))' }}
        aria-label="Novo lançamento"
      >
        <Plus size={28} strokeWidth={2.2} />
      </button>
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur pb-safe" aria-label="Navegação principal">
        <div className="mx-auto flex max-w-2xl">
          {TABS.map((t) => {
            const active = (top || 'inicio') === t.id;
            const Icon = t.icon;
            return (
              <button key={t.id} onClick={() => go(t.id)} aria-current={active ? 'page' : undefined}
                className={cx('flex min-h-[56px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[10px] tracking-tight', active ? 'text-accent' : 'text-ink3')}>
                <Icon size={22} strokeWidth={active ? 2.2 : 1.8} />
                <span className="max-w-full truncate px-0.5">{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
      <QuickAddSheet />
      <TxDetailSheet />
    </div>
  );
}
