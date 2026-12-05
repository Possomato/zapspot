# Smoke tests (manual only)

Estes scripts fazem chamadas **reais** à Graph API da Meta e à API da HubSpot. Ninguém além
de você deve rodá-los — nunca são chamados por `npm test`, nunca por CI. Rode um por vez, na
ordem abaixo, de dentro de `server/`:

```sh
npx tsx --env-file=../.env scripts/smoke/oauth-login.ts
npx tsx --env-file=../.env scripts/smoke/register-meta-number.ts
npx tsx --env-file=../.env scripts/smoke/register-channel.ts
npx tsx --env-file=../.env scripts/smoke/send-text-via-meta.ts
npx tsx --env-file=../.env scripts/smoke/publish-inbound-message.ts
```

(`--env-file` é suporte nativo do Node 20.6+ — não precisa de `dotenv`.)

## Ordem e dependências

0. **`oauth-login.ts`** — só precisa rodar uma vez (ou de novo se o token cacheado expirar e o
   refresh falhar). Abre a URL de autorização da HubSpot, sobe um servidor local na
   `HUBSPOT_OAUTH_REDIRECT_URI` pra capturar o `code` do redirect na hora (sem a corrida contra
   o tempo de expiração) e já troca por token, salvando em `.local-oauth-tokens.json`.
0.5. **`register-meta-number.ts`** — também só precisa rodar uma vez. Registra o número de
   teste na Cloud API (`POST /{phoneNumberId}/register`), exigido pela doc de registro antes de
   usar a Cloud API.

**Se o envio retorna HTTP 200 com `wamid` mas nada chega:** a API aceita a mensagem e a
entrega falha depois, de forma assíncrona. O motivo só aparece no webhook `statuses`
(`status: failed` + `errors[].code`). Sem webhook próprio configurado, dá pra ver no painel de
teste de webhooks do app. Falhas observadas em 2026-10-12 com o número de teste da Meta (+1):
- **131047 (Re-engagement):** texto livre sem janela de 24h aberta. O destinatário precisa
  mandar mensagem antes, ou o primeiro envio tem que ser um template.
- **130497:** "Business account is restricted from messaging users in this country". Barrou
  o template `hello_world` para um número +55. A doc oficial só diz que a WABA está restrita
  em certos países. Fontes de terceiros relatam que a Meta bloqueia empresas de fora do Brasil
  de mandar mensagem para usuários no Brasil. Ou seja, o número de teste +1 não consegue
  iniciar conversa com destinatários brasileiros.

`GET /{phoneNumberId}?fields=health_status` também lista bloqueios da conta (pagamento,
verificação da empresa, perfil incompleto), que precisam ser resolvidos no Meta Business Suite.
1. **`register-channel.ts`** — valida o número de teste na Meta (`GET /{phone_number_id}`),
   registra o custom channel na HubSpot e conecta uma channel account. Salva `channelId`/
   `channelAccountId` em `.local-state.json` (gitignored) para o passo 3.
2. **`send-text-via-meta.ts`** — envia uma mensagem de texto **de verdade** pelo WhatsApp, do
   número de teste para `META_TEST_RECIPIENT_PHONE_NUMBER`. Chega no celular.
3. **`publish-inbound-message.ts`** — publica uma mensagem **inbound falsa** direto na API da
   HubSpot (não passa pela Meta nenhuma vez) — serve para ver como ela aparece no inbox e para
   descobrir o formato real da resposta (a doc da HubSpot não documenta o corpo de resposta
   desse endpoint — ver `docs/architecture.md`, Fase 3). Precisa ter rodado o passo 1 antes.

## Variáveis de ambiente necessárias

Ver `.env.example` na raiz do repo, seção "Só para scripts/smoke/" e as variáveis `META_TEST_*`.
Resumo do que falta preencher manualmente:

- `HUBSPOT_DEVELOPER_API_KEY`, `HUBSPOT_APP_ID` — hapikey e id do app (tela de configurações
  do app na HubSpot).
