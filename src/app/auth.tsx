import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';

interface AuthCtx {
  session: Session | null;
  loading: boolean;
}

const Ctx = createContext<AuthCtx>({ session: null, loading: true });

/**
 * Sessão persistida pelo supabase-js no aparelho. Abre offline com a sessão salva; o token é
 * renovado automaticamente quando há internet. Se a renovação falhar de vez, volta ao login
 * (as alterações locais pendentes continuam guardadas e são enviadas após entrar de novo).
 */
export function AuthProvider({ children, forcedSession }: { children: ReactNode; forcedSession?: Session }) {
  const [state, setState] = useState<AuthCtx>(forcedSession ? { session: forcedSession, loading: false } : { session: null, loading: true });
  useEffect(() => {
    if (forcedSession) return;
    if (!supabase) {
      setState({ session: null, loading: false });
      return;
    }
    supabase.auth.getSession().then(({ data }) => setState({ session: data.session, loading: false }));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setState({ session, loading: false }));
    return () => data.subscription.unsubscribe();
  }, [forcedSession]);
  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
