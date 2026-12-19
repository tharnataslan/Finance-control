/**
 * Camada de dados do app: banco local (IndexedDB) + sincronização com o Supabase.
 * As telas leem `state`/`ledger` e gravam apenas via `commit(changes)`.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildLedger, type Ledger } from '../domain/ledger';
import { defaultCategories } from '../domain/defaults';
import type { Change } from '../domain/operations';
import { SETTINGS_ID, type FinanceState } from '../domain/types';
import { validateRecord } from '../domain/validation';
import { SyncEngine } from '../sync/engine';
import { deleteLocalDB, getMeta, openLocalDB, setMeta, type LocalDB } from '../sync/localdb';
import type { Remote, SyncStatus, Conflict, Data } from '../sync/types';
import { buildState } from './state';

interface Store {
  ready: boolean;
  state: FinanceState;
  ledger: Ledger;
  status: SyncStatus;
  conflicts: Conflict[];
  commit: (changes: Change[]) => Promise<void>;
  syncNow: () => void;
  resolveConflict: (key: string, choice: 'mine' | 'theirs') => Promise<void>;
  signOut: (opts?: { force?: boolean }) => Promise<{ ok: boolean; pending: number }>;
}

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore fora do DataProvider');
  return s;
}

const EMPTY = buildState([]);

interface Props {
  userId: string;
  remote: Remote;
  client?: SupabaseClient | null;
  onSignOut: () => Promise<void>;
  children: ReactNode;
}

export function DataProvider({ userId, remote, client, onSignOut, children }: Props) {
  const [state, setState] = useState<FinanceState>(EMPTY);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<SyncStatus>({ state: 'idle', pending: 0, conflicts: 0, lastSyncAt: null });
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [tick, setTick] = useState(0);
  const engineRef = useRef<SyncEngine | null>(null);
  const dbRef = useRef<LocalDB | null>(null);

  useEffect(() => {
    let cancelled = false;
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    const cleanups: (() => void)[] = [];
    (async () => {
      const db = await openLocalDB(userId);
      if (cancelled) return db.close();
      dbRef.current = db;
      const reload = async () => {
        const [records, cs] = await Promise.all([engine.loadRecords(), engine.conflicts()]);
        if (cancelled) return;
        setState(buildState(records));
        setConflicts(cs);
      };
      const scheduleReload = () => {
        if (reloadTimer) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(reload, 30);
      };
      const engine = new SyncEngine(db, remote, { onData: scheduleReload, onStatus: (s) => !cancelled && setStatus(s) });
      engineRef.current = engine;
      await reload();
      await engine.refreshStatus();
      setReady(true);
      if ('storage' in navigator && navigator.storage?.persist) navigator.storage.persist().catch(() => {});

      // As categorias padrão só são criadas depois de uma sincronização completa com o servidor,
      // para não competir com dados que o outro celular já criou.
      const syncAndSeed = async () => {
        await engine.sync();
        if (cancelled || engine.getStatus().state !== 'idle') return;
        if (!(await getMeta<boolean>(db, 'seeded'))) {
          await ensureDefaults(engine);
          await setMeta(db, 'seeded', true);
        }
      };
      await syncAndSeed();

      // Gatilhos de sincronização: voltar a internet, voltar ao app, a cada 30 s e tempo real.
      const kick = () => void syncAndSeed();
      const onVisible = () => document.visibilityState === 'visible' && kick();
      window.addEventListener('online', kick);
      document.addEventListener('visibilitychange', onVisible);
      const interval = setInterval(() => document.visibilityState === 'visible' && kick(), 30000);
      cleanups.push(() => {
        window.removeEventListener('online', kick);
        document.removeEventListener('visibilitychange', onVisible);
        clearInterval(interval);
      });
      if (client) {
        let t: ReturnType<typeof setTimeout> | null = null;
        const channel = client.channel(`fc-${userId}`);
        for (const table of ['settings', 'categories', 'cards', 'transactions', 'recurrences', 'invoice_payments', 'investments', 'goals']) {
          channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `user_id=eq.${userId}` }, () => {
            if (t) clearTimeout(t);
            t = setTimeout(kick, 400);
          });
        }
        channel.subscribe();
        cleanups.push(() => void client.removeChannel(channel));
      }
    })();
    return () => {
      cancelled = true;
      cleanups.forEach((c) => c());
      if (reloadTimer) clearTimeout(reloadTimer);
      dbRef.current?.close();
      dbRef.current = null;
      engineRef.current = null;
    };
  }, [userId, remote, client]);

  // Recalcula o "hoje" à meia-noite / ao voltar ao app.
  useEffect(() => {
    const onVis = () => document.visibilityState === 'visible' && setTick((x) => x + 1);
    document.addEventListener('visibilitychange', onVis);
    const i = setInterval(() => setTick((x) => x + 1), 60_000);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(i);
    };
  }, []);

  const ledger = useMemo(() => buildLedger(state), [state, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = useCallback(async (changes: Change[]) => {
    const engine = engineRef.current;
    if (!engine || !changes.length) return;
    for (const c of changes) {
      const errors = validateRecord(c.table, c.record);
      if (errors.length) throw new Error(`Dados inválidos (${c.table}): ${errors.join(', ')}`);
    }
    await engine.apply(changes.map((c) => ({ table: c.table, record: c.record as unknown as Data, deleted: c.deleted })));
    setTimeout(() => void engine.sync(), 250);
  }, []);

  const syncNow = useCallback(() => void engineRef.current?.sync(), []);
  const resolveConflict = useCallback(async (key: string, choice: 'mine' | 'theirs') => {
    await engineRef.current?.resolve(key, choice);
  }, []);

  const signOut = useCallback(
    async (opts?: { force?: boolean }) => {
      const engine = engineRef.current;
      if (engine) {
        await engine.sync();
        const pending = await engine.pendingCount();
        if (pending > 0 && !opts?.force) return { ok: false, pending };
      }
      dbRef.current?.close();
      dbRef.current = null;
      await deleteLocalDB(userId); // não deixa dados financeiros no aparelho após sair
      await onSignOut();
      return { ok: true, pending: 0 };
    },
    [userId, onSignOut],
  );

  const value = useMemo<Store>(
    () => ({ ready, state, ledger, status, conflicts, commit, syncNow, resolveConflict, signOut }),
    [ready, state, ledger, status, conflicts, commit, syncNow, resolveConflict, signOut],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Cria categorias padrão e o registro de configurações (ids fixos: não duplica entre aparelhos). */
async function ensureDefaults(engine: SyncEngine) {
  const records = await engine.loadRecords();
  const has = new Set(records.map((r) => r.key));
  const changes = defaultCategories(new Date().toISOString())
    .filter((c) => !has.has(`categories:${c.id}`))
    .map((c) => ({ table: 'categories' as const, record: c as unknown as Data }));
  if (!has.has(`settings:${SETTINGS_ID}`)) {
    changes.push({
      table: 'settings' as never,
      record: { id: SETTINGS_ID, createdAt: new Date().toISOString(), initialBalanceCents: 0, monthlyBudgetCents: null } as unknown as Data,
    });
  }
  if (changes.length) {
    await engine.apply(changes);
    await engine.sync();
  }
}
