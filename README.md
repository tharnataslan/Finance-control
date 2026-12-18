# Finance Control — controle financeiro do casal

Aplicativo web progressivo (PWA), instalável no iPhone e no Android, para um casal controlar as
finanças compartilhadas com **uma única conta** usada nos dois celulares. Funciona offline e
sincroniza automaticamente pelo Supabase.

- **Passo a passo de instalação para iniciantes:** [INSTALACAO.md](INSTALACAO.md)
- **Fórmulas e critérios de contabilização:** [docs/REGRAS_FINANCEIRAS.md](docs/REGRAS_FINANCEIRAS.md)
- **Decisões técnicas:** [docs/DECISOES.md](docs/DECISOES.md)

## Funcionalidades

- **Início**: seletor de mês, saldo atual, previsto no fechamento, receitas, despesas e resultado do mês, orçamento, despesas por categoria, próximas contas, últimas movimentações e alertas prioritários.
- **Lançamento rápido (+)**: valor → descrição → categoria → salvar. Data de hoje e "pago" por padrão; cartão e parcelas só quando escolhido "Cartão"; recorrência, data, situação, parcelas já pagas e observações em "Mais opções".
- **Movimentações**: histórico por mês (todas/receitas/despesas), detalhes, edição, exclusão, confirmação de pagamento/recebimento com correção do valor; **cartões** (fatura atual e futuras, limite comprometido/disponível, próximo vencimento, parcelamentos e previsão de término, pagamento de fatura, simulação de compra); **recorrentes** (fixas ou variáveis, receitas e despesas).
- **Planejamento**: orçamento geral e por categoria (planejado, utilizado, restante, %), projeção de 12 meses, metas.
- **Mais**: patrimônio (aportes, resgates, atualizações, patrimônio líquido, evolução), relatórios, central de pendências, categorias (criar, editar, arquivar, cor e ícone), saldo inicial e ajustes, backup/restauração em JSON, conflitos de sincronização, conta.

## Tecnologias

React 19 + TypeScript + Vite · Tailwind CSS 4 · Supabase (PostgreSQL, Auth, Realtime, RLS) ·
IndexedDB (`idb`) · Service Worker próprio · Web App Manifest · Vitest + fake-indexeddb ·
Playwright (testes de interface) · Vercel.

## Estrutura

```
src/
  domain/      Regras financeiras (fonte única): tipos, cartões, livro-razão, cálculos, operações, validação
  sync/        Persistência local (IndexedDB), motor de sincronização, cliente Supabase
  app/         Autenticação, camada de dados (store), navegação, backup
  ui/          Componentes visuais, formatação, gráficos SVG
  components/  Formulário de lançamento, detalhes, itens de lista, ícones
  screens/     Início, Movimentações, Cartão, Planejamento, Mais, Login
  sw-template.js  Service worker (o build gera dist/sw.js com a lista de arquivos)
supabase/schema.sql   Script único do banco (tabelas, gatilhos, RLS, tempo real)
tests/                Testes de regras, sincronização, backup e integração com banco real
scripts/              Testes de banco/interface e verificação de credenciais
docs/                 Regras financeiras e decisões técnicas
```

## Executar localmente

```bash
npm install
cp .env.example .env.local   # preencha VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY
npm run dev                  # http://localhost:5173
```

Variáveis de ambiente (as mesmas na Vercel):

| Variável | Onde encontrar |
|---|---|
| `VITE_SUPABASE_URL` | Supabase → Project Settings → Data API (ou botão Connect) |
| `VITE_SUPABASE_ANON_KEY` | Supabase → Project Settings → API Keys → Publishable key (ou a legada *anon*) |

A chave pública fica visível no navegador por natureza; a proteção vem do login e do RLS.
**Nunca** use a chave secret/service_role no app.

## Banco de dados (Supabase)

1. Crie um projeto no Supabase.
2. SQL Editor → cole **todo** o `supabase/schema.sql` → Run. O script cria as 8 tabelas, os
   gatilhos de versão, as políticas RLS e adiciona as tabelas ao Realtime. Pode ser executado de
   novo sem perder dados (equivale a aplicar a migration). Não há outras migrations.
3. Authentication → Email: recomendável desligar "Confirm email".

**RLS**: todas as tabelas têm RLS ativado e forçado. Políticas `select/insert/update` apenas
para `authenticated` com `user_id = auth.uid()`; o `user_id` é definido pelo gatilho a partir do
token (o app não consegue gravar em nome de outra conta). Não há política de DELETE e o privilégio
foi revogado: exclusões são lógicas (`deleted = true`) para sincronizar corretamente. O papel
`anon` não tem acesso.

## Testes

