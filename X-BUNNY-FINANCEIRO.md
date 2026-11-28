# Financeiro do X-Bunny Partners

O Admin Supremo configura percentuais e valores fixos por parceiro e campanha. Todos os valores monetários novos são inteiros em **centavos BRL**; percentuais têm até duas casas. A comissão de compra é `arredondar(valor final confirmado × percentual / 100) + fixo por compra`. O bônus percentual do parceiro soma ao percentual da campanha até o teto de 100%; os fixos do parceiro e da campanha se somam. `fixedSignup` permanece como campo legado e **não** gera comissão por clique ou cadastro neste fluxo.

## Origem verificada e orçamento

O checkout com cupom salva uma cópia das regras no pedido Pix. A comissão só nasce **pendente** depois que a Orders API do Mercado Pago confirma integralmente o pagamento. Pagamentos recusados, cancelados ou expirados não geram comissão. Reembolso reverte a comissão e libera sua reserva de orçamento. O valor fixo não altera o preço do plano; a base percentual é o valor efetivamente pago após desconto.

O orçamento `budgetCents` da campanha é opcional (`0` = sem limite). Cada comissão usa uma reserva condicional por ID no registro da campanha. Se faltar orçamento, a compra ou o resgate VIP seguem normalmente, porém **não geram remuneração**; o limite financeiro jamais reduz o benefício do comprador. A recompensa por código grátis (`freeDaysRewardCents`) é opcional e começa em `0`. Só é criada após a concessão VIP confirmada na conta principal, com um resgate idempotente por conta/campanha. O Admin Supremo deve configurar o limite e revisar campanhas com orçamento antes de ativá-las.

As compras atribuídas por cupom e os resgates de dias grátis são as origens verificadas conectadas ao financeiro desta etapa. Links, cliques e o simulador legado não geram lançamentos reais. Não houve migração automática de saldos ou comissões antigas.

## Saldo e histórico

`financeState/{uid}` guarda `pendingCents`, `approvedCents`, `reservedCents`, `paidCents`, `recoveryCents` e `ledgerEntries/{entryId}`. Cada mudança de saldo usa ETag e um ID estável, gravando o movimento no mesmo CAS do saldo. O índice `byPartner/financeLedger/{uid}` permite histórico paginado ao próprio parceiro. Se a escrita desse índice falhar, repetir a operação repara o espelho sem reaplicar o valor.

O Admin Supremo pode aprovar ou rejeitar comissão verificada; uma aprovação move o valor de pendente para aprovado. O parceiro pode solicitar saque somente com saldo aprovado e verificado, quando a opção administrativa estiver habilitada. A solicitação reserva saldo, não transfere dinheiro. Rejeição libera a reserva; falhas de conciliação permanecem identificadas para nova tentativa. Reembolsos de comissões já cobertas por um saque entram em `recoveryCents` e reduzem o saldo disponível futuro.

## Estado Pago

O painel **não executa saques**. Para confirmar um saque externo, configure apenas no servidor `PARTNERS_PAYOUT_VERIFY_URL` (endpoint HTTPS de uma integração financeira validada) e `PARTNERS_PAYOUT_VERIFY_TOKEN`. Sem ambos, `confirmPayout` retorna indisponível. O verificador precisa devolver `status: "confirmed"`, `paymentId`, `payoutId`, `partnerUid`, `amountCents`, `currency: "BRL"`, `confirmedAt` (milissegundos) e `provider`. O backend compara esses campos com o saque e reserva `externalPayments/{paymentId}` para impedir reutilização do mesmo pagamento.

Após a confirmação externa, o saldo reservado passa para pago e os totais são reconciliados. Uma comissão aprovada só recebe status **Paga** quando o Admin Supremo a vincula a um saque pago, sem ultrapassar o valor confirmado desse saque. As duas ações registram o autor no histórico administrativo. Uma comissão pode continuar aprovada enquanto a equipe concilia quais comissões o saque cobriu. Nenhuma referência digitada no navegador é aceita como prova por si só.

## Benefício VIP do parceiro

O Admin Supremo pode conceder de 1 a 365 dias VIP a um divulgador aprovado. O servidor aplica os dias à conta do Firebase principal e registra `partnerVipGrants/{id}` e `byPartner/vipBenefits/{uid}/{id}` no Partners. O ID estável da solicitação e `appliedPaymentOrders/{id}` evitam dias duplicados após falha entre os bancos. VIP com prazo é estendido a partir do vencimento; Plus ativo e VIP permanente são inelegíveis. A concessão não altera os preços nem os planos do catálogo.

As regras do Realtime Database Partners mantêm leitura e escrita direta do navegador fechadas. Somente APIs com token Firebase principal validado acessam os dados do parceiro; operações administrativas exigem autorização em `admins` e `controlAdmins`. A integração financeira externa e o novo Firebase precisam ser configurados pelo proprietário. Nenhuma transferência, alteração de credencial ou deploy foi feita nesta etapa.
