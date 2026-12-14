import { useState, type ReactNode } from 'react';
import { friendlyError, supabase } from '../data/supabase';
import { Button, Field, Segmented, inputCls } from '../components/ui';

function Shell({ children, title, subtitle }: { children: ReactNode; title: string; subtitle?: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm animate-in">
        <div className="mb-8 flex flex-col items-center text-center">
          <img src="/icons/icon-192.png" alt="" className="mb-4 size-14 rounded-2xl" />
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-ink-2">{subtitle}</p>}
        </div>
        <div className="rounded-2xl border border-line bg-surface p-5">{children}</div>
      </div>
    </div>
  );
}

export function NotConfigured() {
  return (
    <Shell title="Configuração pendente" subtitle="O banco de dados ainda não foi conectado.">
      <p className="text-sm text-ink-2">
        Defina <code className="rounded bg-surface-2 px-1">VITE_SUPABASE_URL</code> e{' '}
        <code className="rounded bg-surface-2 px-1">VITE_SUPABASE_ANON_KEY</code> nas variáveis de ambiente da hospedagem (ou em{' '}
        <code className="rounded bg-surface-2 px-1">.env.local</code>) e publique novamente. Veja o README.
      </p>
    </Shell>
  );
}

export function Login() {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError('Informe um e-mail válido.');
    if (password.length < 6) return setError('A senha precisa ter pelo menos 6 caracteres.');
    setLoading(true);
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } });
        if (error) throw error;
        if (!data.session) setInfo('Conta criada. Confirme pelo link enviado ao seu e-mail e depois entre.');
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  };

  const reset = async () => {
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError('Digite seu e-mail acima para recuperar a senha.');
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
    if (error) setError(friendlyError(error));
    else setInfo('Enviamos um link de recuperação para o seu e-mail.');
  };

  return (
    <Shell title="Finance Control" subtitle="Suas finanças, organizadas e compartilhadas.">
      <Segmented
        value={mode}
        onChange={setMode}
        className="mb-5 flex w-full"
        options={[
          { value: 'signin', label: 'Entrar' },
          { value: 'signup', label: 'Criar conta' },
        ]}
      />
      <form className="space-y-4" onSubmit={submit}>
        <Field label="E-mail">
          <input className={inputCls} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Senha">
          <input
            className={inputCls}
            type="password"
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {error && <p className="text-sm text-over">{error}</p>}
        {info && <p className="text-sm text-income">{info}</p>}
        <Button type="submit" className="w-full" loading={loading}>
          {mode === 'signin' ? 'Entrar' : 'Criar conta'}
        </Button>
        {mode === 'signin' && (
          <button type="button" onClick={reset} className="w-full text-center text-xs text-ink-2 hover:text-ink">
            Esqueci minha senha
          </button>
        )}
      </form>
    </Shell>
  );
}

export function HouseholdSetup({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [name, setName] = useState('Nossa casa');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { error } =
        mode === 'create'
          ? await supabase.rpc('create_household', { p_name: name.trim() || 'Minha casa' })
          : await supabase.rpc('join_household', { p_code: code });
      if (error) throw error;
      onDone();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Shell title="Bem-vindo" subtitle="Crie as finanças da casa ou entre com o código de convite.">
      <Segmented
        value={mode}
        onChange={setMode}
        className="mb-5 flex w-full"
        options={[
          { value: 'create', label: 'Criar' },
          { value: 'join', label: 'Tenho um código' },
        ]}
      />
      <form className="space-y-4" onSubmit={submit}>
        {mode === 'create' ? (
          <Field label="Nome" hint="Ex.: Casa Silva. Depois você compartilha o código de convite em Configurações.">
            <input className={inputCls} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </Field>
        ) : (
          <Field label="Código de convite" hint="Peça o código para quem criou (Configurações › Compartilhar).">
            <input className={`${inputCls} uppercase tracking-widest`} value={code} maxLength={12} onChange={(e) => setCode(e.target.value)} />
          </Field>
        )}
        {error && <p className="text-sm text-over">{error}</p>}
        <Button type="submit" className="w-full" loading={loading}>
          Continuar
        </Button>
        <button type="button" onClick={() => supabase.auth.signOut()} className="w-full text-center text-xs text-ink-2 hover:text-ink">
          Sair
        </button>
      </form>
    </Shell>
  );
}