| Comando | O que faz |
|---|---|
| `npm run typecheck` | TypeScript estrito |
| `npm test` | 70 testes (62 originais + 4 do arquivo da auditoria + 4 reproduções próprias): regras financeiras, sincronização (fila, idempotência, conflitos, offline, exclusões, sessão expirada, isolamento), backup |
| `npm run test:db` | Sobe Postgres 16 + PostgREST locais, aplica o `schema.sql` duas vezes e testa RLS, versões, idempotência e a sincronização real do app (requer Postgres instalado; Linux/macOS) |
| `npm run test:ui` | Build de produção + dois celulares emulados (iPhone e Android) na mesma conta contra o banco real: lançamento rápido, sincronização, offline com app reaberto, cartão parcelado, conflito, 11 telas sem rolagem horizontal, desktop, manifesto e service worker. Capturas em `ui-shots/` |
| `npm run build` | Build de produção (`dist/`) |
| `npm run check:secrets` | Procura credenciais no repositório e no build |
| `npm run check` | typecheck + testes + build + credenciais |

## Publicação na Vercel

Importe o repositório na Vercel (detecta Vite), cadastre as duas variáveis de ambiente e faça o
deploy. O `vercel.json` já configura o roteamento do app, cache dos arquivos, cabeçalhos de
segurança e o service worker. HTTPS é automático. Detalhes em [INSTALACAO.md](INSTALACAO.md).

## Instalação nos celulares

- **iPhone**: Safari → Compartilhar → Adicionar à Tela de Início.
- **Android**: Chrome → ⋮ → Instalar app.
Entre com a mesma conta nos dois.

## Funcionamento offline

- O service worker guarda o app; os dados ficam no IndexedDB do aparelho (persistem ao fechar o
  app e ao reiniciar o celular). O app pede ao navegador armazenamento persistente.
- Lançamentos offline entram numa fila persistente e são enviados quando a internet volta
  (evento "online", ao voltar para o app, a cada 30 s e por tempo real).
- O primeiro login e a sincronização exigem internet. Dois celulares offline não sincronizam
  entre si; sincronizam quando cada um voltar a ficar online.

## Sincronização entre os dois celulares

- Supabase é a fonte central; IndexedDB é a cópia local. Todos os registros têm UUID.
- Cada alteração vira uma pendência na fila (uma por registro, sempre com o estado mais recente),
  enviada com um id de operação. O servidor guarda o último id aplicado (`last_op_id`): reenviar
  após uma resposta perdida não duplica nada. A pendência só sai da fila após confirmação do servidor.
- Controle de versão otimista (`version`, +1 a cada alteração, conferido pelo gatilho). Se o outro
  celular alterou antes, o app faz mesclagem de 3 vias por campo: campos diferentes são combinados
  automaticamente; o mesmo campo com valores diferentes vira um **conflito** para vocês escolherem
  (indicador no topo e em Mais → Conflitos). Nada é sobrescrito em silêncio.
- Exclusões são lápides sincronizadas: um registro excluído não reaparece quando o outro celular
  volta a ficar online. Excluir num celular e editar no outro gera conflito explícito.
- Registros que os dois podem criar ao mesmo tempo (ocorrências de recorrência, pagamento de uma
  fatura, categorias padrão, configurações) usam ids determinísticos: o resultado é um único registro.
- Só registros alterados são enviados; a base remota nunca é substituída pela local.
- Sessão expirada: as pendências continuam guardadas e são enviadas após entrar de novo.
- Sair da conta: o app tenta sincronizar, avisa se algo não foi enviado e apaga os dados locais.
  Cada conta tem um banco local separado no aparelho.

## Backup e restauração

Mais → Backup → **Gerar arquivo de backup** (JSON versionado com todos os registros, inclusive a lista de excluídos; no celular
abre a opção de salvar/compartilhar). **Restaurar** valida o arquivo inteiro (formato, versão,
data de exportação, presença de todas as seções, cada campo; arquivo incompleto é recusado), mostra o resumo e pede confirmação; então substitui os dados (os registros que não
estão no backup são excluídos) e sincroniza com o outro celular. Backup não é relatório.

## Limitações conhecidas

- Sem juros/rotativo/pagamento mínimo de cartão; pagamento parcial apenas deixa saldo em aberto.
- Editar uma compra parcelada altera todas as parcelas (com aviso se houver fatura paga);
  "excluir a partir desta parcela" encerra as seguintes.
- Recorrências são mensais (sem semanal/anual) e expandidas até 14 meses à frente.
- Relatórios e projeção usam o fuso/horário do aparelho.
- Conflitos são resolvidos por registro inteiro (manter esta versão ou a outra).
- Notificações push, Open Finance, importação de extratos e exportação de relatórios não fazem
  parte do escopo (por decisão).
- No iPhone, o iOS pode apagar dados de sites não instalados após longo período sem uso; instale
  na Tela de Início (os dados também ficam na nuvem).
