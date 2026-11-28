# X-Bunny Partners: Firebase independente

Esta etapa prepara o segundo projeto Firebase, sem criar projeto na nuvem, publicar regras, migrar dados ou mover valores financeiros. O X-Bunny Animes, inclusive Android WebView, checkout Pix e afiliados atuais, continua usando o Firebase principal. Os dois painéis Vercel novos usam **Authentication do projeto principal** e **Realtime Database do projeto Partners**.

## Projetos e autorização

| Projeto | Responsabilidade |
| --- | --- |
| Principal (`animes-64408`) | Contas, perfis, VIP, histórico, pedidos Pix e marcador `/admins/{uid}`. Emite os ID tokens. |
| Partners (`fir-partners-46b2d`) | Parceiros, campanhas, links, cupons, resgates, relatórios, comissões e saques. Não usa Authentication próprio nesta etapa. |

O navegador carrega somente a configuração Web pública do Firebase principal e envia o ID token à API do painel. `x-bunny-shared/firebase-auth.js` valida assinatura, projeto emissor, e-mail verificado, conta ativa, bloqueio e revogação no projeto principal. `partners-service.js` exige `/admins/{uid}=true` no banco principal para operações do Admin Supremo. O divulgador é identificado pelo UID do token e por `partners/{uid}` no banco Partners. A API do divulgador recusa outro UID e retorna somente seus ramos.

`firebase-projects.js` exige duas contas de serviço **separadas**, com `project_id` correspondente e URLs do respectivo Realtime Database. Os projetos não podem ter o mesmo ID. O código falha com 503 se configuração necessária faltar ou divergir. `firebase-rtdb-store.js` usa OAuth2 no servidor; nenhuma conta de serviço é copiada para `public/`. As funções novas não importam `server.js`, scraper, catálogo, streaming ou Mercado Pago.

## Estrutura Partners

| Caminho | Uso |
| --- | --- |
| `/partners/{uid}` | Perfil e status da parceria. UID vem da conta principal. |
| `/controlAdmins/{uid}` | Marcador booleano de acesso ao domínio Admin Supremo; somente provisionamento administrativo fora do navegador. |
| `/campaigns/{id}`, `/links/{code}`, `/coupons/{code}`, `/freeDaysCodes/{code}` | Registros canônicos. Links, cupons e dias grátis novos começam como `draft`, `active: false`. |
| `/codeRegistry/{code}` | Reserva códigos únicos entre links, cupons e dias grátis. |
| `/freeDaysOperations/{id}`, `/freeDaysClaims/{campaignId}/{uid}` | Estado e reserva idempotentes do resgate de dias grátis. Acesso somente pelo servidor. |
| `/byPartner/{collection}/{uid}/{id}` | Índice por proprietário para campanhas, links, cupons, resgates, comissões, saques e relatórios diários. |
| `/redemptions/{id}`, `/commissions/{id}`, `/payouts/{id}` | Resgates e comissões dependem de eventos verificados. Solicitações de saque são criadas somente com saldo reservado no servidor; não transferem dinheiro. |
| `/financeState/{uid}` | Saldo pendente, aprovado, reservado, pago e recuperação em centavos; `ledgerEntries` guarda IDs idempotentes de cada movimento confirmado. |
| `/partnerVipGrants/{id}`, `/externalPayments/{paymentId}` | Operações VIP administrativas recuperáveis e referências externas de saques pagos verificadas no servidor. |
| `/audit/{id}` | Histórico das alterações feitas no Control, incluindo UID do ator e horário. |
| `/reports/partners/{uid}/totals`, `/reports/global/totals` | Contadores agregados. |
| `/settings/program` | Permissão para links, moeda, texto das regras e habilitação de solicitações de saque. O padrão é desabilitado. |

Listas usam `orderBy="$key"`, cursor e até 50 itens, com padrão de 20. O backend lê um item adicional para saber se existe próxima página. O painel do divulgador consulta apenas seu índice em `byPartner`; relatórios não varrem coleções globais. Contadores e relatórios diários vêm de nós agregados, inicialmente vazios. Chaves são indexadas automaticamente; `firebase-partners/database.rules.json` também declara `.indexOn` para futuras consultas administrativas por campo. As regras negam toda leitura e escrita direta de clientes, inclusive saldos, comissões e benefícios. A conta de serviço no servidor pode ignorar regras, portanto função, UID e parâmetros são verificados no backend.

## Variáveis de ambiente

Configure em **cada** projeto Vercel novo. O modelo sem valores secretos está em `x-bunny-shared/.env.example`.

