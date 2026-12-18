import { useEffect, useState } from 'react';
import { useStore } from '../app/store';
import { useUI } from '../app/ui';
import { cx } from '../ui/kit';

/** Indicação discreta do estado da sincronização. */
export function SyncBadge() {
  const { status, syncNow } = useStore();
  const { go } = useUI();
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', on);
    };
  }, []);
  let text = 'Sincronizado';
  let tone: 'ok' | 'warn' | 'bad' | 'busy' = 'ok';
  if (status.conflicts > 0) { text = status.conflicts === 1 ? '1 conflito' : `${status.conflicts} conflitos`; tone = 'bad'; }
  else if (status.state === 'auth') { text = 'Entre novamente'; tone = 'bad'; }
  else if (!online || status.state === 'offline') { text = status.pending ? `Offline · ${status.pending} a enviar` : 'Offline'; tone = 'warn'; }
  else if (status.state === 'syncing') { text = 'Sincronizando…'; tone = 'busy'; }
  else if (status.state === 'error') { text = 'Erro ao sincronizar'; tone = 'bad'; }
  else if (status.pending) { text = `${status.pending} a enviar`; tone = 'warn'; }
  return (
    <button
      onClick={() => (status.conflicts > 0 ? go('mais/conflitos') : syncNow())}
      className="flex min-h-9 items-center gap-1.5 rounded-full px-2 text-[12px] text-ink2"
      aria-label={`Sincronização: ${text}`}
      title={status.message}
    >
      <span className={cx('h-2 w-2 rounded-full', tone === 'ok' && 'bg-pos', tone === 'warn' && 'bg-warn', tone === 'bad' && 'bg-neg', tone === 'busy' && 'animate-pulse bg-accent')} />
      {text}
    </button>
  );
}