- `HUBSPOT_TEST_INBOX_ID` — id do inbox de conversas onde conectar a channel account.
- `META_TEST_PHONE_NUMBER_ID`, `META_TEST_SYSTEM_USER_TOKEN` — tela "API Setup" do Meta for
  Developers.
- `META_TEST_RECIPIENT_PHONE_NUMBER` — um número seu, adicionado como destinatário de teste
  permitido na mesma tela "API Setup" (o número de teste da Meta só pode mandar mensagem para
  números na lista de permitidos). **E.164 completo, com código do país, sem `+`** (ex.:
  `5515981234567`, não `15981234567`) — o script manda esse valor direto pra Meta, sem
  normalizar nada.
- `META_TEST_PIN` — ver passo 0.5 acima (`register-meta-number.ts`); deixe vazio na primeira
  vez, o script preenche sozinho.

## Autorizar a HubSpot uma vez (oauth-login.ts)

`register-channel.ts` e `publish-inbound-message.ts` guardam o access/refresh token num
arquivo local (`.local-oauth-tokens.json`, gitignored) e renovam sozinhos depois. Na
**primeira vez**, não existe token nenhum — rode `oauth-login.ts` (passo 0 acima): ele monta a
URL de autorização (`HUBSPOT_CLIENT_ID` + scopes do `app-hsmeta.json` +
`HUBSPOT_OAUTH_REDIRECT_URI`), tenta abrir no navegador sozinho e já fica esperando o redirect
num servidor local — você só precisa aprovar a instalação na tela da HubSpot. Se preferir usar
a URL de instalação copiada direto da aba "Distribuição" do app (em vez da montada pelo
script), defina `HUBSPOT_INSTALL_URL` no `.env` antes de rodar.

Se `register-channel.ts` ou `publish-inbound-message.ts` falharem com "HUBSPOT_OAUTH_CODE is
not set" ou o token cacheado não renovar, rode `oauth-login.ts` de novo.

## Nunca

- Rodar estes scripts a partir de um teste automatizado ou de CI.
- Commitar `.local-state.json` ou `.local-oauth-tokens.json` (ambos já estão no `.gitignore`).
- Logar token, client secret, hapikey ou código de autorização — se algum script imprimir
  algo assim na tela, é bug; reporte e não cole o output em lugar nenhum compartilhado.

## Propriedades ZapSpot no CRM

No portal de teste, reautorize o ZapSpot com o escopo condicional de escrita
do esquema de Contatos e crie o grupo e as nove propriedades:

```sh
HUBSPOT_OAUTH_REDIRECT_URI=http://localhost:3103/oauth/callback npx tsx --env-file=../.env scripts/smoke/oauth-login.ts --contact-properties
HUBSPOT_OAUTH_REDIRECT_URI=http://localhost:3103/oauth/callback npx tsx --env-file=../.env scripts/smoke/provision-zapspot-properties.ts contacts
```

O provisionador oferece também `leads`, `deals`, `companies` e `all`. Cada
objeto exige as permissões de esquema correspondentes no portal. Valide
Contatos primeiro. O servidor sincroniza somente o registro indicado em
`HUBSPOT_ZAPSPOT_PROPERTY_CONTACT=portalId:contactId`, em modo HubSpot real,
no início e depois a cada minuto. Ele consulta os valores existentes antes
de escrever. O texto das últimas dez mensagens é opcional
(`HUBSPOT_ZAPSPOT_PROPERTY_INCLUDE_TEXT=true`) e usa as permissões do CRM.

Na validação, confira o grupo ZapSpot no contato com histórico, compare as
datas e o status, confirme o limite de dez linhas com texto habilitado e
compare os valores após uma nova mensagem e uma resposta.

## Ação de workflow ZapSpot para templates

A ação está publicada no catálogo de Contatos do portal de teste.
No WhatsApp Manager, selecione
um template de utilidade aprovado da conta WhatsApp conectada, com corpo
fixo, sem variáveis, cabeçalho ou botões. Use somente destinatário de teste
com opt-in registrado. Habilite o escopo condicional `automation` na
governança de apps e reautorize a integração para usar o callback:

