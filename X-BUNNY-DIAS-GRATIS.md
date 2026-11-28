# Resgate de códigos de dias grátis

O X-Bunny Animes oferece **Resgatar código** nas configurações da conta. A tela envia apenas o código e o token de identidade do Firebase principal para `POST /api/free-days-redeem`. O servidor verifica o token, limita tentativas por UID e IP, consulta o Realtime Database Partners e define a quantidade de dias pelo código criado no Control. O navegador não grava VIP, saldos ou resgates.

## Configuração e ativação

Configure no runtime **do site**, apenas no servidor: `FIREBASE_PROJECT_ID`, `FIREBASE_DATABASE_URL`, `FIREBASE_SERVICE_ACCOUNT_JSON`, `PARTNERS_FIREBASE_PROJECT_ID`, `PARTNERS_FIREBASE_DATABASE_URL` e `PARTNERS_FIREBASE_SERVICE_ACCOUNT_JSON`. Os dois IDs devem ser distintos. As contas de serviço não pertencem ao frontend. `PARTNERS_FREE_DAYS_ENABLED=true` ativa o endpoint; sem essa variável ele responde como indisponível. Opcionalmente ajuste `FREE_DAYS_REDEEM_LIMIT_PER_UID` (padrão 5), `FREE_DAYS_REDEEM_LIMIT_PER_IP` (padrão 20) e `PIX_RATE_LIMIT_WINDOW_SECONDS` (padrão 600). O limitador usa o armazenamento de rate limit já utilizado pelo Pix.

No Control, crie uma campanha ativa para um parceiro aprovado que permita VIP. Crie um código de dias grátis de **1 a 30 dias**, limite de **1 a 1000 usos** e validade dentro da campanha. O código começa em rascunho; um Admin Supremo deve ativá-lo. O site valida status, janela de validade, parceiro, plano VIP permitido, capacidade da campanha e do código. Um UID pode resgatar apenas um código da mesma campanha. Os códigos não alteram os preços ou a duração configurada dos planos pagos.

## Interação com VIP existente

- Conta Free ou VIP com prazo já vencido: os dias começam na confirmação do resgate.
- VIP ativo com prazo: os dias são somados **após o vencimento atual**, preservando o período restante.
- Plus ativo ou VIP sem expiração: resgate recusado, pois não há período VIP limitado a estender com segurança.
- Uma compra paga posterior segue as regras existentes do checkout. O resgate promocional não é contado como primeira compra paga para cupons.

## Consistência e recuperação

O ID da operação é derivado de UID e código. O Firebase Partners mantém `freeDaysOperations/{id}` nos estados `reserved`, `applied` e `complete`, além de `freeDaysClaims/{campaignId}/{uid}` e reservas por código/campanha. As reservas e os limites usam ETag para impedir ultrapassar a capacidade sob concorrência. No Firebase principal, uma única escrita condicional em `users/{uid}` atualiza o prazo VIP e `appliedPaymentOrders/{id}`; esse registro protegido impede que repetição da requisição acrescente dias. Depois o servidor confirma o resgate, o parceiro e os totais no Partners, com marcadores idempotentes.

Não existe transação distribuída entre os dois projetos Firebase. Se a confirmação no Partners falhar após conceder VIP, repetir o código conclui o registro sem conceder dias novamente. O endpoint administrativo `POST /api/free-days-recover` recebe `{ "operationId": "f_..." }` e requer o UID em `admins` no projeto principal e `controlAdmins` no Partners; também exige MFA quando `CONTROL_REQUIRE_MFA=true`. Ele tenta concluir ou retomar uma operação e grava a ação no histórico administrativo. Se não puder confirmar com segurança, retorna `needsReview: true`; a reserva permanece para inspeção, sem liberar capacidade automaticamente. A operação usa um ID estável e não migra dados financeiros.

As regras em `firebase-partners/database.rules.json` negam todas as leituras e escritas diretas do navegador. As regras do Firebase principal protegem os campos VIP e `appliedPaymentOrders` contra gravações do usuário. Não publique as regras, configure credenciais nem faça deploy como parte desta implementação.
