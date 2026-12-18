import { useState } from 'react';
import { supabase, friendlyAuthError } from '../app/supabase';
import { Button, Field, inputCls } from '../ui/kit';

export function Login() {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setError(null);
    setInfo(null);
    if (mode === 'up' && password.length < 8) return setError('A senha precisa ter pelo menos 8 caracteres.');
    setBusy(true);
    try {
      if (mode === 'in') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
        if (error) throw error;
        if (!data.session) setInfo('Conta criada. Abra o e-mail de confirmação e depois entre aqui.');
      }
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-6 pt-safe pb-safe">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5">
        <div className="text-center">
          <img src="/icons/icon-192.png" alt="" className="mx-auto mb-3 h-16 w-16 rounded-2xl" />
          <h1 className="text-[26px] font-semibold tracking-tight">Finance Control</h1>
          <p className="mt-1 text-[14px] text-ink2">Finanças do casal, nos dois celulares.</p>
        </div>
        <Field label="E-mail da conta compartilhada">
          <input className={inputCls} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Senha">
          <input className={inputCls} type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} required minLength={mode === 'up' ? 8 : 1} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && <p className="text-[14px] text-neg" role="alert">{error}</p>}
        {info && <p className="text-[14px] text-pos" role="status">{info}</p>}
        <Button type="submit" full disabled={busy}>{busy ? 'Aguarde…' : mode === 'in' ? 'Entrar' : 'Criar conta'}</Button>
        <button type="button" className="block min-h-11 w-full text-[15px] text-accent" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setError(null); }}>
          {mode === 'in' ? 'Primeiro acesso? Criar a conta do casal' : 'Já tenho conta. Entrar'}
        </button>
        <p className="text-center text-[12px] text-ink3">Crie a conta uma única vez e use o mesmo e-mail e senha nos dois celulares.</p>
      </form>
    </div>
  );
}

export function NotConfigured() {
  return (
    <div className="mx-auto max-w-md space-y-3 px-6 py-16 pt-safe">
      <h1 className="text-[24px] font-semibold">Configuração pendente</h1>
      <p className="text-[15px] text-ink2">
        Defina as variáveis <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code> (arquivo <code>.env.local</code> ou configurações da Vercel) e publique novamente. Veja o passo a passo em INSTALACAO.md.
      </p>
    </div>
  );
}
