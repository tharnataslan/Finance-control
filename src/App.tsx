import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, DataProvider, useAuth, useData } from './data/store';
import { friendlyError, isConfigured, supabase } from './data/supabase';
import type { Household } from './data/types';
import { FeedbackProvider, Spinner, Button } from './components/ui';
import { PeriodProvider } from './components/period';
import { TxEditorProvider } from './components/TxForm';
import { Layout } from './components/Layout';
import { HouseholdSetup, Login, NotConfigured } from './auth/AuthScreens';
import Dashboard from './pages/Dashboard';

const Transactions = lazy(() => import('./pages/Transactions'));
const Monthly = lazy(() => import('./pages/Monthly'));
const Annual = lazy(() => import('./pages/Annual'));
const Wealth = lazy(() => import('./pages/Wealth'));
const Settings = lazy(() => import('./pages/Settings'));

export default function App() {
  if (!isConfigured) return <NotConfigured />;
  return (
    <FeedbackProvider>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </FeedbackProvider>
  );
}

function Gate() {
  const { session, loading } = useAuth();
  const [household, setHousehold] = useState<Household | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const userId = session?.user.id;

  const load = useCallback(async () => {
    if (!userId) return;
    setError(null);
    const { data, error } = await supabase.from('household_members').select('households(*)').eq('user_id', userId).limit(1).maybeSingle();
    if (error) return setError(friendlyError(error));
    setHousehold(((data as { households: Household } | null)?.households as Household) ?? null);
  }, [userId]);

  useEffect(() => {
    setHousehold(undefined);
    load();
  }, [load]);

  if (loading) return <Spinner />;
  if (!session) return <Login />;
  if (error)
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-over">{error}</p>
        <Button onClick={load}>Tentar novamente</Button>
      </div>
    );
  if (household === undefined) return <Spinner />;
  if (household === null) return <HouseholdSetup onDone={load} />;

  return (
    <DataProvider household={household} userId={session.user.id}>
      <Loaded />
    </DataProvider>
  );
}

function Loaded() {
  const { data, error, reload } = useData();
  if (!data)
    return error ? (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-over">{error}</p>
        <Button onClick={() => reload()}>Tentar novamente</Button>
      </div>
    ) : (
      <Spinner label="Carregando suas finanças…" />
    );
  return (
    <PeriodProvider>
      <BrowserRouter>
        <TxEditorProvider>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Dashboard />} />
              <Route path="lancamentos" element={<Lazy el={<Transactions />} />} />
              <Route path="mensal" element={<Lazy el={<Monthly />} />} />
              <Route path="anual" element={<Lazy el={<Annual />} />} />
              <Route path="patrimonio" element={<Lazy el={<Wealth />} />} />
              <Route path="config" element={<Lazy el={<Settings />} />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </TxEditorProvider>
      </BrowserRouter>
    </PeriodProvider>
  );
}

function Lazy({ el }: { el: React.ReactNode }) {
  return <Suspense fallback={<Spinner />}>{el}</Suspense>;
}
