# Instalação passo a passo (para iniciantes)

Siga na ordem. Tempo estimado: 30 a 45 minutos. Tudo é gratuito (planos grátis do Supabase,
GitHub e Vercel). Você vai usar um computador com **Windows** e depois os dois celulares.

> Caminho mais rápido: **Etapas 1 → 2 → 3 → 6 → 7 → 8**. As etapas 4 e 5 (rodar no computador)
> são opcionais, servem só para testar antes de publicar.

---

## Etapa 1 — Criar o banco de dados no Supabase

1. Abra o navegador e acesse **https://supabase.com** → clique em **Start your project** e entre com sua conta do GitHub (ou e-mail).
2. Clique em **New project**.
   - **Name**: `finance-control`
   - **Database Password**: clique em **Generate a password** e guarde a senha num lugar seguro (não será usada no app).
   - **Region**: escolha **South America (São Paulo)**.
   - Clique em **Create new project** e aguarde 1–2 minutos até o painel abrir.
3. No menu da esquerda, clique em **SQL Editor** → **New query**.
4. No computador, abra o arquivo **`supabase/schema.sql`** desta pasta (no VS Code ou no Bloco de Notas), selecione tudo (**Ctrl+A**), copie (**Ctrl+C**).
5. Volte ao Supabase, cole no editor (**Ctrl+V**) e clique em **Run** (ou **Ctrl+Enter**).
6. **Como verificar**: no rodapé aparece uma tabela com 8 linhas (`cards`, `categories`, `goals`, `investments`, `invoice_payments`, `recurrences`, `settings`, `transactions`), todas com `rls = true`. Se aparecer erro dizendo "esquema antigo (v1)", crie um projeto novo no Supabase e repita.

## Etapa 2 — Ajustar o login

1. No menu da esquerda: **Authentication** → **Sign In / Providers** (em algumas versões: **Providers**) → **Email**.
2. Deixe **Enable Email provider** ligado.
3. **Desligue "Confirm email"** e clique em **Save**. (Assim a conta do casal funciona na hora, sem precisar clicar em link de e-mail. Se preferir manter ligado, confirme o e-mail recebido antes do primeiro login.)

## Etapa 3 — Copiar a URL e a chave pública

1. Clique em **Project Settings** (ícone de engrenagem) → **API Keys**.
2. Copie a **Publishable key** (começa com `sb_publishable_...`). Se o seu painel mostrar só a aba **Legacy API keys**, copie a chave **anon / public**.
   **Nunca** use a chave **secret** ou **service_role**.
3. Ainda em **Project Settings**, abra **Data API** (ou clique no botão **Connect** no topo do painel) e copie a **Project URL** (algo como `https://abcdefghijk.supabase.co`).
4. Guarde as duas informações num bloco de notas: você vai colá-las na Etapa 5 ou 7.

## Etapa 4 — Preparar o computador (opcional, para testar localmente)

1. Instale o **Node.js LTS**: https://nodejs.org → botão **LTS** → instale com as opções padrão.
2. Instale o **VS Code**: https://code.visualstudio.com.
3. Instale o **Git**: https://git-scm.com/download/win (opções padrão).
4. Baixe o projeto: no GitHub, abra o repositório `finance-control` → botão verde **Code** → **Download ZIP** → extraia, por exemplo, em `C:\finance-control`.
   (Ou, se já usa Git: `git clone https://github.com/tharnataslan/finance-control.git`.)
5. Abra o VS Code → **File → Open Folder…** → escolha a pasta do projeto.
6. Abra o terminal do VS Code: menu **Terminal → New Terminal**.
7. Digite e pressione Enter:
   ```
   npm install
   ```
   **Como verificar**: termina sem a palavra `ERR!` e aparece a pasta `node_modules`.

## Etapa 5 — Rodar no computador (opcional)

1. No VS Code, na lista de arquivos, clique com o botão direito em **`.env.example`** → **Copy**, depois **Paste** e renomeie a cópia para **`.env.local`**.
2. Abra `.env.local` e substitua:
   ```
   VITE_SUPABASE_URL=https://SEU-PROJETO.supabase.co      ← cole a Project URL
   VITE_SUPABASE_ANON_KEY=sua-chave-anon-ou-publishable  ← cole a Publishable key
   ```
   Salve (**Ctrl+S**). Esse arquivo nunca é enviado ao GitHub.
3. No terminal:
   ```
   npm run dev
   ```
