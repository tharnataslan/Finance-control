# Aba Investimentos

Triagem automática para estudo, com ideias de *Investment Valuation*, de Aswath Damodaran.
Os destaques são a **opinião do app por regras fixas**, não consultoria. Notas e textos saem de contas
sobre dados públicos, sem IA.

## Como funciona

1. "Atualizar" chama `GET /api/investimentos` (função na Vercel, região de São Paulo).
2. `server/market.ts` busca as fontes, `src/domain/valuation/parse.ts` lê e `rules.ts` calcula.
3. `server/research.ts` pesquisa os finalistas e `highlights.ts` escolhe o destaque de cada tipo.
4. O app guarda o resultado no aparelho. Cada celular tem a própria cópia, que abre sem internet.

Se uma fonte falha, a lista dela mantém a última versão, com a data antiga, e aparece um aviso. Se a
tabela da fonte mudar de formato, a leitura falha em vez de usar a coluna errada. Sem a Selic, nada é
calculado. O servidor reaproveita um resultado completo por até 10 minutos.

## Fontes (gratuitas, sem chave)

| Dado | Fonte | Observação |
| --- | --- | --- |
| Ações e FIIs | Fundamentus | Site de terceiros, sem API oficial: pode mudar ou bloquear o acesso. Cotação com atraso. |
| Situação recente dos finalistas | Fundamentus (página de cada ativo) | Preço em 12 meses e, nos FIIs, resultado do trimestre |
| Balanços das empresas | CVM, dados abertos (ITR e DFP) | Oficial. Trimestre, ano e lucro normal de 5 anos |
| Carteira e vacância dos FIIs | CVM, informes mensal e trimestral | Oficial, mas preenchido pelo próprio fundo |
| Comunicados das empresas | CVM, dados abertos (FCA e IPE) | Oficial, atualizado semanalmente. Só ações |
| Notícias dos finalistas | RSS de busca do Bing Notícias | Liberado pela Microsoft só para leitor pessoal e não comercial |
| Selic e IPCA | Banco Central (SGS 432 e 13522) | Oficial. Reserva da Selic: histórico do Copom |
| Inflação esperada | Banco Central (Focus, 12 meses) | Oficial. Reserva: IPCA de 12 meses |
| Títulos públicos | Tesouro Transparente | Oficial, atualizado em dias úteis |

Não há fonte pública gratuita com taxas de CDB, LCI e LCA: a pessoa digita a oferta. Se o Fundamentus deixar de funcionar, a
alternativa é uma API paga, como a brapi.dev: em dez/2026 o plano gratuito dela não traz indicadores.

## Regras

As premissas ficam em `ASSUMPTIONS` (`rules.ts`). São escolhas deste app, não números do livro.

**Ações** (lucro positivo, patrimônio positivo, R$ 1 milhão ou mais negociados por dia; só o papel
mais negociado de cada empresa):

- *Valor estimado x preço, 35%.* Fluxo do acionista em dois estágios. Crescimento = ROE × lucro
  retido, até 15% ao ano por 5 anos e nunca acima do que a receita cresceu em 5 anos. Lucro = o de 12 meses
  ou o normal, o que for menor. Lucro normal = receita atual × margem média de 5 anos (4 anos fechados e os
  últimos 12 meses). Se um só trimestre trouxe mais de 40% do lucro do ano, valem os outros três. O detalhe mostra também o valor se o lucro cair 30%. Caixa distribuível = lucro × (1 − g/ROE). Depois, crescimento de
  inflação esperada + 1 ponto, até 5%, com retorno igual ao custo de capital. Desconto = juro longo
  do Tesouro + beta × 5 pontos. O beta parte de 0,8 e sobe com a dívida; bancos usam 1.
- *Preço relativo, 30%.* Posição em P/L, em EV/EBITDA e no P/VP descontado o efeito do ROE (regressão).
- *Qualidade, 25%.* ROE menos custo de capital, ROIC, dívida, margem EBIT, crescimento da receita.
- *Dividendos, 10%.* Contam até 8% ao ano.
- P/L abaixo de 3 ou margem líquida acima de 60% indicam lucro atípico e limitam a nota de preço.

**FIIs** (R$ 300 mil ou mais por dia):

- *Renda x juro longo, 40%.* Renda = o menor entre distribuído e gerado (FFO). Exigência: juro real
  longo + 2 pontos para imóveis; juro nominal longo + 1,5 ponto para papéis. Carteira mista usa a média
  ponderada. Cotas de outros FIIs contam como imóveis só se o segmento do fundo for de imóveis.
- *P/VP, 25%; carteira, 25%* (tamanho, vacância, nº de imóveis, FFO); *liquidez, 10%.*
- Rendimento acima de 18% ou P/VP abaixo de 0,5 limita a nota.

**Tesouro Direto:**

- *Retorno líquido x Selic, 45%; ganho real, 30%; estabilidade até o vencimento, 25%.*
- Desconta IR regressivo e custódia de 0,2% ao ano. Supõe Selic e inflação paradas no nível atual e
  trata os títulos com juros semestrais como se o imposto fosse cobrado só no fim.

