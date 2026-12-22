# Decisões técnicas

Decisões não especificadas no documento do projeto, escolhidas pela opção mais simples, segura
e sustentável.

1. **Reescrita da v1.** A versão anterior seguia outro plano (convite por "casa", exportação PDF/CSV,
   sem modo offline). Foram mantidos utilitários de dinheiro/datas, ícones e ícones do PWA; o resto
   foi refeito para o novo documento.
2. **Uma linha por dono (`user_id`) em todas as tabelas**, com chave primária `(user_id, id)`.
   Como o casal usa uma conta só, isso dá isolamento simples via RLS e permite ids
   determinísticos sem colisão entre contas.
3. **Exclusão lógica** (`deleted`) em vez de DELETE, para que exclusões sincronizem e não
   reapareçam. DELETE é bloqueado no banco.
4. **Concorrência otimista por versão + `last_op_id`** em vez de "última gravação vence": evita
   perda silenciosa de dados financeiros e torna reenvios idempotentes.
5. **Mesclagem automática de campos diferentes**; conflito apenas quando o mesmo campo muda nos dois.
6. **Fila com uma pendência por registro** (estado mais recente) e ids de operação acumulados, para
   reconhecer envios anteriores cuja resposta se perdeu.
7. **Busca incremental por `updated_at` do servidor** com sobreposição de 5 minutos (tolerância a
   transações concorrentes); aplicar a mesma linha duas vezes é inofensivo (versão).
8. **Realtime apenas como gatilho** de sincronização (o conteúdo vem sempre da busca validada).
9. **Recorrências geradas sob demanda com ids determinísticos** (recorrência + mês), em vez de
   gravar centenas de lançamentos futuros: zero duplicidade entre os dois celulares e edição simples.
   Ao confirmar/editar/excluir uma ocorrência, ela é gravada com esse id.
10. **Compras parceladas guardadas como uma compra** (valor total + nº de parcelas); as parcelas são
    calculadas. O total fica disponível nos detalhes e nunca é somado junto com as parcelas.
11. **Fatura identificada pelo mês de vencimento**; parcelas contam no mês em que a fatura vence.
12. **Pagamento de fatura com id determinístico (cartão + mês da fatura + data)**: pagamentos parciais
    em datas diferentes ficam separados e preservam o saldo histórico; no mesmo dia, somam.
13. **Saldo inicial nas configurações** (não é lançamento), ajustes de saldo como lançamentos do tipo
    "ajuste" (não entram em receitas/despesas).
14. **Orçamento com limites fixos mensais** (valem para todos os meses até serem alterados).
15. **Patrimônio**: "atualização" registra o valor total investido naquela data; aporte/resgate
    podem ou não passar pelo saldo disponível (padrão: sim).
16. **Banco local separado por conta** e apagado ao sair, para não expor dados a outra conta no aparelho.
17. **Service worker próprio** (sem vite-plugin-pwa, que tinha conflito de dependências): o build
    gera a lista de arquivos para funcionar offline já após o primeiro acesso.
18. **Gráficos em SVG próprio** (sem biblioteca), menor e mais rápido.
19. **Campo de valor estilo app de banco** (dígitos preenchem da direita), teclado numérico no celular.
20. **Navegação por hash** (`#/movimentacoes/cartoes`) sem biblioteca de rotas; funciona offline e com o botão voltar.
21. **Modo `e2e` só para testes** (`vite --mode e2e`): aponta para um PostgREST local; é removido do
    build de produção (verificado: o código não aparece no `dist`).
22. **Validação dupla**: o app valida cada registro antes de gravar (e na restauração), e o banco
    tem restrições `check` próprias; um registro recusado pelo servidor bloqueia só a própria pendência.
23. **Sem ESLint**: o TypeScript estrito (`noUnused*`, `strict`) cobre os erros relevantes sem
    dependências extras.
24. **Correções da auditoria (dez/2026)**: no envio da sincronização, cada leitura+gravação local é
    atômica e só altera os campos do servidor, então uma edição feita durante o envio nunca é
    sobrescrita; o backup inclui a seção `deleted` (lápides), para que ocorrências recorrentes
    excluídas não reapareçam ao restaurar; arquivos sem alguma seção obrigatória ou sem data de
    exportação são recusados.
25. **Segunda auditoria (dez/2026)**: saldo atual só com movimentos até hoje (os de data futura vão
    para a projeção); pagamentos de fatura com id aleatório e soma das diferenças quando os dois
    celulares somam no mesmo registro; nova série de recorrência com id determinístico; conflito
    mostra a última edição local; paginação do servidor recomeça pelo `updated_at` da última linha;
    backup recusa versão inválida, registro ativo e excluído ao mesmo tempo, compra sem cartão e
    configuração duplicada; restaurar um backup recria ocorrência excluída depois dele.
    Mantido de propósito: mudar o fechamento/vencimento de um cartão recalcula em qual fatura cada
    compra cai (o formulário avisa). Congelar faturas pagas exigiria guardar a fatura em cada compra
    (nova coluna no banco).
26. **Terceira rodada (dez/2026)** — substitui a ressalva acima:
    - compras ganham `firstInvoiceMonth` (coluna `first_invoice_month`), fixada ao pagar a fatura:
      faturas pagas não mudam quando o ciclo do cartão muda;
    - recorrências ganham `splitFrom` (coluna `split_from`): a série criada por "este e os
      próximos" só vale se a anterior terminar no mês anterior a ela;
    - as duas colunas são opcionais (registros antigos continuam válidos) e o app só as envia quando
      têm valor; o `schema.sql` as acrescenta com `add column if not exists`;
    - pagamentos de fatura voltaram a ser registros independentes (sem soma de diferenças na
      sincronização, que contava duas vezes após uma resposta perdida); excedente vira crédito;
    - paginação do servidor relê o grupo de mesmo `updated_at` se detectar deslocamento;
    - receita nova começa "a receber"; data futura nunca nasce paga/recebida;
    - resgate acima do investido é bloqueado no formulário e, se existir, descontado do patrimônio
      líquido com aviso (não é apagado nem recusado na restauração, para não perder dados antigos).
27. **Aba Investimentos (dez/2026)**: triagem de ações, FIIs e Tesouro Direto com regras fixas
    (docs/INVESTIMENTOS.md). A busca roda na função `api/investimentos.ts` da Vercel, só quando a
    pessoa toca em "Atualizar". O último resultado fica no IndexedDB do aparelho (tabela `meta`):
    não há mudança no Supabase, nem nos lançamentos, no patrimônio ou no backup.
28. **Destaques de investimento (dez/2026)**: o topo da aba indica uma ação, um FII e um título. O
    primeiro do ranking só é indicado se a situação recente confirmar (último trimestre, preço em 12
    meses). Tudo por regra e com fonte; resumo por IA fica de fora até haver aprovação do custo.
29. **Passar com folga (dez/2026)**: se nenhuma ação ou fundo cumpre todo o essencial, o app diz isso em vez
    de eleger um. A aba lê os lançamentos no aparelho para dizer quanto dá para investir, sem gravar nada, e
    compara CDB, LCI e LCA pela taxa digitada, porque não há fonte gratuita dessas taxas.