| Variável | Valor necessário |
| --- | --- |
| `MAIN_FIREBASE_PROJECT_ID` | ID principal; padrão conhecido `animes-64408`. |
| `MAIN_FIREBASE_DATABASE_URL` | URL do Realtime Database principal. |
| `MAIN_FIREBASE_WEB_API_KEY` | Chave pública Web principal usada para validar sessão; a atual permanece como padrão. |
| `MAIN_FIREBASE_SERVICE_ACCOUNT_JSON` | JSON da conta de serviço **principal**, só no servidor. |
| `PARTNERS_FIREBASE_PROJECT_ID` | `fir-partners-46b2d` (projeto informado). Obrigatório no runtime. |
| `PARTNERS_FIREBASE_DATABASE_URL` | `https://fir-partners-46b2d-default-rtdb.firebaseio.com` (URL informada). Obrigatória no runtime. |
| `PARTNERS_FIREBASE_SERVICE_ACCOUNT_JSON` | JSON da conta de serviço **Partners**, só no servidor. |
| `X_BUNNY_SITE_URL` | Origem HTTPS real do site, usada no build; padrão atual `https://rabbithub-7dvf.vercel.app`. |
| `CONTROL_REQUIRE_MFA` | Opcional no Control; `true` exige segundo fator presente no ID token principal. Configure só após cadastrar e testar os administradores. |

`FIREBASE_SERVICE_ACCOUNT_JSON` antigo permanece no site atual. `MERCADO_PAGO_*` permanece somente no site. Não coloque JSON de serviço em variável pública, frontend ou repositório.

## Criar o projeto novo

1. O projeto **`fir-partners-46b2d`** foi informado e é separado de `animes-64408`. Não altere `.firebaserc` ou `firebase.json` do site principal.
2. A URL informada do Realtime Database é `https://fir-partners-46b2d-default-rtdb.firebaseio.com`. Confira no console Firebase se a instância está ativa e com acesso bloqueado. Authentication, Firestore, Storage e Cloud Functions não são necessários no Partners nesta etapa.
3. Revise `firebase-partners/database.rules.json` e publique **somente no projeto novo**. A partir de `firebase-partners/`, após instalar e autenticar a Firebase CLI: `firebase deploy --only database --project fir-partners-46b2d`. O `firebase.json` desse diretório aponta para as regras. O deploy substitui as regras atuais do alvo; confira o projeto antes de executar. Nada foi publicado aqui.
4. Gere uma conta de serviço do projeto **Partners** com acesso ao Realtime Database. Guarde o JSON fora do repositório. Configure `PARTNERS_FIREBASE_SERVICE_ACCOUNT_JSON` e o JSON principal já existente em `MAIN_FIREBASE_SERVICE_ACCOUNT_JSON` apenas no runtime dos dois painéis.
5. Configure os demais valores na Vercel. Em um monorepo, use os Root Directories `x-bunny-control` e `x-bunny-partners`. Em repositórios Git separados, cada pasta do painel deve ser a raiz do respectivo repositório, incluindo sua cópia `shared/`. Após mudanças em `x-bunny-shared/`, sincronize as cópias com `node x-bunny-shared/sync-standalone.mjs` e publique os arquivos atualizados nos dois repositórios. A opção **Include source files outside of the Root Directory** não adiciona arquivos ausentes do repositório clonado. Testes autenticados em Preview ficam para etapa posterior.

A configuração Web enviada (`apiKey`, `authDomain`, `appId` e `measurementId`) não é necessária nos painéis: o login permanece no Firebase principal e o banco Partners é acessado somente no servidor. Não substitua `MAIN_FIREBASE_WEB_API_KEY` pela chave do projeto Partners. Ainda falta gerar e configurar `PARTNERS_FIREBASE_SERVICE_ACCOUNT_JSON` no servidor; a configuração Web não concede acesso administrativo à API.

Referências oficiais: [regras](https://firebase.google.com/docs/database/security/), [índices](https://firebase.google.com/docs/database/security/indexing-data), [REST autenticado](https://firebase.google.com/docs/database/rest/auth) e [publicação de regras](https://firebase.google.com/docs/rules/manage-deploy).

## Estado atual

O banco Partners começa vazio. Não existe espelhamento automático de cliques, cadastros, compras antigas, VIP ou valores do projeto principal. Links e códigos de dias grátis novos começam em rascunho. A integração opcional de [cupons VIP/Plus](CUPONS-VIP-PARTNERS.md) pode registrar conversões e comissões pendentes **somente** para pedidos Pix com cupom confirmados pela Orders API no ambiente de teste; exige configuração explícita no site. O [resgate de dias grátis](X-BUNNY-DIAS-GRATIS.md) usa API separada e chave de ativação explícita. O checkout sem cupom e os painéis antigos permanecem operacionais.

A API do Control decide sobre comissões com origem verificada e concede benefícios VIP aos parceiros; a API Partners só cria solicitações de saque depois de habilitação administrativa e saldo verificado em `/financeState/{uid}`. Nenhuma API transfere dinheiro automaticamente. O estado Pago requer verificador financeiro externo configurado conforme [X-BUNNY-FINANCEIRO.md](X-BUNNY-FINANCEIRO.md). A integração de cliques e cadastros com o site ainda depende de trabalho posterior.