```sh
HUBSPOT_OAUTH_REDIRECT_URI=http://localhost:3103/oauth/callback npx tsx --env-file=../.env scripts/smoke/oauth-login.ts --contact-properties --workflow-actions
```

A instância que executa o worker precisa do escopo no token do tenant,
armazenado no Postgres. Confirme a origem HTTPS nas duas URLs do manifesto
e no servidor. Ative o worker para o portal de teste com
`HUBSPOT_WORKFLOW_TEMPLATE_PILOT_PORTAL`, valide o dropdown com um
template aprovado. Se o fluxo exige 48 horas em **Aguardando equipe**,
configure o atraso e a ramificação no workflow de Contatos. Na ação ZapSpot,
selecione a **Mensagem aprovada**. Use apenas o contato escolhido durante a
validação.

Confirme que o status do workflow é aceito pela Meta, que o histórico
mostra o autor **Automação** e que o recibo assinado marca a entrega.
Repita a chamada para confirmar um único envio. A sincronização do
contato deve manter a espera pela equipe até uma resposta humana.

**Texto livre.** Em um workflow de Contatos, adicione **ZapSpot · Enviar
texto livre no WhatsApp** e digite a resposta no campo **Mensagem**.
Teste com uma conversa iniciada pelo destinatário de teste. O servidor
confere a janela ao reservar o envio e retorna `ignored/window_closed`
se ela tiver expirado. Um opt-out registrado retorna `ignored/opted_out`.
Confirme que uma execução duplicada não envia outra mensagem e que a
mensagem aparece como **Automação**. Fora da janela, use a ação de template
aprovado.


## Espelhamento de texto na Caixa de Entrada

1. Confirme que o card e os webhooks da HubSpot e da Meta apontam para o
   backend de teste por HTTPS e aplique a migration de espelhamento no
   Postgres do piloto. Configure `HUBSPOT_OUTBOUND_MIRROR_CONTACT` e
   `HUBSPOT_ZAPSPOT_PROPERTY_CONTACT` com o mesmo `portalId:contactId`.
2. Inicie a conversa pelo WhatsApp com o contato de teste. Confira os dois
   participantes na mensagem recebida pela HubSpot e anote o ID do thread.
   Com o thread e a janela da Meta abertos, envie um texto identificável pelo
   card. Confirme uma entrega no WhatsApp, uma saída no mesmo thread do Inbox,
   o autor e a propriedade de última mensagem no contato. Compare o ID do
   thread onde a entrada chegou com o ID devolvido
   pela Conversations API para a saída espelhada. Repita pela ação de texto
   livre sem fechar a janela.
3. Responda pelo Inbox. Confirme uma única entrega no WhatsApp, a resposta
   no card e a atualização de hora e situação nas propriedades do contato.
4. Em um thread fechado na HubSpot, confirme que o espelhamento fica
   pendente. Ao abrir o mesmo thread no Inbox, confirme que uma nova
   tentativa publica a saída sem enviar outra mensagem à Meta.
5. Em caso de resultado incerto, confira o histórico da conversa e o ID
   retornado pela HubSpot antes de decidir se houve publicação. Para
   inspecionar pendências, use `hubspot_mirror_due_at`,
   `hubspot_mirror_uncertain` e `hubspot_message_id` sem registrar o corpo,
   telefone ou credenciais nos logs.


## Reabertura de conversa no piloto

Configure `HUBSPOT_CONVERSATIONS_API_VERSION` e
`HUBSPOT_REOPEN_THREAD_CONTACT=portalId:contactId` no backend. No diretório
`server`, execute o login com os demais acessos já concedidos ao piloto,
por exemplo:

```sh
HUBSPOT_TEST_PORTAL_ID=PORTAL_ID \
HUBSPOT_REOPEN_THREAD_CONTACT=PORTAL_ID:CONTACT_ID \
HUBSPOT_OAUTH_REDIRECT_URI=http://localhost:3104/oauth/callback \
npx tsx --env-file=../.env scripts/smoke/oauth-login.ts --reopen-thread
```

Autorize apenas a conta de teste. O script verifica o portal, o novo escopo
e a preservação dos escopos anteriores antes de substituir o token
criptografado do piloto. Passe `--contact-properties` ou
`--workflow-actions` caso esses escopos condicionais já estejam autorizados
no token em uso.

