import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** true quando as variáveis de ambiente do Supabase foram configuradas. */
export const isConfigured = Boolean(url && key);

export const supabase: SupabaseClient = isConfigured
  ? createClient(url!, key!, { auth: { persistSession: true, autoRefreshToken: true } })
  : (null as unknown as SupabaseClient);

/** Traduz erros técnicos em mensagens compreensíveis. */
export function friendlyError(err: unknown): string {
  const msg = err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : String(err);
  if (/Failed to fetch|NetworkError|network/i.test(msg)) return 'Sem conexão. Verifique a internet e tente novamente.';
  if (/Invalid login credentials/i.test(msg)) return 'E-mail ou senha incorretos.';
  if (/Email not confirmed/i.test(msg)) return 'Confirme seu e-mail pelo link enviado antes de entrar.';
  if (/User already registered/i.test(msg)) return 'Este e-mail já tem cadastro. Use "Entrar".';
  if (/Password should be/i.test(msg)) return 'A senha precisa ter pelo menos 6 caracteres.';
  if (/invalid invite code/i.test(msg)) return 'Código de convite inválido.';
  if (/categories_unique_name|duplicate key.*categor/i.test(msg)) return 'Já existe uma categoria com esse nome.';
  if (/violates foreign key constraint.*categor|update or delete on table "categories"/i.test(msg))
    return 'Esta categoria tem lançamentos ou recorrências e não pode ser excluída. Arquive-a.';
  if (/JWT|session/i.test(msg)) return 'Sua sessão expirou. Entre novamente.';
  return msg || 'Ocorreu um erro inesperado.';
}
