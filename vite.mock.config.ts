// Configuração SOMENTE para testes de interface: troca o Supabase por um banco
// falso em memória (tests/mock). Uso: npx vite --config vite.mock.config.ts
import { defineConfig, mergeConfig } from 'vite';
import base from './vite.config';
import { fileURLToPath } from 'node:url';

export default mergeConfig(
  base,
  defineConfig({
    resolve: { alias: { '@supabase/supabase-js': fileURLToPath(new URL('./tests/mock/supabase-js.ts', import.meta.url)) } },
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('http://mock'),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('mock'),
    },
  }),
);