Receba uma mensagem de texto e confira o ID salvo. Feche a conversa pela
interface da HubSpot, envie uma nova mensagem do WhatsApp e confirme a
reabertura do mesmo ID sem outra conversa ou outra saída à Meta.
O log de reabertura confirma que o PATCH foi aceito, mesmo quando o Inbox
também conseguiria reabrir o thread por sua própria regra. Feche o thread
mais uma vez com a janela da Meta ainda válida e mande um texto pelo card.
Confirme a reabertura, o espelhamento no mesmo thread e uma única entrega.


## Templates manuais no card

No portal de teste, abra um contato com telefone no CRM (incluindo código
do país), canal ativo, janela fechada e template de utilidade aprovado na
WABA. Em **Escolher template**, selecione o nome e idioma e compare a prévia
com a Meta. Para um contato novo cujo opt-in possa ser verificado, abra
**Registrar autorização**, confira o número e confirme a autorização já
recebida. Antes da confirmação, **Enviar template** deve estar desativado.
Após confirmar, o número deve ficar vinculado e o envio habilitado.
Um contato que fez opt-out deve continuar bloqueado.

Após enviar, confira um único registro no card com o nome do atendente.
Acompanhe a entrega pelo recibo assinado da Meta. Confira que a janela segue
fechada após o template e que o campo de texto é liberado quando o contato
responde. Confirme também que um usuário fora da carteira não lista nem envia
templates pelo card.

## Inbox web do ZapSpot

Para abrir a demonstração local com contatos fictícios, use `npm run preview:site -- --inbox`
na raiz e acesse `http://127.0.0.1:4174/inbox`. O ID é `1` e a chave de demonstração é a
letra `a` repetida 64 vezes. Essa instância fica em loopback, mantém os dados em memória e
simula os envios. O gravador local usa o microfone após a permissão do navegador.

Para o aceite integrado, use apenas o portal e o número de teste:

1. Aplique a migration `1760284193000_outbound_voice_recording` no banco de teste. Use a
   origem HTTPS do piloto e configure `ZAPSPOT_INBOX_PORTAL` dentro de
   `HUBSPOT_SITE_ALLOWED_PORTALS`. Ative os serviços do card, mídia e templates e confirme
   que há um único canal WhatsApp ativo nesse portal.
2. Cadastre em `ZAPSPOT_INBOX_USERS` uma entrada `userId:hash` por atendente autorizado,
   separada por vírgula. Use o ID de usuário da HubSpot, não o ID do proprietário. Cada
   chave deve ser uma sequência hex minúscula de 64 caracteres, gerada de 32 bytes
   aleatórios. Guarde na configuração somente o SHA-256 hex **do texto** dessa chave e
   entregue a chave por um canal privado. Para espelhar voz, configure o ID da pasta
   em `ZAPSPOT_INBOX_AUDIO_MIRROR_FOLDER_ID` e confira o escopo `files.write` na autorização
   HubSpot do portal de teste. Use a mídia sintética ou gravação de teste nessa pasta.
3. Receba uma mensagem do número autorizado para abrir uma conversa. Entre como o
   proprietário e depois como outro vendedor. O segundo deve ficar sem acesso à conversa,
   inclusive pela URL direta da API. Valide o texto e um template aprovado com opt-in.
4. Grave, ouça e envie um trecho curto. Confirme uma nota de voz no WhatsApp e um anexo
   reproduzível no mesmo thread da HubSpot. Reprocesse a publicação, confirme que a Meta
   recebeu um único envio e verifique o estado de fila no histórico. Confirme também que
   uma janela expirada bloqueia o envio de texto livre e áudio.

## Verificação do release do piloto

- Antes de publicar o app HubSpot, execute
  `node --import tsx server/scripts/smoke/verify-hubspot-origin.ts https://zapspot-pilot.vercel.app`
  na raiz. O comando valida a origem do card, as URLs permitidas, OAuth e
  os endpoints das duas ações. Rode também `hs project validate` na conta
  de teste. Se o deploy pedir confirmação da troca de URLs de workflow,
  confira o destino antes de confirmar a publicação.
