# Regras financeiras

Fonte única no código: `src/domain/finance.ts` (cálculos), `src/domain/ledger.ts` (expansão de
recorrências, parcelas e faturas), `src/domain/cards.ts` (datas de fatura e parcelas) e
`src/domain/operations.ts` (o que cada ação grava). As telas só exibem o que essas funções retornam.
Todas as regras abaixo têm testes em `tests/finance.test.ts`.

## 1. Representação

- Dinheiro: **centavos inteiros** (R$ 12,34 = `1234`). Nenhuma soma usa ponto flutuante.
- Percentuais: calculados a partir de inteiros e arredondados para 1 casa decimal.
- Datas: texto local `AAAA-MM-DD`, meses `AAAA-MM`. "Hoje" é a data local do aparelho (fuso do celular).
- Dia inexistente no mês (ex.: dia 31 em fevereiro) vira o último dia do mês.

## 2. Tipos de registro

| Registro | Efeito no saldo disponível | Conta como receita/despesa do mês? |
|---|---|---|
| Receita recebida | + valor, na data | Sim (receita) |
| Receita a receber (pendente) | nenhum | Sim (receita prevista) |
| Despesa à vista paga | − valor, na data | Sim (despesa) |
| Despesa à vista pendente | nenhum | Sim (despesa prevista) |
| Compra no cartão | nenhum | Sim: cada **parcela** no mês da sua fatura |
| Pagamento de fatura | − valor pago, na data | **Não** (as parcelas já foram contadas) |
| Ajuste de saldo | ± diferença | Não |
| Saldo inicial | base do saldo | Não |
| Aporte (saindo do saldo) | − valor | Não (movimentação patrimonial) |
| Resgate (voltando ao saldo) | + valor | Não |
| Atualização do valor investido | nenhum | Não |

## 3. Saldo disponível

```
saldo disponível = saldo inicial
                 + receitas recebidas
                 − despesas à vista pagas
                 − pagamentos de faturas
                 − aportes que saíram do saldo
                 + resgates que voltaram ao saldo
                 ± ajustes de saldo
```

- Saldo atual: considera os itens confirmados com data até hoje. Um item marcado como pago ou
  recebido com data futura só entra no saldo nessa data; até lá, aparece na projeção do mês dele.
- Receita nova começa como **a receber** e só entra no saldo quando é marcada como recebida.
  Lançamento com data futura sempre fica previsto (pendente) até a confirmação.
- Saldo ao fim de um mês: considera os confirmados com data até o último dia do mês.
- Saldo inicial do mês = saldo ao fim do mês anterior. Não existe fechamento manual: o saldo é
  transportado automaticamente, e alterar um mês passado recalcula todos os seguintes.
- O saldo inicial representa o dinheiro disponível antes do primeiro lançamento registrado.

## 4. Resultado mensal (competência)

```
receitas do mês  = receitas (recebidas + a receber) com data no mês
despesas do mês  = despesas à vista (pagas + pendentes) com data no mês
                 + parcelas de cartão cujas faturas vencem no mês
resultado do mês = receitas do mês − despesas do mês
```

- A tela mostra separadamente o que já foi recebido/pago e o que está previsto.
- Resultado mensal ≠ saldo acumulado ≠ fluxo de caixa: o pagamento de fatura mexe no saldo, mas não no resultado.

## 5. Saldo previsto e projeção de 12 meses

Para o mês atual:
```
previsto no fechamento = saldo disponível atual
                       + receitas pendentes com data até o fim do mês (inclui atrasadas)
                       − despesas à vista pendentes com data até o fim do mês (inclui atrasadas)
                       − valor em aberto das faturas que vencem até o fim do mês
```
Para cada mês seguinte: `previsto do mês anterior + receitas pendentes do mês − despesas
pendentes do mês − faturas em aberto que vencem no mês`. Para meses passados, o "previsto" é o
saldo realizado no fim do mês.

- Ocorrências futuras de recorrências entram como pendentes.
- Itens já pagos/recebidos não entram de novo (já estão no saldo).
- Compras no cartão entram **somente** pela fatura em aberto (compra e fatura nunca são somadas).
- Valores futuros são estimativas e a tela informa isso.

## 6. Cartões de crédito

- **Fatura de uma compra** (identificada pelo mês de vencimento):
  compra feita **antes** do dia de fechamento → fatura que fecha naquele mês;
  compra **no dia do fechamento ou depois** → fatura seguinte.
  Se o dia de vencimento é maior que o de fechamento (ex.: fecha 3, vence 10), a fatura vence no
  mesmo mês do fechamento; senão (ex.: fecha 25, vence 5), vence no mês seguinte.
- **Parcelas**: `total ÷ n` em centavos; a sobra do arredondamento vai para a 1ª parcela
  (R$ 100,00 em 3x = 33,34 + 33,33 + 33,33). A soma é sempre igual ao total.
  A parcela i cai na fatura `primeira fatura + (i − 1) meses`.
- **Parcelas preexistentes**: "parcelas já pagas antes do app" excluem as primeiras k parcelas.
- **Encerrar parcelas a partir da i-ésima** (ex.: compra cancelada): só as parcelas anteriores valem.
- **Total da fatura** = soma das parcelas daquela fatura. **Em aberto** = total − pago (mínimo 0).
- **Situação**: aberta (antes do fechamento), fechada (entre fechamento e vencimento), atrasada
  (após o vencimento com valor em aberto), paga (pago ≥ total).
