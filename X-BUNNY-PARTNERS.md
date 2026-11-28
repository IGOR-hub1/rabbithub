# X-Bunny Partners — painel independente

`x-bunny-partners/` é o domínio dos divulgadores. O site X-Bunny Animes e o painel Admin Supremo continuam separados. Esta etapa não publica nada, não migra valores financeiros e não inclui catálogo, scraper ou reprodução de animes.

## Painel

O login reutiliza Firebase Authentication do projeto principal. A API valida o ID token principal no servidor e usa seu UID para consultar apenas `partners/{uid}`, `byPartner/{coleção}/{uid}` e agregados em `reports/partners/{uid}/totals`. O navegador não acessa diretamente o Realtime Database Partners. O painel tem dashboard, link, campanhas, cupons, dias grátis, benefícios da parceria e plano da conta, acessos diários, resgates, comissões e saques. As listas usam cursor e limite de até 50 itens. Estados de carregamento, vazio e erro são exibidos na própria tela.

Os contadores esperados em `reports/partners/{uid}/totals` são `clicks`, `uniqueVisitorsEstimated`, `signups`, `conversions`, `confirmedPurchases`, `couponRedemptions`, `freeDaysRedemptions`, `redemptions`, `commissionPendingCents`, `commissionApprovedCents` e `commissionPaidCents`. Somente um processo de eventos verificados do site ou do checkout deve atualizá-los. O painel lê esses números agregados; não os calcula percorrendo históricos completos. Quando não houver evento integrado, os cartões mostram zero.

## Permissões e segurança

- `report` sempre deriva o UID do token e rejeita outro UID no corpo da requisição.
- `myLink`, `myCoupon` e `myFreeDaysCode` exigem parceria aprovada e a respectiva permissão concedida no Control. Cupons e dias grátis exigem uma campanha ativa do próprio parceiro; novos códigos ficam `draft` e `active: false`.
- O link para copiar só aparece se existir um registro próprio com `status: active` e `active: true`, após uma futura integração confiável com a captura `?ref=` do site. Rascunhos não são compartilháveis.
- A API do domínio Partners não expõe alteração de comissão, benefícios, permissões, aprovações financeiras ou acesso ao histórico de outros divulgadores.
- Regras do Firebase Partners negam leitura e escrita direta do navegador. Credenciais de serviço ficam apenas no runtime do servidor.

## Saques

O administrador pode habilitar solicitações em `settings/program.payoutsEnabled`. Mesmo habilitado, o servidor exige `financeState/{uid}` com `ledgerVerified: true`, moeda BRL, saldo aprovado e reservas verificadas. O parceiro envia apenas o valor em centavos e um ID idempotente; o servidor usa ETag para reservar o saldo e registrar o movimento. O navegador não informa nem modifica saldos. O pedido exige análise administrativa e não envia dinheiro. A rejeição libera a reserva com registro auditável. O estado Pago exige verificação externa no servidor; veja [X-BUNNY-FINANCEIRO.md](X-BUNNY-FINANCEIRO.md).

## Preparação para Vercel

O projeto já contém `package.json`, `vercel.json`, `api/affiliates.mjs` e `public/`. Configure as variáveis documentadas em [FIREBASE-PARTNERS-SETUP.md](FIREBASE-PARTNERS-SETUP.md), inclusive o novo projeto Firebase Partners e a origem HTTPS real do site. O build gera apenas configuração Web pública e páginas estáticas; contas de serviço não entram no `public/`. Publique e teste somente em uma etapa futura, após provisionar o Firebase Partners, o parceiro autorizado e a integração de eventos.