4. Abra no navegador o endereço exibido (normalmente **http://localhost:5173**).
5. **Como verificar**: aparece a tela "Finance Control" com e-mail e senha. Clique em **Primeiro acesso? Criar a conta do casal**, crie a conta e veja a tela Início com tudo zerado.
6. Para parar: no terminal, **Ctrl+C**.

## Etapa 6 — Colocar o código no GitHub

O código já está no repositório **tharnataslan/finance-control**. Basta aprovar e mesclar o
Pull Request desta versão:
1. Abra https://github.com/tharnataslan/finance-control/pulls → abra o PR da versão 2 → **Merge pull request** → **Confirm merge**.
2. Recomendado: **Settings → General → Danger Zone → Change repository visibility → Make private** (o código não tem senhas, mas é um app pessoal).

## Etapa 7 — Publicar na Vercel

1. Acesse **https://vercel.com** → **Sign Up** → **Continue with GitHub**.
2. Clique em **Add New… → Project**. Na lista, encontre **finance-control** e clique em **Import**.
   (Se não aparecer, clique em **Adjust GitHub App Permissions** e libere o repositório.)
3. A Vercel detecta **Vite** sozinha. Não mude Build Command nem Output Directory.
4. Abra **Environment Variables** e adicione as duas:
   - Name `VITE_SUPABASE_URL` → Value: a Project URL
   - Name `VITE_SUPABASE_ANON_KEY` → Value: a Publishable key
5. Clique em **Deploy** e aguarde ~1 minuto.
6. Clique em **Continue to Dashboard** → copie o endereço em **Domains** (ex.: `finance-control-xyz.vercel.app`).
7. **Como verificar**: abra o endereço no computador; a tela de login aparece (se aparecer "Configuração pendente", as variáveis não foram salvas: vá em **Settings → Environment Variables**, corrija e clique em **Deployments → … → Redeploy**).
8. No Supabase: **Authentication → URL Configuration** → em **Site URL** cole o endereço da Vercel (com `https://`) → **Save**.

## Etapa 8 — Criar a conta do casal e instalar nos dois celulares

**Criar a conta (uma vez só):** no primeiro celular, abra o endereço da Vercel, toque em
**Primeiro acesso? Criar a conta do casal**, informe um e-mail e uma senha (mínimo 8 caracteres)
e toque em **Criar conta**. O app abre direto na tela Início.

**iPhone (Safari)**
1. Abra o endereço da Vercel no **Safari** (precisa ser o Safari).
2. Toque no botão **Compartilhar** (quadrado com seta para cima) → **Adicionar à Tela de Início** → **Adicionar**.
3. Abra o app pelo ícone **Finanças** na tela inicial e entre com o e-mail e a senha da conta do casal.

**Android (Chrome)**
1. Abra o endereço no **Chrome**.
2. Toque nos **três pontinhos** → **Instalar app** (ou **Adicionar à tela inicial**) → **Instalar**.
3. Abra pelo ícone **Finanças** e entre com o mesmo e-mail e senha.

**Como verificar a sincronização:** registre uma despesa num celular (botão **+**). Em poucos
segundos ela aparece no outro (ou ao abrir o app). No topo da tela aparece **● Sincronizado**.

**Depois (opcional, mais segurança):** com os dois celulares já conectados, no Supabase vá em
**Authentication → Sign In / Providers** e desligue **Allow new users to sign up**. Assim ninguém
mais consegue criar contas no seu projeto (mesmo que criasse, não veria seus dados).

## Atualizar o banco depois de uma nova versão

Quando uma versão nova pedir atualização do banco, faça de novo a Etapa 1, itens 3 a 6: abra o
SQL Editor, cole **todo** o `supabase/schema.sql` e clique em **Run**. O script pode ser executado
mais de uma vez: ele só acrescenta o que falta e **não apaga nem altera** os dados de vocês.
Faça isso **antes** de abrir a versão nova nos celulares.

## Primeiros cadastros sugeridos (tudo opcional)

1. **Mais → Saldo inicial e ajustes**: quanto vocês têm hoje somando as contas.
2. **Movimentações → Cartões → Adicionar cartão**: nome, limite, dia de fechamento e vencimento.
3. Compras parceladas antigas: **+ → Cartão → parcelas → Mais opções → Parcelas já pagas**.
4. Salário e contas fixas: **+ → Mais opções → Repetir todo mês**.
5. **Planejamento → Orçamento**, **Metas**; **Mais → Patrimônio → Atualizar valor**.

## Problemas comuns

| Sintoma | Solução |
|---|---|
| "Configuração pendente" | Variáveis de ambiente ausentes ou erradas na Vercel/`.env.local`. Corrija e publique de novo. |
| "E-mail ou senha incorretos" | Confira a senha; os dois celulares usam a mesma conta. |
| "Confirme o e-mail" | Desligue "Confirm email" (Etapa 2) ou clique no link recebido. |
| Indicador "Offline · N a enviar" | Sem internet. Os lançamentos ficam salvos e são enviados sozinhos quando a conexão voltar. |
| "1 conflito" | Os dois alteraram o mesmo dado ao mesmo tempo. Toque no aviso e escolha qual versão manter. |
| "Entre novamente" | A sessão expirou. Entre de novo; nada do que estava pendente se perde. |
| App não atualiza após nova versão | Feche o app totalmente e abra de novo (duas vezes, se necessário). |
