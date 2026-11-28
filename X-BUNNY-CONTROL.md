# X-Bunny Control — Admin Supremo

Projeto independente em `x-bunny-control/`, preparado para um domínio Vercel próprio. Esta etapa não publica o painel nem altera os menus ou a navegação do aplicativo X-Bunny Animes. A interface usa os módulos existentes de Firebase Authentication e Realtime Database do monorepo, com visual escuro, roxo e responsivo.

## Acesso inicial

O backend exige **três condições** para qualquer operação administrativa:

1. ID token válido de uma conta verificada e ativa do Firebase principal `animes-64408`.
2. `/admins/{uid}=true` no Realtime Database principal.
3. `/controlAdmins/{uid}=true` no Realtime Database **Partners**.

O terceiro marcador precisa ser criado manualmente por um operador com acesso administrativo ao novo projeto, após sua criação. O navegador não pode escrever esse caminho. Não há endpoint para conceder acesso ao Control nem para um divulgador promover a si próprio. O backend recusa alterações das próprias permissões de parceria pelo administrador autenticado.

`CONTROL_REQUIRE_MFA=true` pode ser definido **somente no runtime do x-bunny-control** depois que os administradores tiverem um segundo fator cadastrado no Authentication principal. A API verifica a reivindicação `firebase.sign_in_second_factor` do ID token. O login Web preparado resolve desafios por SMS com Firebase Auth compat. Não ative a exigência antes de cadastrar e testar o segundo fator das contas autorizadas. TOTP exige fluxo modular e configuração de Firebase Authentication com Identity Platform; não foi habilitado nesta etapa. A [documentação oficial do ID token](https://firebase.google.com/docs/reference/admin/node/firebase-admin.auth.decodedidtoken) descreve a reivindicação e a [documentação Web de MFA](https://firebase.google.com/docs/auth/web/multi-factor) descreve o desafio por telefone.

## Funções

- **Visão geral:** contadores agregados de acessos, cadastros, conversões e resgates. O Firebase Partners começa vazio, sem migração de eventos do site.
- **Divulgadores:** vinculação a UID existente no Firebase principal; aprovação, suspensão e remoção lógica; permissões individuais, bônus financeiro e concessão VIP pelo servidor com ID idempotente.
- **Campanhas:** início, validade, limite de usos, percentual e valor fixo por compra, recompensa opcional por código grátis e orçamento em centavos. Mudanças de comissão incrementam `rulesVersion` sem efeito retroativo automático.
- **Links, cupons e dias grátis:** códigos únicos no `codeRegistry`, validade, limite e edição de status. Cupons são marcados para primeira compra e limite de um uso por conta; códigos de dias grátis têm duração de 1 a 30 dias. Novos códigos começam `draft`/`active:false`. Um administrador pode ativar cupons para o [checkout de teste](CUPONS-VIP-PARTNERS.md) e códigos VIP de dias grátis para o [resgate no site](X-BUNNY-DIAS-GRATIS.md). Links continuam sem integração com o site.
- **Relatórios:** leitura paginada por divulgador de acessos diários, conversões agregadas, resgates, comissões e solicitações de saque. Não há espelhamento automático do site nesta etapa.
- **Financeiro:** compras Pix com cupom confirmadas e códigos grátis resgatados podem gerar comissões pendentes segundo as regras e o orçamento. Aprovação e rejeição movem saldo com histórico idempotente. Saques reservam saldo; aprovação administrativa não transfere dinheiro. O estado Pago exige verificação externa configurada no servidor, e uma comissão só pode ser vinculada a um saque pago até o valor confirmado. Consulte [X-BUNNY-FINANCEIRO.md](X-BUNNY-FINANCEIRO.md).
- **Configurações:** o administrador pode habilitar solicitações de saque; o servidor ainda exige um saldo verificado em `/financeState/{uid}` antes de aceitar cada pedido.
- **Auditoria:** ações importantes gravam UID do ator, horário, alvo e resumo antes/depois em `/audit/{id}`. Os registros e a lista usam paginação. Os registros alterados também guardam `updatedBy` ou `decisionBy`.

## Dados e segurança

As rotas novas estão em `x-bunny-shared/affiliate-handler.js` e `partners-service.js`; todas as operações administrativas invocam a checagem `admin(req)` no servidor. `x-bunny-partners` não expõe essas rotas. As regras em `firebase-partners/database.rules.json` negam acesso direto de clientes ao banco Partners, inclusive `/controlAdmins`, saldos, comissões, saques e auditoria. Contas de serviço são fornecidas apenas por variáveis de runtime; nenhuma é enviada ao frontend. Validação por ETag evita sobrescritas concorrentes nos registros atualizados, e as listas usam limites de até 50 itens por consulta.

O projeto principal continua responsável por contas, perfis, planos e Pix. Nenhum arquivo de navegação em `public/` do site foi alterado. O Control só pode ser associado ao domínio próprio em etapa futura, depois da configuração do Firebase Partners e da validação autenticada em Preview.

## Configuração pendente

Siga [FIREBASE-PARTNERS-SETUP.md](FIREBASE-PARTNERS-SETUP.md) para criar o segundo Firebase, configurar as variáveis `MAIN_FIREBASE_*`, `PARTNERS_FIREBASE_*` e `X_BUNNY_SITE_URL`, e publicar as regras **no projeto novo**. Depois, crie `/controlAdmins/<UID_ADMIN>=true` no banco Partners para cada Admin Supremo autorizado. Nenhuma dessas ações externas foi executada nesta etapa.