## Destaques

A nota acima olha 12 meses. Antes de indicar o melhor, o servidor pesquisa as 10 ações e os 8 FIIs de
maior nota (`FINALISTS`) e corrige a nota:

- *Ações.* Lucro e receita do trimestre (CVM) contra o anterior e contra o mesmo trimestre do ano passado, que
  pesa mais por não sofrer com a época do ano. Sem o dado da CVM, usa o trimestre × 4 contra os 12 meses.
- *FIIs.* FFO e rendimento distribuído: trimestre × 4 contra os 12 meses. Alta
  de 40% ou mais não dá vantagem, porque pode ser ganho único. Vacância acima de 15% tira 4 pontos e mudança
  brusca tira 3.
- *Preço em 12 meses.* Queda de 15% tira 4 pontos, de 30% tira 10; alta de 10% soma 3.
- *Balanço com mais de 200 dias* tira 8.
- *Critérios cumpridos.* Cada tipo tem uma lista do que um bom ativo deve ter (`checks` em `rules.ts`).
  A proporção cumprida soma até 9 pontos ou tira até 21.

A situação é **Atenção** com prejuízo no trimestre, resultado 40% abaixo do ano passado ou do ritmo, queda de 45% no preço, balanço velho ou
correção de −10 ou pior; **Promissor** com +3 ou mais e sem queda de 10%
contra o trimestre anterior nem mudança brusca de vacância; **Estável** nos outros casos. Todo destaque mostra um ponto fraco. Ficam fora da disputa: ação sem histórico de balanços na CVM e
fundo sem carteira confirmada nela. Um ativo em Atenção
só vira destaque se todos os finalistas estiverem assim, e o texto avisa. Na renda fixa, o destaque é o
título de maior nota, com a melhor opção para os outros objetivos.

Os comunicados da CVM (90 dias) aparecem com data e link, mas não mudam a nota: o app não interpreta o texto.

### Passar com folga

Só é destaque quem cumpre todos os critérios marcados `core` em `rules.ts`, tem nota 65 ou mais e nenhum sinal
recente ruim. Nos dois tipos, precisa ser fácil de vender. Nas ações, o essencial é ROE acima do custo, preço abaixo do valor, dívida, lucro normal e valer a
pena com lucro 30% menor. Nos FIIs: renda, distribuição, P/VP, ocupação e valer a pena sem um imóvel médio (papéis:
10% menos renda). Se ninguém passa, a tela diz isso e mostra quem tem menos pendências. Até 4 ativos fora do
topo que cumprem o essencial também são pesquisados.

## Notícias

`GET /api/noticias` roda depois do ranking, para uma fonte lenta não derrubar a triagem. Busca o código
de cada finalista (30 dias), tira páginas de cotação e guarda por 1 hora no CDN. A notícia só é ligada ao ativo se o
título traz o código ou o nome. `news.ts` avisa quando o título cita um tema de risco (recuperação judicial, fraude,
calote, corte de dividendos e outros). É regra de palavras: pode errar, por isso não muda a nota nem o destaque.
Guardamos só título, site, data e link. Google Notícias proíbe robôs e os termos do Money Times e do Seu Dinheiro
proíbem reproduzir o conteúdo, por isso não são lidos direto. O GDELT é aberto, mas recusou as conexões nos testes de
dez/2026. Se o app deixar de ser pessoal, a fonte precisa mudar.

## Para o seu bolso

`personal.ts` só lê os lançamentos, no aparelho: média de sobra de até 3 meses fechados, menor saldo previsto
entre hoje e os dois próximos meses (livre para investir), total investido e reserva de 6 meses de despesas. Metas
com data recebem um título: até 2 anos, Selic; depois, o IPCA+ que vence antes da data. Nada é enviado ao servidor.

## Comparar CDB, LCI e LCA

`offer.ts` compara a taxa digitada com o Tesouro Selic e, em taxa fixa ou IPCA+, com o título do mesmo tipo que
vença a até 1 ano do prazo. CDI = Selic − 0,10. A oferta precisa render 0,5 ponto líquido a mais. CDB segue a tabela
regressiva. LCI e LCA pagas até 31/12/2026 são isentas; a partir de 01/01/2027 pagam 5% (Lei 15.588/2026). O app usa
a data de hoje como data da compra. O que é digitado não é guardado.

## Limites do modelo

A vacância é a que o fundo declara à CVM e pode divergir do relatório do gestor. Quando ela muda muito entre
trimestres, o app avisa. A carteira de cotas de outros FIIs não é aberta.

Usa o lucro de 12 meses e as mesmas premissas para todas as empresas. Não avalia
governança, contratos dos fundos nem ciclos de setor. Notas de tipos diferentes não são comparáveis. Comparar um
trimestre com a média do ano engana em setores sazonais, como varejo e agronegócio.
