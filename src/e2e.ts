/**
 * SOMENTE para testes automatizados de interface (`vite --mode e2e`). Não entra no build de produção:
 * aponta o app para um PostgREST local com um token de teste, sem o serviço de login do Supabase.
 */
import { createClient, type Session } from '@supabase/supabase-js';

export function e2eSetup() {
  const rest = import.meta.env.VITE_E2E_REST as string;
  const token = import.meta.env.VITE_E2E_TOKEN as string;
  const userId = import.meta.env.VITE_E2E_USER as string;
  const client = createClient('http://supabase.local', 'anon', {
    accessToken: async () => token,
    global: {
      fetch: (input, init) => {
        const url = String(input instanceof Request ? input.url : input).replace('http://supabase.local/rest/v1', rest);
        if ((window as unknown as { __offline?: boolean }).__offline) return Promise.reject(new TypeError('Failed to fetch'));
        return fetch(url, init);
      },
    },
    realtime: { params: {} },
  });
  const session = { user: { id: userId, email: 'casal@teste.local' }, access_token: token } as unknown as Session;
  return { client, session };
}