- **Limite comprometido** = soma do valor em aberto de todas as faturas (atuais e futuras), sem contar
  ocorrências futuras de recorrências no cartão (ex.: assinatura ainda não cobrada).
  **Limite disponível** = limite total − comprometido (pode ficar negativo).
- **Fatura atual** = a fatura em que cairia uma compra feita hoje. Faturas de meses seguintes são
  **previstas**: aparecem com os valores previstos, mas o botão de pagar só aparece quando viram a
  fatura atual (ou estão fechadas/atrasadas).
- **Pagamento**: cada pagamento é um registro próprio e sai do saldo na própria data (pagamento com
  data futura fica agendado), então um pagamento parcial feito em outro mês não altera o saldo
  histórico. Só soma num registro do mesmo dia se ele ainda não foi enviado ao servidor por este
  celular; pagamentos feitos nos dois celulares nunca se sobrepõem. Não é aceito valor acima do que
  falta pagar. "Desfazer" remove todos os pagamentos daquela fatura. Pagamentos continuam no
  histórico do saldo mesmo se o cartão for excluído.
- **Pago a mais** (ex.: os dois celulares pagaram a mesma fatura ao mesmo tempo): nada é apagado; o
  excedente vira crédito que abate as próximas faturas do mesmo cartão, e o app avisa.
- **Fatura paga fica congelada**: ao pagar, as compras dela ficam fixadas naquela fatura. Mudar o
  fechamento/vencimento do cartão só recalcula compras de faturas sem pagamento. Editar a data ou o
  cartão de uma compra volta a calcular a fatura pela nova data.
- **Parcelas restantes** incluem as de faturas vencidas ainda não quitadas.
  Pagamento parcial deixa o restante em aberto. Juros e rotativo não são calculados.
- **Simulação**: calcula parcelas, faturas afetadas e limite sem gravar nada.
- **Assinaturas** (recorrência no cartão): cada mês gera uma compra de 1 parcela no dia definido.

## 7. Recorrências

- Ocorrências são geradas automaticamente como **pendentes**, mês a mês, até 14 meses à frente.
- Cada ocorrência tem um id determinístico (recorrência + mês): confirmar, editar ou excluir a
  mesma ocorrência nos dois celulares resulta no **mesmo registro**, sem duplicar.
- Confirmar permite corrigir valor e data (valores variáveis são estimativas até a confirmação).
- Editar/excluir "somente esta" afeta só aquele mês. "Esta e as próximas" encerra a recorrência
  no mês anterior e cria outra a partir deste mês. Lançamentos já pagos/recebidos nunca são
  alterados silenciosamente. A nova série só vale enquanto a anterior termina no mês imediatamente
  antes dela: se os dois celulares dividirem a mesma série em meses diferentes, a série anterior
  fica em conflito e só a divisão escolhida gera lançamentos (nunca duas receitas no mesmo mês).

## 8. Orçamento

```
utilizado   = despesas do mês (mesma regra do item 4; inclui parcelas)
restante    = planejado − utilizado
% consumido = utilizado ÷ planejado × 100
```
- Limite geral e limites por categoria são **independentes** (o geral não é a soma das categorias).
- Estado: normal (< 80%), perto do limite (≥ 80%), ultrapassado (> 100%). Nunca bloqueia lançamentos.

## 9. Metas (informativas)

```
% concluído              = acumulado ÷ desejado × 100 (máximo 100; indisponível se desejado = 0)
restante                 = max(0, desejado − acumulado)
meses até o prazo        = diferença em meses entre o mês atual e o mês do prazo
contribuição necessária  = restante ÷ meses até o prazo (arredondado para cima)
```
Metas não reservam, não bloqueiam e não descontam nada do saldo.

## 10. Patrimônio

- **Investido** em uma data: entradas em ordem cronológica; "atualização" define o valor total
  naquele dia; aporte soma; resgate subtrai, sem deixar o investido negativo. O
  patrimônio atual considera as entradas com data até hoje.
- **Obrigações** = valor em aberto de todas as faturas (inclui parcelas futuras).
- **Patrimônio líquido** = saldo disponível + investido − obrigações − resgates maiores que o
  patrimônio registrado. O app não deixa lançar um resgate maior que o investido na data; se isso
  acontecer por dados antigos ou pelos dois celulares, o movimento é mantido, o excedente não vira
  patrimônio e o app avisa.
- Despesas à vista pendentes e recorrências futuras não são obrigações (são planejamento).

## 11. Indicadores percentuais

| Indicador | Fórmula | Sem dados |
|---|---|---|
| Taxa de economia | (receitas do mês − despesas do mês) ÷ receitas do mês × 100 | "Indisponível" se receitas = 0 |
| Renda comprometida | despesas do mês ÷ receitas do mês × 100 | "Indisponível" se receitas = 0 |
| Variação vs. mês anterior | (atual − anterior) ÷ anterior × 100 | "—" se anterior = 0 |
| Participação da categoria | categoria ÷ despesas do mês × 100 | "—" se despesas = 0 |
| Orçamento consumido | utilizado ÷ planejado × 100 | "—" se planejado = 0 |

Nunca são exibidos infinito, NaN ou percentuais enganosos. Aportes e resgates não entram em
receitas nem despesas, logo não distorcem esses indicadores.

## 12. Alertas internos

Contas à vista atrasadas ou que vencem em até 5 dias; faturas atrasadas ou que vencem em até
5 dias; receitas com data até hoje ainda não confirmadas; orçamento ≥ 80% ou ultrapassado no mês
atual; primeiro mês da projeção com saldo previsto negativo. A Home mostra os 3 mais importantes.
