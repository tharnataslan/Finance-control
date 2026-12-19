import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) as string | undefined;

/** true quando as variáveis de ambiente do Supabase estão configuradas. */
export const isConfigured = Boolean(url && key && !url.includes('SEU-PROJETO'));

export const supabase: SupabaseClient | null = isConfigured
  ? createClient(url!, key!, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'fc-auth' },
    })
  : null;

export function friendlyAuthError(err: unknown): string {
  const msg = err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : String(err);
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(msg)) return 'Sem conexão com a internet. O primeiro acesso precisa de internet.';
  if (/Invalid login credentials/i.test(msg)) return 'E-mail ou senha incorretos.';
  if (/Email not confirmed/i.test(msg)) return 'Confirme o e-mail pelo link enviado (ou desative a confirmação no Supabase).';
  if (/already registered|already been registered/i.test(msg)) return 'Este e-mail já tem cadastro. Use "Entrar".';
  if (/Password should be|password.*characters/i.test(msg)) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (/rate limit/i.test(msg)) return 'Muitas tentativas. Aguarde alguns minutos.';
  if (/Signups not allowed/i.test(msg)) return 'Cadastro desativado neste projeto. Use "Entrar".';
  return msg || 'Ocorreu um erro inesperado.';
}