- Rode as migrations do release no banco do piloto antes da API e do worker.
  Confira `/health` para liveness, `/ready` para schema e filas, e
  `/health/sync` para heartbeat do worker e webhooks pendentes. Em ambiente
  isolado, pare o worker, espere o heartbeat vencer, confira 503 de sync e
  200 de readiness. Religue e confirme o consumo sem duplicatas.
- Depois de trocar a origem, confirme por leitura o callback do canal
  HubSpot e os overrides da Meta. Confira login no Inbox web, histórico
  assinado do card, resposta no mesmo thread e recibo assinado da Meta.
  Use apenas o portal, o número e os usuários de teste.

## Piloto na Vercel

O piloto em `zapspot-pilot.vercel.app` usa Next.js, Fastify e um Daemon com
pg-boss no mesmo projeto. A API e o Daemon compartilham o banco Neon isolado.
O smoke com adapters fake usa uma base separada da base integrada ao portal
e ao número de teste.
O Dockerfile compila os dois modos, `--http-only` e `--worker-only`. O
comando habitual do backend executa os dois no mesmo processo para testes
locais. O Neon Free é usado apenas no piloto.

- Prévia Next.js sem backend: `npm --prefix web ci` e `npm run dev:web`.
- Para testar a origem única localmente, execute o backend na porta 3000 e inicie
  o Next na 4173 com `ZAPSPOT_LOCAL_API_ORIGIN=http://localhost:3000 npm --prefix web run dev -- --port 4173`.
  Se for testar o OAuth, configure a porta pública do Next tanto em `PUBLIC_BASE_URL`
  quanto em `HUBSPOT_OAUTH_REDIRECT_URI`.
- Rode a migration do servidor no Neon de teste antes do deploy, usando a URL
  sem pool quando disponível. Para o deploy use o projeto `zapspot-pilot` e o
  preset Services. Daemons só é ativado no ambiente Production da Vercel, por
  isso esse projeto fica dedicado aos dados e contas de teste.
- A partir da raiz, `node --import tsx server/scripts/smoke/verify-vercel-pilot.ts`
  usa as configurações do banco Neon e os segredos **sintéticos** do piloto
  fornecidos pelo ambiente. O script exige os dois modos de adapter em `fake`.
  Envia eventos assinados e repetidos para as duas rotas e verifica no banco o
  consumo e o resultado dos jobs. Use `vercel daemons instances ls worker`
  com CLI versão 64.3 ou superior para verificar a saúde do Daemon.
- No teste com CRM, selecione um PDF fictício maior que 4,5 MB, baixe-o novamente
  e compare o tamanho. Confira a visualização, o áudio gravado e a confirmação
  assinada de entrega. As partes do upload ficam abaixo do limite individual
  da Function. O download revalida a carteira e usa streaming.

## Piloto comercial Stripe

Use um sandbox Stripe, um portal HubSpot de teste autorizado e um banco de teste.
O valor fixo é BRL 19900 por mês, cobrança por unidade com quantidade 1.
O roteiro usa cartão de teste. A versão do Stripe e as variáveis estão no
[`.env.example`](../../../.env.example).

1. No sandbox, crie o produto ZapSpot com um preço de R$ 199,00 de recorrência mensal.
   Configure o Portal do Cliente para mostrar faturas, trocar cartão e cancelar ao fim
   do período. Deixe desabilitados troca de plano e ajuste de quantidade.
2. Cadastre `POST /webhooks/stripe` em um endereço HTTPS de teste. Selecione os eventos
   de Checkout `completed` e `expired`, de assinatura `created`, `updated` e `deleted`,
   de fatura `finalized`, `paid`, `payment_failed`, `voided` e `marked_uncollectible`, e de
   nota de crédito `created`, `updated` e `voided`. Use os prefixos da API
   `checkout.session`, `customer.subscription`, `invoice` e `credit_note`.
