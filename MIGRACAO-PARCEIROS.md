# Preparação da plataforma de parceiros (primeira etapa)

**Atualização:** a arquitetura com um Firebase Partners separado está em [FIREBASE-PARTNERS-SETUP.md](FIREBASE-PARTNERS-SETUP.md). Este arquivo registra apenas o levantamento e a preparação da primeira etapa; a descrição de banco único para os novos painéis foi superada.

Esta etapa cria dois projetos Vercel separados e preserva o site e suas rotas atuais. Nada foi publicado. Os painéis novos usam o mesmo Firebase Authentication e Realtime Database do site para que os UIDs, parceiros, links, relatórios e regras existentes continuem válidos. A migração operacional só deve ocorrer após testes autenticados nos dois domínios.

## Estrutura

| Diretório | Finalidade |
| --- | --- |
| `x-bunny-control/` | Admin Supremo: painel de afiliados, cadastro de parceiros e simulador. |
| `x-bunny-partners/` | Área do divulgador, links, estatísticas e financeiro. |
| `x-bunny-shared/` | Cópia isolada da lógica de afiliados, validação Firebase e tela de login usada por ambos os projetos. Não contém conta de serviço ou token Mercado Pago. |

Cada projeto tem `package.json`, `vercel.json`, `api/affiliates.mjs` e `public/` próprios. A função usa `x-bunny-shared/affiliate-handler.js` e chama `affiliate-service.js` diretamente. Ela não importa `server.js`; catálogo, scraper, proxy, player, streaming e endpoints Pix não entram nos novos projetos. A API do painel de parceiros só expõe `report`, `myLink` e `payout`; a API de controle expõe as operações administrativas e do parceiro, sempre protegidas pelo Firebase ID token e pelas verificações existentes no serviço. Clique, reivindicação e atribuição seguem no site atual.

O build gera, sem salvar segredos no repositório, `public/firebase-config.js`, `public/site-config.js`, `public/login-config.js`, `public/login.js`, `public/login.css` e `public/index.html`. O Firebase Web API key presente em `firebase-config.js` é configuração pública do aplicativo Web; a credencial de serviço só é lida no servidor por variável de ambiente. O build exige `X_BUNNY_SITE_URL` como origem HTTPS do site atual. Todos os links `?ref=` criados ou exibidos nos novos painéis apontam para esse site, onde a captura e o consentimento já funcionam. As sessões Firebase são por domínio; administrador e parceiro entram novamente em seus respectivos painéis com a mesma conta verificada.

## Configuração futura na Vercel

