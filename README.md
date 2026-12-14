# Finance Control

Controle financeiro pessoal e compartilhado (casal/família), instalável no iPhone como app (PWA).

- **Dashboard**: receitas, despesas, saldo e taxa de economia do mês; gráficos dos últimos 6 meses e por categoria; comparação com o mês anterior; pendentes e últimos lançamentos.
- **Lançamentos**: receita, despesa, estorno e transferência; busca, filtros (período, categoria, tipo, situação, forma de pagamento) e ordenação; aviso de duplicidade; desfazer exclusão.
- **Controle mensal**: orçamento total, limites por categoria, meta de economia e alertas configuráveis, independentes por mês.
- **Relatórios anuais**: totais, médias, melhor e pior mês, 4 gráficos e exportação em PDF, Excel e CSV.
- **Patrimônio**: contas, reserva, investimentos (aplicado x atual) e dívidas, com evolução do patrimônio líquido.
- **Configurações**: categorias (ícone e cor), recorrências, backup/restauração, compartilhamento por código de convite, tema claro/escuro.

## Regras de cálculo

Todos os números vêm de `src/finance/calc.ts` (funções puras, testadas em `calc.test.ts`).

| Conceito | Regra |
|---|---|
| Valores | Inteiros em centavos; nunca ponto flutuante |
| Receitas realizadas | Receitas com situação "Recebido" |
| Despesas realizadas | Despesas "Pagas" − estornos recebidos |
| Saldo do período | Receitas realizadas − despesas realizadas |
| Economia | Saldo, quando positivo |
| Taxa de economia | Economia ÷ receitas realizadas × 100 ("—" sem receitas) |
| Previsto | Realizado + pendentes (alternância "Realizado / Previsto") |
| Transferências | Nunca contam como receita ou despesa |
| Patrimônio líquido | Ativos − passivos |
| Médias mensais | Total ÷ meses com movimentação (informado na tela) |

## Colocar no ar (uma vez, ~15 minutos)

### 1. Banco de dados (Supabase, gratuito)

1. Crie uma conta em [supabase.com](https://supabase.com) e um projeto novo (região São Paulo). Guarde a senha do banco num lugar seguro; o app não precisa dela.
2. No projeto, abra **SQL Editor**, cole todo o conteúdo de [`supabase/schema.sql`](supabase/schema.sql) e clique em **Run**.
3. Em **Authentication › Sign In / Providers › Email**, deixe "Email" ativo. Se preferir não confirmar e-mail no cadastro, desative "Confirm email".
4. Em **Project Settings › API**, copie a **Project URL** e a chave **anon / publishable**. Essa chave é pública por natureza: a proteção dos dados vem das regras RLS do `schema.sql`, que só deixam cada usuário ver a própria casa.

> Plano gratuito: o projeto é pausado após cerca de 7 dias sem nenhum acesso (basta reativar no painel; os dados não se perdem) e não tem backup automático. Use o backup do app periodicamente. O plano Pro (US$ 25/mês) remove a pausa e inclui backups diários.

### 2. Hospedagem (Vercel ou Cloudflare Pages, gratuitos)

**Vercel**: [vercel.com/new](https://vercel.com/new) › importe este repositório › em *Environment Variables* adicione:

```
VITE_SUPABASE_URL=https://SEU-PROJETO.supabase.co
VITE_SUPABASE_ANON_KEY=sua-chave-anon
```

Framework: Vite. Build: `npm run build`. Saída: `dist`. O arquivo `vercel.json` já cuida das rotas.

**Cloudflare Pages**: mesmo processo; o arquivo `public/_redirects` cuida das rotas.

Depois, em **Supabase › Authentication › URL Configuration**, coloque o endereço do site em *Site URL* (para os links de confirmação e recuperação de senha).

### 3. Instalar no iPhone

Abra o endereço no **Safari** › botão Compartilhar › **Adicionar à Tela de Início**.

### 4. Compartilhar com outra pessoa

Quem criou a casa abre **Configurações › Geral** e envia o código de convite. A outra pessoa cria a própria conta, escolhe **Tenho um código** e digita o código. Os dois passam a ver e editar os mesmos dados, com atualização em tempo real.

## Desenvolvimento

```bash
npm install
cp .env.example .env.local   # preencha com os dados do Supabase
npm run dev                  # http://localhost:5173
npm run demo                 # app com banco falso local (sem Supabase), senha: senha123
npm test                     # testes dos cálculos
npm run build
```

Estrutura:

```
src/
  finance/   cálculos (calc.ts) e recorrências (recurrence.ts) + testes
  lib/       dinheiro em centavos e datas sem fuso
  data/      tipos, cliente Supabase, carregamento/tempo real (store.tsx), escritas (actions.ts)
  pages/     Dashboard, Lançamentos, Mensal, Anual, Patrimônio, Configurações
  components/ UI, gráficos, formulário de lançamento
  export/    PDF, Excel, CSV e backup JSON
supabase/schema.sql   tabelas, RLS, funções (criar/entrar na casa, restaurar backup)
```