3. Aplique a migration comercial no banco de teste. Configure `ZAPSPOT_BILLING_MODE=stripe_test`,
   `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID` e
   `ZAPSPOT_BILLING_ADMIN_PASSWORD` com uma senha exclusiva de pelo menos 24 caracteres.
   Use a mesma origem para `PUBLIC_BASE_URL` e o callback OAuth. Configure
   `HUBSPOT_SITE_ONBOARDING_ENABLED=true`, `HUBSPOT_APP_ID` e a lista de portais autorizados.
4. Em `/checkout`, conecte o portal HubSpot de teste e complete o checkout com dados
   do sandbox. Confirme em `/conta` que o acesso só muda após a reconciliação por webhook.
   Reenvie o mesmo evento e confirme que a fatura continua aparecendo uma vez no total.
5. Conecte o número de teste da Meta e faça uma entrada que chegue ao Inbox e uma
   resposta com recibo de entrega. Confira a ativação em `/conta` e em
   `/admin/assinaturas`, usando o usuário `admin` e a senha configurada.
6. Simule renovação recusada. Confira o acesso durante o período já pago e o bloqueio
   após o vencimento no card, no Inbox e nos workflows. Pague a fatura no sandbox
   e confirme a reativação. Agende o cancelamento e confira que o direito de uso
   termina no vencimento. Para este piloto, aplique ajustes de fatura via notas de
   crédito para que o Stripe reflita o valor que sustenta o acesso.

Referências: [Checkout de assinatura](https://docs.stripe.com/api/checkout/sessions/create),
[webhooks do Stripe Billing](https://docs.stripe.com/billing/subscriptions/webhooks) e
[Portal do Cliente](https://docs.stripe.com/customer-management).


## Onboarding público em portal de teste

Use o perfil Gabriel do Chrome, um segundo portal HubSpot de teste e um
número Meta de teste separado do piloto. A demonstração local com fixtures
valida navegação e estado da interface. A homologação abaixo valida as APIs
e o tráfego real entre os serviços.

1. Aplique as migrações da branch no banco de homologação. Mantenha o
   manifesto privado e autorize explicitamente o segundo portal no HubSpot e
   em `HUBSPOT_SITE_ALLOWED_PORTALS`. Configure `HUBSPOT_OAUTH_API_VERSION=2026-09`
   e `HUBSPOT_CONVERSATIONS_API_VERSION=2026-09`. Para validar também o
   provisionamento automático, use `*` apenas no ambiente isolado depois de
   instalar o build do manifesto com os escopos condicionais da branch. A
   allowlist no app privado continua restringindo a concessão na HubSpot.
2. Configure o app de teste da Meta com os IDs do app e do Facebook Login
   for Business. Use HTTPS em um domínio autorizado. Confira o callback Meta
   de homologação e os webhooks exigidos. Use um administrador ou testador do
   app até a aprovação para clientes externos.
3. Entre pelo site, autorize a HubSpot e verifique o checklist. Em Stripe
   sandbox, confirme o redirecionamento para `/conta` antes do WhatsApp e a
   criação do job de propriedades independente do pagamento. Confira
   Contatos, Empresas, Negócios e a pasta quando os escopos de Files foram
   concedidos.
4. Conclua o Embedded Signup para o número separado, selecione o Inbox e
   confirme que repetir a conexão preserva a mesma conta de canal. Envie uma
   mensagem de teste pelo WhatsApp, confirme que ela aparece só no portal
   novo e responda pelo Inbox até o recibo `delivered`.
5. Adicione o card aos layouts e confira sua abertura. Confira que as
   definições das ações aparecem no editor de workflows. A execução dos
   workflows continua condicionada ao portal configurado para o piloto.
6. Desinstale o app no segundo portal após o aceite e provoque o refresh.
   Confira a suspensão. Reinstale e confirme o mesmo tenant ativo. Revalide
   o piloto sem alterar seu número, Inbox ou callback.

A distribuição `marketplace` depende da revisão do Boni, do AUP e das URLs
reais de suporte. Publique somente após confirmar os pré-requisitos de HubSpot
e Meta. Registre em `docs/status.md` a evidência local, as chamadas isoladas e o
resultado ponta a ponta.