Crie **dois projetos Vercel** no mesmo repositório, com Root Directory `x-bunny-control` e `x-bunny-partners` respectivamente, Framework Preset `Other`, Build Command e Output Directory definidos em cada `vercel.json`. Em **Settings → Build and Deployment → Root Directory**, habilite **Include source files outside of the Root Directory in the Build Step**, pois ambos usam `x-bunny-shared/`. A [documentação de monorepos da Vercel](https://vercel.com/docs/monorepos/monorepo-faq) descreve essa opção. Cada projeto pode receber seu próprio domínio após validação. Nenhum domínio novo está configurado nesta etapa.

Configure **em cada projeto**, no ambiente apropriado:

| Variável | Uso |
| --- | --- |
| `X_BUNNY_SITE_URL` | Origem HTTPS real do site de animes, sem caminho nem parâmetros. Usada no build para os links de indicação. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | JSON da conta de serviço do projeto Firebase atual. Segredo de runtime da função; nunca use prefixo público ou copie para `public/`. |
| `FIREBASE_PROJECT_ID` | Opcional; padrão `animes-64408`. Deve corresponder à conta de serviço. |
| `FIREBASE_DATABASE_URL` | Opcional; URL do Realtime Database do mesmo projeto. |
| `FIREBASE_WEB_API_KEY` | Opcional; chave pública Web usada pela validação de sessão. |

As variáveis de Mercado Pago ficam **somente no projeto do site** nesta etapa. Não configure o webhook nos domínios dos painéis. O site continua responsável pela compra, pelo webhook e pela ativação do plano.

## Mapa do sistema existente

- `public/partners.html` e `public/partners.js`: cadastro, aprovação, suspensão, links e ajustes básicos de parceiros.
- `public/affiliates-admin.html`, `.js`, `.css`: visão administrativa, gráficos, campanhas, conversões, regras individuais, lançamentos e auditoria.
- `public/affiliate.html`, `affiliate-dashboard.js`, `.css`: painel do parceiro, relatórios filtrados, links e visão financeira própria.
- `public/simulator-admin.html` e `.js`: visitas, cadastros, compras VIP/Plus e estornos simulados, apartados dos saldos reais.
- `public/affiliate-referral.js`: consentimento para `?ref=`, clique e reivindicação no site. Não foi movido, pois depende da origem do site e do fluxo de cadastro existente.
- `api/affiliates.mjs` → `server.js` → `lib/affiliate-service.js`: API atual do site. `affiliate-store.js` usa Realtime Database via conta de serviço; `firebase-auth.js` verifica ID token, e-mail, conta, bloqueio e revogação de sessão. O admin também exige `/admins/{uid}=true`.
- Firebase: Authentication e Realtime Database `animes-64408`. Os caminhos incluem `partners`, `referralLinks`, `referralClicks`, `referralVisitorClicks`, `referrals`, `conversions`, `commissions`, `payouts`, `affiliateSettings`, `partnerCommissionRules`, `commissionBudgetUsage`, `affiliateAudit`, `affiliateTestAccounts` e `simulationFlows`. As regras ficam em `API ANIMES E CHAT/database.rules.json`.
- Atribuição: último clique válido consentido em até 30 dias, após e-mail verificado; antifraude e janela configurável de 1 a 30 dias. Comissão por compra é percentual e cadastro pode ter valor fixo, com regra individual e orçamento por parceiro. `settle` e operações financeiras reais seguem bloqueadas até integração e validação de gateway. Payout não transfere dinheiro. O simulador usa valores fictícios e não altera planos ou lançamentos reais.

## Mercado Pago e planos VIP

O checkout Pix do **site** usa `api/plans.js`, `api/pix-order.js`, `api/pix-status.js`, `api/pix-orders.js`, `api/mercado-pago-webhook.js` e `lib/pix-*`. `lib/plan-pricing.js` define VIP e Plus em centavos; hoje os preços provisórios no código são VIP R$ 1,00 para teste e Plus R$ 19,90, preservando pedido VIP legado de R$ 9,90. `MERCADO_PAGO_TEST_ACCESS_TOKEN` e `MERCADO_PAGO_WEBHOOK_SECRET_TEST` são variáveis do servidor do site. O webhook verifica assinatura e reconcilia a order pela API do Mercado Pago; pedidos ficam em Firestore `paymentOrders`, inacessível diretamente ao cliente. A ativação idempotente de VIP/Plus atualiza `users/{uid}` no Realtime Database.

**Lacuna identificada:** a aprovação Pix atual ativa o plano, mas `lib/pix-entitlements.js` não registra automaticamente uma conversão ou comissão de afiliado. A conversão de VIP existente ocorre quando o admin concede VIP manualmente em `public/admin.html`. O fluxo financeiro real de afiliados está bloqueado em `affiliate-service.js`. Portanto, não trate receitas Pix como comissão atribuída até construir e validar essa ligação em etapa posterior.

## Validação antes de migrar tráfego

1. Confirmar o domínio real do site em `X_BUNNY_SITE_URL` e configurar as variáveis de cada projeto, sem copiar `.env`.
2. Publicar somente em Preview quando autorizado; verificar login com contas admin, parceiro aprovado e parceiro sem permissão, além de criar um link de teste e conferir que abre o site com `?ref=`.
3. Comparar relatórios e simulações dos novos painéis com os painéis atuais. Conferir as regras do Realtime Database antes de qualquer atualização.
4. Manter as páginas e rotas atuais do site até a validação funcional e financeira completa; só então planejar a troca dos menus e domínios em outra etapa.
