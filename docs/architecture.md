# ZapSpot — Arquitetura

## Confiabilidade e sincronização do piloto

Investigação de 2026-12-04. A arquitetura abaixo é uma proposta para o
piloto. A auditoria leu configuração, DNS, rotas HTTP, Postgres e os
callbacks registrados nos provedores. A implantação de 2026-12-04 adotou
a Vercel e o Neon já disponíveis para o piloto.

### Incidentes e risco atual

| Sintoma | Evidência | Prevenção |
| --- | --- | --- |
| O card perdeu o histórico | O endereço do Quick Tunnel expirou e retornou NXDOMAIN. O Fastify local respondia 200. | Hospedar a operação em uma origem HTTPS própria, estável e independente do Mac. |
| O card voltou e a mensagem nova continuou ausente | A configuração efetiva da Meta para o número de teste ainda tinha um override expirado. A mensagem anterior ficou fora do Postgres. Após corrigir o override, uma nova mensagem chegou ao card. | Conferir por leitura os callbacks nos três níveis da Meta e testar uma entrada real. O número tem precedência sobre a WABA e o app. |
| O registro tinha mais mensagens que o Inbox Comercial | O espelho por contato excluía templates. A base do piloto também estava uma migration atrás do código de voz. A correção do filtro e a atualização do worker recuperaram o template pendente. A API confirmou o template e a entrada de texto no mesmo thread. | Mesmo artefato para API e worker, migration antes do deploy, teste do filtro por contato, verificação por ID de mensagem e thread e alerta de atraso do espelho. |
| A republicação falhou mesmo depois de validar o projeto | O deploy nº 55 rejeitou o escopo legado `files`. O deploy nº 56 passou com `files.write` opcional. | Validar, implantar na HubSpot de teste, conferir os escopos concedidos e executar o smoke antes de aceitar um release. |
| O card pode receber, mas responder pelo Inbox pode falhar | Durante a auditoria, o GET da Custom Channels API confirmou que o `webhookUrl` do canal de teste apontava para um domínio sem DNS. Após a migração, a leitura confirmou a origem estável. | Atualizar o callback do canal existente, confirmar por leitura e validar uma resposta do Inbox até o recibo da Meta. |
| Workflows e Inbox web ainda têm rotas pendentes | Os hosts dos dois manifestos de workflow falharam no DNS. O túnel atual e o piloto Vercel retornaram 200 em `/health` e 404 em `/inbox` e `/api/inbox/session`. O runtime local estava com o Inbox web desabilitado. O novo deploy encaminha as rotas e assets ao Fastify e o build nº 58 usa a origem estável nas ações. | Validar rotas e flags por superfície. Planejar configuração dos usuários do Inbox web e o roteamento no deploy escolhido. |

Os overrides do número e da WABA da Meta apontam para a origem estável,
confirmados por leitura. O callback padrão do app ainda usa o endereço
anterior e afeta campos que seguem a configuração padrão.
[Precedência dos callbacks na Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/override).
[Configuração do canal na HubSpot](https://developers.hubspot.com/docs/api-reference/latest/conversations/custom-channels/guide).

A versão publicada atualiza o card com o histórico expandido e revalida
a lista visível do Inbox web. As telas preservam contexto e rascunho. Em
falha transitória, mantêm a última leitura autorizada com aviso de
atualização pendente. Perda de autorização remove o conteúdo da tela.

### Hospedagem recomendada

| Opção | Onde se encaixa |
| --- | --- |
| **Render com serviços persistentes** | Proposta para o piloto integrado. Um Web Service com Fastify serve o Inbox web e recebe chamadas em domínio próprio. Um Background Worker com pg-boss usa a mesma imagem e a mesma base gerenciada em rede privada. Usar Postgres com recuperação pontual e testar a restauração. O site de marketing pode continuar na Vercel. |
| **Vercel Services + Daemon + Neon** | Menor mudança de infraestrutura inicial. A implantação existente demonstrou fila e recuperação com adapters fake. O Daemon está em beta e roda em deployments Production. Antes do corte, corrigir rewrites do Inbox, conferir planos e repetir com o portal e o número de teste, incluindo mídia. |
| **Cloudflare Tunnel nomeado** | Ponte para um teste controlado. O hostname fica estável, mas o computador, a conexão de internet, o Postgres e o worker locais continuam no caminho crítico. |

[Workers do Render](https://render.com/docs/background-workers) ·
[Recuperação do Render Postgres](https://render.com/docs/postgresql-backups) ·
[Vercel Daemons](https://vercel.com/docs/daemons) ·
[Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/get-started/).

### VPS com Dokploy

A inspeção via SSH em 2026-12-04 confirmou 1 vCPU, 3,8 GiB de RAM,
cerca de 2,8 GiB disponíveis, swap sem uso e 36 GiB livres. A VPS pode
hospedar API e worker do piloto com o Neon separado. A capacidade deve
ser reavaliada quando os demais serviços entrarem no mesmo host. Compilar
a imagem fora da VPS e publicar a mesma versão para os dois serviços.
O Postgres gerenciado mantém os dados independentes do disco da VPS.

O `compose.dokploy.yml` prepara duas instâncias com verificações distintas.
O Traefik publica via HTTPS somente a API na porta interna 3000. Usar um
subdomínio próprio do ZapSpot, autorizado no DNS, separado do painel do
Dokploy e dos outros projetos. Antes do corte, verificar a restauração
do backup, o consumo da fila e o comportamento de mídia e FFmpeg. Manter
uma origem e um worker ativos para o piloto durante a migração. A VPS foi
usada nesta sessão para sondar externamente o deploy da Vercel.
[Compose no Dokploy](https://docs.dokploy.com/docs/core/docker-compose).
[Domínios no Dokploy](https://docs.dokploy.com/docs/core/domains).

### Como manter as telas sincronizadas

- Usar o Postgres como fonte do histórico do ZapSpot. Card e Inbox web leem
  a mesma mensagem por tenant, canal e contato. O Inbox Comercial é uma
  projeção confirmada pelos IDs de mensagem e conversa devolvidos pela
  HubSpot. A HubSpot continua dona da atribuição e do estado nativo do
  atendimento. A janela do WhatsApp e os recibos vêm da Meta.
- Responder 200 ao webhook depois de registrar o evento e enfileirá-lo na
  mesma transação. Preservar as unicidades por identificador do provedor
  e a chave de espelhamento por mensagem. A sincronização é eventual e
  a saúde depende também dos provedores externos.
- Distinguir falha temporária, falha terminal e resultado incerto. Atrasos
  recebem novas tentativas limitadas com backoff. Resultado incerto
  exige consultar IDs, recibos ou histórico antes de repetir uma ação.
  Reprocessar uma publicação no Inbox somente pela API da HubSpot. Um
  envio cujo aceite pela Meta é incerto exige reconciliação antes de um
  novo envio. A Meta tenta entregar webhooks por até sete dias em caso
  de erro, com possibilidade de duplicatas. Esse prazo não comprova
  recuperação de um evento ausente após troca de URL.
  [Retentativas da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview#webhook-delivery-failure).
  [Idempotência de publicação da HubSpot](https://developers.hubspot.com/docs/api-reference/latest/conversations/custom-channels/guide#message-schema).
- Definir a cobertura. Texto e modelos novos formam o primeiro aceite.
  Voz de saída com arquivo privado precisa de prova na conta de teste.
  Foto, PDF e áudio recebido, histórico anterior e ações de atribuição ou
  fechamento entre telas são trabalhos separados. Indicar pendência,
  falha e tipos que aparecem apenas no histórico do ZapSpot.
- Monitorar de fora do ambiente o HTTPS, a prontidão da API, as versões
  aplicadas no banco, o heartbeat do worker, a idade do evento mais
  antigo, os erros por destino e o tempo até o espelhamento. `/health`
  atual é somente sinal de processo vivo. Adotar primeiro uma meta
  proposta de 95% das mensagens de texto e modelos elegíveis visíveis
  em até 30 segundos com provedores saudáveis. Alertar após dois minutos
  de fila, ausência de heartbeat ou divergência de callback. Logs e
  métricas usam IDs e códigos de erro com acesso restrito, sem conteúdo
  de mensagem, tokens ou URLs com segredos.

### Ordem de implantação e aceite

1. Usar repositório versionado e uma imagem por release. Subir API, worker e
   banco gerenciado em ambiente de teste. Aplicar migrations compatíveis
   antes de liberar tráfego. Conferir versão, schema, fila e restauração de
   backup. Se preservar o histórico do piloto, migrar registros, anexos e
   referências do canal. Transferir a chave de criptografia pelo gerenciador
   de segredos ou reautorizar as conexões. Manter credenciais e dados
   isolados por ambiente.
2. Preparar a origem única em configuração de release. Gerar ou validar a
   origem do card, URLs permitidas, OAuth, ações e opções de workflow,
   callback da HubSpot e callbacks da Meta. Inventariar o canal e a conta do
   Inbox existentes. Confirmar a configuração cadastrada nos provedores
   depois do corte. Se houver sobreposição de receptores, usar a mesma
   persistência e manter deduplicação. Evitar duas bases operacionais.
3. Validar texto recebido, resposta pelo Inbox Comercial, saída pelo card
   e pelo Inbox web, template e os dois workflows no portal e número de
   teste. Conferir o mesmo thread quando aplicável, recibo da Meta e uma
   única entrega. Abrir o card expandido e a lista do Inbox web durante
   um envio para verificar o comportamento sem recarga manual.
4. Parar e religar o worker durante um teste. Conferir evento persistido,
   alerta, retomada e deduplicação. Testar falha de DNS, erro transitório
   de API e escopo insuficiente. Manter rollback do código e das rotas
   pela mesma origem estável. Revisar cobertura de mídia e migração
   seletiva do histórico só depois do aceite de texto e modelos.

## Fase 3 — adapters reais, sem disparo automático (2026-10-12)

Implementa as chamadas reais à Graph API da Meta e à API da HubSpot — atrás das mesmas portas
já usadas pelos fakes desde a Fase 1/2 — mas **nada dispara sozinho**: os workers continuam
usando os fakes por padrão (`META_CLIENT_MODE=fake`, `HUBSPOT_CLIENT_MODE=fake`), e os únicos
jeitos de uma chamada real acontecer são (a) alguém mudar essas duas env vars para `real` de
propósito, ou (b) rodar um script em `scripts/smoke/` manualmente. 106 testes verdes com
Postgres real, 89 sem ele (todos os novos clients reais são testados contra um servidor HTTP
Fastify local fazendo de conta de API da Meta/HubSpot — nenhum deles precisa de rede real).

### O que existe

- **`RealMetaClient`** (`adapters/meta/real-meta-client.ts`) — implementa a porta `MetaClient`
  (`sendTextMessage`, e o novo `getPhoneNumber` para validar conectividade/credenciais antes
  de tentar enviar por um número).
- **`RealHubSpotClient`** (`adapters/hubspot/real-hubspot-client.ts`) — implementa a porta
  `HubSpotClient` (`publishInboundMessage`, `findOrCreateContactByPhone`). As duas portas agora
  recebem `tenantId`, que não existia antes — precisava para o `RealHubSpotClient` saber de
  qual tenant pegar o token OAuth (os fakes recebem e ignoram).
- **`HubSpotChannelAdmin`** (`adapters/hubspot/hubspot-channel-admin.ts`) — `registerChannel`
  e `connectChannelAccount`. **Deliberadamente fora da porta `HubSpotClient`**: são chamadas de
  setup/provisionamento (rodadas uma vez, por um humano), não parte do fluxo de mensagens que
  os workers processam — misturar as duas coisas na mesma interface violaria responsabilidade
  única sem ganhar nada.
- **`HubSpotOAuthClient`** (`adapters/hubspot/hubspot-oauth-client.ts`) — troca de código por
  tokens e refresh, ambos contra `/oauth/v1/token`.
- **`PostgresHubSpotTokenStore`** (`adapters/db/postgres-hubspot-token-store.ts`) — porta nova
  `HubSpotTokenStore.getValidAccessToken(tenantId)`: lê `hubspot_oauth_tokens`, descriptografa
  (AES-256-GCM, `crypto/aes-gcm.ts`, já existia desde a Fase 1), e se estiver expirado (ou a
  <60s de expirar) chama `HubSpotOAuthClient.refreshAccessToken` e grava de volta já
  criptografado. Nunca retorna nem loga o token em texto puro fora do retorno da própria
  função.
- **`boss.work()` ligado em `index.ts`**, com `{ batchSize: 1 }` nos dois tópicos — ver Fase 2
  correções item 4 para a justificativa. A escolha fake/real de cada cliente é decidida uma
  vez, na inicialização, por `META_CLIENT_MODE`/`HUBSPOT_CLIENT_MODE` (default `"fake"` nos
  dois — testado explicitamente em `env.test.ts`, "never silently real").
- **`scripts/smoke/`** — três scripts, um por passo pedido, só para rodar manualmente (nunca
  por teste/CI, ver `scripts/smoke/README.md`): `register-channel.ts`, `send-text-via-meta.ts`,
  `publish-inbound-message.ts`. Confirmei que os três falham rápido e sem nenhuma chamada de
  rede quando uma env var obrigatória falta (testei isso agora, sem `.env`: cada um parou na
  primeira variável faltante).

### O que NÃO foi feito nesta fase (decisões de escopo, não esquecimento)

- **Sem rotas HTTP de OAuth (`/oauth/install`, `/oauth/callback`) no Fastify.** O pedido
  agrupava "OAuth install/refresh" como parte do que o `RealHubSpotClient` precisa — implementei
  a lógica (troca de código, refresh, armazenamento criptografado), mas não o fluxo HTTP de
  redirect com o navegador, porque nenhum dos 3 scripts de smoke test pede isso. Pegar o
  primeiro `code` ainda é manual (visitar a URL de autorização da HubSpot à mão, copiar o
  `code` do redirect) — documentado em `scripts/smoke/README.md`. Essas rotas ficam para uma
  fase que de fato precise do fluxo de instalação ponta a ponta.
- **Token da Meta injetado uma vez no boot (`META_ACCESS_TOKEN`), não resolvido por tenant em
  tempo real.** Condizente com a realidade atual (uma WABA, um tenant) e com o fato de que
  tokens de system user da Meta normalmente não expiram como os da HubSpot (não têm o mesmo
  fluxo de refresh) — não há o equivalente a um `MetaTokenStore`. Se/quando isso virar
  multi-tenant de verdade, essa resolução precisa se mover para dentro do `RealMetaClient`
  (buscando o token certo por `phone_number_id`), mas a porta `MetaClient` não muda.
- **Nenhuma chamada real foi feita durante o desenvolvimento.** Todos os testes usam um
  servidor Fastify local; os 3 scripts de smoke test foram só até o ponto de falhar por falta
  de env var, nunca além disso.

### Por endpoint: o que está confirmado na doc vs. o que é suposição

| Chamada | Confirmado | Suposição / não confirmado |
|---|---|---|
| Meta `POST /{phone_number_id}/messages` (texto) | Método, URL, headers, corpo (`messaging_product`, `recipient_type`, `to`, `type`, `text.body`) e corpo de resposta (`messages[0].id`) — todos com exemplo literal na doc. | — |
| Meta `GET /{phone_number_id}` | O caminho existe ("Alternatively, you can get the status by calling a phone number's ID"). | Os nomes de campo da resposta (`verified_name`, `display_phone_number`, `quality_rating`, `id`) vêm do endpoint de LISTAGEM (`GET /{WABA_ID}/phone_numbers`), que tem exemplo documentado — não achei um exemplo de resposta para o lookup por um único id. Mesmo formato de objeto, mas não testado contra o endpoint singular de verdade. |
| HubSpot `POST /oauth/v1/token` (`authorization_code` e `refresh_token`) | Método, URL, `Content-Type: application/x-www-form-urlencoded`, campos do corpo dos dois grants, campos da resposta (`access_token`, `refresh_token`, `expires_in`, snake_case). | Se a resposta do `refresh_token` grant também devolve um `refresh_token` novo, ou sempre o mesmo — a doc só mostra exemplo de resposta para o `authorization_code` grant. Tratado defensivamente: usamos o novo se vier, senão mantemos o antigo. |
| HubSpot `POST /conversations/custom-channels/{version}` (registrar canal) | Autenticação por `?hapikey={key}&appId={appId}`, **não** Bearer — citação literal da doc. Campos do corpo (`name`, `webhookUrl`, `capabilities.*`). | Corpo da resposta inteiro — a doc não documenta nenhuma resposta para nenhum endpoint de custom channels. Extrair `channelId` de `data.id` era um palpite (convenção comum da HubSpot). **Confirmado na prática em 2026-10-12** (`register-channel.ts` recebeu `channelId` via `data.id`). O hapikey precisa ser da MESMA conta de desenvolvedor dona do `appId`, senão retorna 400 "app ID ... must match the developer portal ID". |
| HubSpot `POST .../{channelId}/channel-accounts` (conectar conta) | Usa "this OAuth access token" (palavras da própria doc) — não hapikey. Campos do corpo (`inboxId`, `name`, `deliveryIdentifier`). | Formato exato do header (`Authorization: Bearer`) não é dito explicitamente nessa página — inferido da convenção universal da HubSpot usada em todo o resto da API. Corpo de resposta: `data.id` **confirmado na prática em 2026-10-12** (Bearer funcionou, `channelAccountId` veio em `data.id`). |
| HubSpot `POST .../{channelId}/messages` (publicar inbound) | Endpoint, `messageDirection: "INCOMING"`, `channelAccountId`, `integrationIdempotencyId`, `text` — tudo com citação literal da Fase 0. A doc escreve o campo do remetente como `senders[].deliverIdentifier`, mas **a API real rejeita esse nome** (400 "required fields were not set: [deliveryIdentifier]", 2026-10-12). O nome correto é `deliveryIdentifier`, já corrigido no `real-hubspot-client.ts`. Para `HS_PHONE_NUMBER` o valor precisa estar em E.164 **com `+`**: sem ele vem 400 "Invalid delivery identifier on sender". | `hubspotMessageId` via `data.id` **confirmado na prática em 2026-10-12** (a resposta trouxe `id`). O resto do corpo de resposta continua sem documentação. |
| HubSpot `POST /crm/objects/{version}/contacts/search` | Endpoint, versão atual (`2026-09`), formato de `filterGroups`/`filters`/`operator` — confirmado com exemplo literal (ainda que com `annualrevenue`, não `phone`). | Que a propriedade de telefone se chama exatamente `phone` é convenção padrão da HubSpot, não verificado contra uma conta específica (o nome interno pode ser customizado por portal). |
| HubSpot `POST /crm/objects/{version}/contacts` (criar) | Endpoint, versão atual, corpo com wrapper `properties: {...}` — confirmado com exemplo literal. | Corpo de resposta: a doc mostra o formato de LISTAGEM (`id`, `properties`, `createdAt`, `updatedAt`, `archived`), não um exemplo de resposta específico para criação — assumido como o mesmo formato (é o padrão universal dos objetos CRM da HubSpot), não confirmado isoladamente. |

## Fase 2 — fluxo de texto (aprovada com correções obrigatórias em 2026-10-12)

Implementa o fluxo de texto nas duas direções: **Meta → HubSpot** (inbound) e
**HubSpot → Meta** (outbound), consumindo os jobs que a Fase 1 já enfileira. Só adapters
fake/em memória; nenhuma API real chamada. 82 testes verdes com Postgres real
(`TEST_DATABASE_URL=...`), 68 + 14 pulados sem ele.

**Escopo desta fase (recorte deliberado):**
- Só mensagens de **texto** e só identificador de entrega **`HS_PHONE_NUMBER`** (telefone) nos
  dois sentidos. O caminho por `CHANNEL_SPECIFIC_OPAQUE_ID` (BSUID, número oculto) exige criar
  o contato na HubSpot antecipadamente de um jeito diferente (confirmado no guia da API, seção
  (c)) e fica para uma fase seguinte — os workers já ignoram de forma segura (sem erro) tudo
  que não for texto+telefone (mídia, interativo, BSUID, status, eventos de ciclo de vida do
  canal), deixando esses casos "pendentes" para quando as fases correspondentes chegarem.
- Status de entrega (sent/delivered/read/played/failed) continuam só gravados em
  `webhook_events_meta`, sem refletir em `messages` ainda — isso é a fase "status" do plano
  original.

**O que existe:**
- `domain/phone.ts` — `metaDigitsToE164` (o `from` da Meta vem só em dígitos) e
  `brazilianPhoneCandidates` (a decisão do 9º dígito da seção "Fase 1 — correções", item 10,
  finalmente usada: ao resolver/criar contato por telefone `+55`, tenta as duas formas antes de
  criar um novo).
- Novas portas + adapters Postgres/em memória: `ChannelRoutingDirectory` (junta
  `channel_accounts`+`custom_channels`+`meta_waba_connections` — dado um `phone_number_id` ou
  um `hubspotChannelAccountId`, devolve tudo que um worker precisa para mover a mensagem),
  `ContactRepository` (`contacts_map`, busca por qualquer uma das variantes de telefone),
  `ConversationRepository` (`conversations` — abre a janela de 24h a cada inbound, igual ao
  `last_inbound_at`/`window_open_until` desenhados na correção de Fase 1), `MessageRepository`
  (`messages`, no padrão claim-então-mark — ver "Fase 2 — correções", itens 1/2).
- `HubSpotClient` ganhou `findOrCreateContactByPhone` — resolve/cria o contato por telefone
  antes de publicar ou de computar a janela. Implementação real ainda não existe (igual
  `publishInboundMessage`/`sendTextMessage` na Fase 1); só a fake, usada nos testes.
- `application/process-inbound-text-message.ts`: resolve o roteamento pelo `phone_number_id`
  → resolve/cria o contato → **reivindica (`claim`) a linha de `messages` por
  `(tenant_id, wamid)` antes de publicar** → publica na HubSpot
  (`senderDeliveryIdentifier: HS_PHONE_NUMBER`) → marca a linha `delivered` → abre a janela de
  24h em `conversations` usando o `timestamp` da própria Meta, não o horário em que processamos
  o job (ver "Fase 2 — correções", itens 2 e 6).
- `application/process-outbound-text-message.ts`: resolve o roteamento pelo
  `channelAccountId` do payload → resolve/cria o contato pelo telefone do destinatário →
  **reivindica a linha de `messages` por `(channel_account_id, integration_idempotency_id)`
  antes de chamar a Meta** → se a reivindicação já estiver `sent`, retorna sem enviar de novo
  → senão checa se a janela está aberta; **se estiver fechada, não chama a Meta** — marca a
  mensagem como `failed` com `reason: "window_closed"` em vez de tentar enviar texto livre fora
  da janela (regra confirmada na doc da Meta, seção (c)). Se aberta, chama
  `MetaClient.sendTextMessage` e marca a mensagem `sent` (ver "Fase 2 — correções", item 1).
- `workers/meta-inbound-worker.ts` e `workers/hubspot-channel-worker.ts`: a camada fina que lê
  o `job.data` da fila (pg-boss `work()` recebe um lote — `(jobs: {data}[]) => Promise<void>`)
  e decide se chama o processor acima ou ignora (status, mídia, BSUID, `CHANNEL_ACCOUNT_*`).
  Testados com fakes, inclusive o caso de lote com mais de um job.

**Ainda não ligado a `index.ts`:** os workers existem e são testados isoladamente, mas
`boss.work(topic, handler)` ainda não é chamado em `index.ts` — isso exigiria decidir qual
`HubSpotClient`/`MetaClient` o processo real usa, e essa decisão (implementação real vs. fake)
só faz sentido na fase em que chamadas reais entrarem. Mesmo padrão já usado na Fase 1 (as
portas e fakes existiam desde então, também sem wiring em `index.ts`).

**Validado contra Postgres real** (mesmo procedimento da correção de Fase 1: instância
descartável via Homebrew, migration aplicada, testes rodados, tudo removido depois):
`test/integration/repositories.postgres.test.ts` cobre os joins do `ChannelRoutingDirectory`,
a busca por múltiplos candidatos de telefone (`= any($2::text[])`) e o truque de upsert com
`RETURNING` em `conversations` (`on conflict ... do update set ... = excluded. ...`, só para
forçar o retorno da linha existente). Isso pegou um bug de teste (não de produto): a ordem de
limpeza no `afterAll` tentava apagar `custom_channels` antes do tenant, e
`messages.channel_account_id` tem `on delete restrict` — tive que inverter a ordem (tenant
primeiro, que cascateia `channel_accounts`/`messages`; `custom_channels` depois, por ser
global).

## Fase 2 — correções obrigatórias de 2026-10-12 (antes da Fase 3)

A primeira versão da Fase 2 publicava na HubSpot/Meta e só DEPOIS gravava a mensagem — ou
seja, se o processo caísse entre a chamada externa e o INSERT, um retry do mesmo job
reenviaria/republicaria a mensagem (a fila é "pelo menos uma vez", não "exatamente uma vez").
As correções abaixo resolvem isso invertendo a ordem: reivindicar a linha ANTES da chamada
externa, não depois.

### 1. Outbound: claim antes de chamar a Meta; "buraco residual" documentado

`MessageRepository.claimOutbound(...)` faz
`insert ... on conflict (channel_account_id, integration_idempotency_id) do update ... returning
id, status, wamid` — ou cria a linha (`status: "queued"`) ou devolve a linha que já existe de
uma tentativa anterior. `processOutboundTextMessage` olha esse `status` **antes** de chamar
`MetaClient.sendTextMessage`:
- `"sent"` → retorna na hora, nunca chama a Meta de novo (é o caso que o teste "não pode
  reenviar depois do envio" cobre).
- `"queued"` ou `"failed"` → segue para checar a janela e (re)enviar.

Só depois do envio é que `markOutboundSent(id, wamid)` grava o `wamid` e muda o status para
`sent`. **Buraco residual, aceito e documentado, não resolvido:** se o processo cair exatamente
entre a Meta aceitar a mensagem e esse UPDATE comitar, a linha fica presa em `"queued"` — um
retry nesse estado específico VAI chamar a Meta de novo, reenviando de fato. Não há como evitar
isso sem um identificador de idempotência que a própria Cloud API aceite no envio (não
confirmado que exista — ver seção (d)), então a mitigação por ora é só reduzir a probabilidade
(processar rápido, sem trabalho pesado entre o envio e o mark) e aceitar que, numa falha nesse
intervalo específico, pode haver mensagem duplicada no WhatsApp do contato.

### 2. Inbound: claim antes de publicar na HubSpot, mesmo padrão

`MessageRepository.claimInbound(...)` faz o mesmo com `on conflict (tenant_id, wamid) where
wamid is not null`. `processInboundTextMessage` só chama `HubSpotClient.publishInboundMessage`
se o claim não estiver `"delivered"` ainda; se estiver, retorna
`{ alreadyProcessed: true }` sem publicar de novo. Mesmo buraco residual do item 1, espelhado:
crash entre a HubSpot aceitar a mensagem e `markInboundDelivered` comitar deixa a linha em
`"queued"`, e um retry nesse estado republicaria. Aceito pelo mesmo motivo.

### 3. `ContactRepository.upsert` — de fato atômico, não só "find depois create"

A versão anterior fazia `findByAnyPhone` (select) e, se não achasse, `create` (insert simples)
— um TOCTOU clássico: duas mensagens concorrentes do mesmo número podiam ambas ver "não existe"
e ambas tentar criar, batendo na unique constraint ou (pior, se não houvesse constraint
nenhuma) criando dois contatos pro mesmo número. Trocado por `upsert`, que faz
`insert ... on conflict (tenant_id, phone_e164) where phone_e164 is not null do update set
phone_e164 = excluded.phone_e164 returning *` — quem perde a corrida recebe de volta a MESMA
linha que o vencedor criou, com o `hubspotContactId` do vencedor (o do perdedor é descartado).
`findByAnyPhone` continua existindo, mas só como atalho de leitura para pular a chamada à
HubSpot quando o contato já é conhecido — a garantia de unicidade vem inteiramente do
`upsert`, não do atalho. Testado com `Promise.all` de duas inserções genuinamente concorrentes
contra Postgres real (duas conexões reais do pool, não só duas Promises no mesmo event loop) —
ver `test/integration/repositories.postgres.test.ts`.

### 4. Erro isolado por job; recomendação de `batchSize: 1` ao ligar o `boss.work()`

Os workers (`createMetaInboundWorker`/`createHubSpotChannelWorker`) agora envolvem cada job do
lote em try/catch individualmente: um job que falha não impede os outros do mesmo lote de
serem processados. Erros acumulados são relançados ao final como um `AggregateError`, para que
o pg-boss (quando o `boss.work()` for de fato ligado — ainda não é, ver seção anterior) saiba
que houve falha e aplique sua política de retry. **Recomendação registrada para quando isso for
ligado:** usar `{ batchSize: 1 }`. Como as reivindicações dos itens 1-3 tornam reprocessar um
job já concluído seguro (idempotente), dar retry no lote inteiro não corrompe nada mesmo com
`batchSize` maior — mas `batchSize: 1` dá o rastreamento de retry/backoff do próprio pg-boss por
mensagem individual, em vez de misturar mensagens não relacionadas no mesmo lote.

### 5. `webhook_events_meta`/`webhook_events_hubspot`: processed/error, e itens fora de escopo

Nenhum worker nunca chamava os updates que mudam `status` de `pending` para `processed`/`error`
— ou seja, a varredura de pendentes da Fase 1 (`findStalePendingMetaEvents`/
`findStalePendingHubSpotEvents`) encontraria TODO evento, para sempre, como "travado". Corrigido
com `WebhookEventStore.markMetaEventProcessed/Error` e os equivalentes para HubSpot, chamados
pelos workers depois de cada job. **Decisão sobre itens fora de escopo** (status de entrega,
mídia, BSUID, `CHANNEL_ACCOUNT_*`): marcados como `processed`, não deixados em `pending` nem
numa categoria própria — da perspectiva do pipeline, "decidimos não agir nisso ainda" é um
resultado concluído, não uma pendência real, e por isso não deve acionar a varredura. Essa
decisão usa o enum existente (`pending|processed|error`) sem precisar de uma nova migration.

### 6. Janela de 24h aberta com o timestamp da Meta, não o do processamento

`meta-inbound-worker.ts` agora lê `message.timestamp` (segundos Unix, como a Meta envia) e
converte para `Date` antes de chamar `processInboundTextMessage` — era `new Date()` no
momento do processamento, o que abriria a janela tarde demais se a fila estivesse atrasada.
Testado explicitamente (`"opens the 24h window using Meta's own message timestamp, not
wall-clock time"`).

### 7. Retry depois de "delivered" ainda abre/estende a janela; GREATEST contra mensagem fora de ordem

Bug encontrado na revisão: quando `claimInbound` já retornava `status: "delivered"` (retry
depois de um crash que aconteceu DEPOIS de publicar na HubSpot mas ANTES de abrir a janela),
`processInboundTextMessage` retornava cedo demais e nunca chegava a abrir a janela — um
segundo crash bem posicionado deixaria a janela permanentemente fechada para uma mensagem que
na verdade foi entregue com sucesso. Corrigido: a publicação na HubSpot só é pulada quando já
`"delivered"`, mas abrir/estender a janela roda sempre, nos dois casos.

Isso por si só criaria um problema novo — processar uma mensagem antiga depois de uma mais
recente (fora de ordem, comum com retries e filas) poderia RETROCEDER a janela. Resolvido com
`GREATEST`: `recordInboundOpensWindow` em ambos os adapters (Postgres: `greatest(window_open_until,
$novo_valor)`, que o Postgres já trata ignorando NULL; em memória: só troca se o novo valor for
mais recente) nunca move `window_open_until` nem `last_inbound_at` para trás. Dois testes novos
cobrem isso: retry depois de "delivered" ainda abre a janela certa; uma mensagem mais antiga
processada depois de uma mais nova não encurta a janela.

### 8. Comentário no schema: "delivered" significa coisas diferentes para inbound e outbound

`comment on column messages.status` (SQL de verdade, visível via `\d+ messages` no psql ou
`information_schema`) documenta explicitamente que o mesmo valor `status` tem significado
diferente dependendo de `direction`: para inbound, `"delivered"` = publicamos na HubSpot (não
existe recibo de entrega do WhatsApp para uma mensagem que RECEBEMOS); para outbound,
`"sent"` = a Cloud API aceitou o envio, e `"delivered"/"read"/"played"` (ainda não usados por
nenhum worker nesta fase) vão significar confirmação da Meta de entrega/leitura/reprodução
para o cliente final, quando a reflexão de status for implementada.

### Decisão pendente: como refletir "failed por janela fechada" na inbox da HubSpot

Registrando explicitamente (pedido do Boni, ainda sem resposta): quando `processOutboundTextMessage`
marca uma mensagem como `failed` (`reason: "window_closed"`), isso hoje só existe na nossa
tabela `messages` — nada é enviado de volta à HubSpot para mostrar ao agente que aquela
mensagem não saiu. A doc do custom channel não documenta nenhum endpoint para atualizar o
status de uma mensagem já publicada (mesma lacuna do item d.1 da Fase 0/1). Opções a avaliar
numa fase futura, nenhuma confirmada ainda:
- Publicar uma mensagem de sistema (inbound, visível na mesma thread) explicando a falha —
  funciona com a API já confirmada, mas é meio gambiarra (aparece como se tivesse vindo do
  contato).
- Procurar, na prática (testando com o número de teste), se existe algum jeito de a HubSpot
  mostrar falha de entrega para mensagens de canal customizado sem um endpoint de update
  explícito (ex.: algum timeout nativo do inbox).
- Não fazer nada na UI da HubSpot por ora, e expor isso só via relatório/propriedade de
  contato — mais simples, mas o agente não vê a falha no fluxo natural da conversa.

## Fase 1 — entregue em 2026-10-12, corrigida em 2026-10-12 (duas rodadas), **aprovada**

Scaffold do `server/` (Fastify 5 + TS estrito + Postgres + pg-boss) e do `hubspot-project/`
(apenas `hsproject.json` + `app-hsmeta.json`; `workflow-actions/` entra numa fase seguinte).
Sem chamada a API real da Meta ou da HubSpot — só adapters fake, fixtures de payload e
testes (41 testes verdes + 5 testes contra Postgres real, puláveis sem banco: `npm test`
roda 41, `TEST_DATABASE_URL=... npm test` roda os 46).

**O que existe (já com todas as correções aplicadas):**
- `GET/POST /webhooks/meta` com verificação `X-Hub-Signature-256` (HMAC-SHA256, testada com
  fixture), handshake de verificação (`hub.mode`/`hub.verify_token`/`hub.challenge`), e
  processamento em lote (todo `entry[]`/`changes[]`/`messages[]`/`statuses[]`, não só o
  primeiro item).
- `POST /webhooks/hubspot-channel/:appWebhookSecret` — protegida por UM segredo do app em env
  (comparação em tempo constante), não mais por tenant. Tenant resolvido pelo `portalId` do
  payload. Validação de assinatura v3 corrigida para usar a URL completa, montada a partir de
  `PUBLIC_BASE_URL` (env) — nunca de `request.protocol`/`request.hostname`, que são
  spoofáveis via `X-Forwarded-*` numa conexão não confiável. Ainda **desligada por padrão**
  (`HUBSPOT_CHANNEL_SIGNATURE_VALIDATION_ENABLED=false`) porque o esquema não está confirmado
  para essa rota especificamente (item d.1); quando desligada, `signature_valid` é gravado
  como `null` (não checado), nunca `true`.
- Migration inicial (`server/migrations/..._initial-schema.cjs` — renomeada de `.js` para
  `.cjs`: com `"type": "module"` no `package.json`, node-pg-migrate não conseguia carregar um
  arquivo `exports.up = ...` com extensão `.js`; isso só apareceu ao rodar a migration de
  verdade, ver abaixo) com o schema corrigido da seção (b): `custom_channels` global,
  `conversations` separada de `contacts_map`, unicidade por item nos eventos (com
  `ON CONFLICT ... DO NOTHING`, não só um índice único que rejeitaria a requisição toda),
  índices de varredura, `webhook_events_hubspot.signature_valid` nullable.
- **Migration validada contra Postgres real** (16, mesma versão do `docker-compose.yml`):
  aplicada com sucesso numa instância descartável criada só para este teste (Homebrew,
  removida depois — nada ficou instalado). Resolveu o item "não verificado" da rodada
  anterior E pegou o bug da extensão `.js`/`.cjs` que só um `migrate up` de verdade revelava.
- Fila `pg-boss` com os tópicos `meta-inbound-event` e `hubspot-channel-event`. Gravação do
  evento + enfileiramento são atômicos (mesma transação Postgres via `UnitOfWork`/`pg-boss
  send(..., { db })`). Em caso de duplicata (Meta reentrega por até 7 dias se a resposta não
  for 200; HubSpot também pode reentregar), o insert do evento é um no-op (`ON CONFLICT DO
  NOTHING`) e a rota **não enfileira um segundo job** — testado com fixture repetida
  (in-memory) e, para o `ON CONFLICT` em si, contra Postgres real. Sem workers de
  processamento ainda — isso é Fase 2.
- Portas `MetaClient`/`HubSpotClient` + implementações fake, e portas equivalentes para o
  event store, tenant directory e `meta_waba_connections` (Postgres real + em memória para os
  testes rápidos).
- Criptografia AES-256-GCM (`crypto/aes-gcm.ts`) para os tokens, com round-trip testado.
- Logger pino com redação de `token`, `secret`, `signature` e headers de assinatura; a rota do
  custom channel roda com `logLevel: "silent"` para nunca logar a URL (que carrega o segredo).
- `.env.example` com todas as variáveis, incluindo `PUBLIC_BASE_URL`, as versões de API e a
  feature flag.

**Como rodar o teste contra Postgres real:** `docker compose up -d` (raiz do repo), depois
`npm run migrate:up -w server`, depois
`TEST_DATABASE_URL=postgres://zapspot:zapspot@localhost:5432/zapspot npm test -w server` (ou
`npm run test:db -w server` para só a suíte de Postgres). Sem `TEST_DATABASE_URL`, essa suíte
é pulada, não falha.

**Decisão de segurança:** upgrade de Fastify 4.28.1 para 5.12.5 durante o scaffold — a v4
tinha 2 CVEs de alta severidade sem correção na mesma major (`fastify`, `find-my-way`);
`npm audit --omit=dev` está limpo agora. Isso exigiu troca de `logger` por `loggerInstance`
na construção do Fastify (API v5), sem outro impacto no código.

## Fase 1 — correções de 2026-10-12 (revisão de código + doc)

### 1. `custom_channels` virou tabela global; segredo do webhook deixou de ser por tenant

O modelo real da API confirma isso: `POST /conversations/custom-channels/{version}` registra
**um canal por app** (não por portal instalado) — quem é por portal é o *channel account*
(`POST .../{channelId}/channel-accounts`). Então `custom_channels` não tem `tenant_id`; só
`channel_accounts` tem. Como só existe um canal (uma `webhookUrl`), não faz sentido ter um
segredo por tenant nela — removi `tenants.inbound_webhook_secret` e a busca por segredo no
banco. A rota agora compara a URL contra `HUBSPOT_CHANNEL_WEBHOOK_SECRET` (env, um valor só,
`timingSafeEqual`) e só depois resolve o tenant pelo `portalId` do corpo do evento (via
`TenantDirectory.findByPortalId`, novo). Também garanti que o segredo nunca vá para o log: a
rota roda com a opção do Fastify `logLevel: "silent"`, que suprime o log automático de
request/response (que incluiria `req.url`, e portanto o segredo) só para essa rota — as outras
rotas continuam logando normalmente.

### 2. `conversations` nova; `threadingModel` escolhido: `DELIVERY_IDENTIFIER`

`window_open_until` e `last_inbound_at` saíram de `contacts_map` para uma tabela
`conversations (tenant_id, channel_account_id, contact_id, hubspot_conversation_thread_id,
last_inbound_at, window_open_until)`, única por `(channel_account_id, contact_id)` — é estado
da conversa num canal, não do contato em si (o mesmo contato pode ter conversas em mais de um
`channel_account` no futuro).

**Threading model: `DELIVERY_IDENTIFIER`**, não `INTEGRATION_THREAD_ID`. Justificativa: no
modo `DELIVERY_IDENTIFIER` a própria HubSpot agrupa as mensagens pelo identificador de entrega
(telefone ou BSUID/`CHANNEL_SPECIFIC_OPAQUE_ID`) — exatamente a mesma chave que já usamos para
resolver o contato. Isso elimina a necessidade de gerarmos e controlarmos nós mesmos um id de
thread (`integrationThreadId` deve ir `null` nesse modo, conforme o guia da API), e combina
naturalmente com a decisão de não fazer merge automático entre BSUID e telefone (item 10
abaixo): se o identificador muda, uma nova thread começa de qualquer forma — o que já seria
verdade mesmo gerenciando o thread id manualmente, já que não temos como saber que é a mesma
pessoa. `hubspot_conversation_thread_id` guarda só o `conversationsThreadId` que a HubSpot
retorna (id interno dela, para correlação/exibição) — nunca é algo que nós geramos ou enviamos.

### 3. Unicidade e índices nos eventos

- `webhook_events_meta` agora tem **uma linha por item** do payload (não uma por requisição),
  com `item_type` (`message`/`status`), `wamid` e `message_status` (renomeado de `status`
  original para não colidir com a coluna de status de PROCESSAMENTO do nosso pipeline,
  `pending/processed/error`). Unicidade: `unique(wamid) where item_type='message'` e
  `unique(wamid, message_status) where item_type='status'` — cobre o caso de um mesmo wamid
  receber `sent`, depois `delivered`, depois `read` como eventos distintos, mas rejeita
  duplicata exata da Meta reentregando o mesmo evento (ela reentrega por até 7 dias em caso de
  não-200, ver docs/architecture.md seção c).
- `webhook_events_hubspot` ganhou a coluna `message_id` (de `payload.message.id`), única
  quando não nula (null para eventos `CHANNEL_ACCOUNT_*`, que não têm mensagem).
- Índices `(status, received_at)` em ambas as tabelas, para a varredura de pendentes do item 4.
- `meta_waba_connections.phone_number_id` agora é `unique` — é a chave usada para resolver o
  tenant na rota da Meta (`metadata.phone_number_id` → tenant).

### 4. Gravação + enfileiramento atômicos; confirmado na doc do pg-boss 10

Confirmei no código-fonte do pg-boss 10.1.5 (`src/manager.js`, `types.d.ts` — a doc em
pgboss.io não detalha isso) que `send(name, data, options)` aceita `options.db`, um objeto
`{ executeSql(text, values): Promise<{rows}> }`; quando presente, o insert do job usa esse
`db` em vez do pool interno do pg-boss. Isso permite passar um `pg.PoolClient` nosso (com um
wrapper fininho `executeSql` → `client.query`) para que o job entre na MESMA transação Postgres
do insert em `webhook_events_meta`/`webhook_events_hubspot`. Implementado em
`ports/unit-of-work.ts` + `adapters/db/postgres-unit-of-work.ts`: abre um client, `BEGIN`,
roda o insert do evento e o `send` do job com esse client, `COMMIT`; se algo falhar, `ROLLBACK`
dos dois juntos. O job carrega o `event_id` (id da linha que acabou de ser inserida), para um
worker (Fase 2) marcar a linha como processada por id em vez de reprocessar o payload inteiro.
A "varredor de pending" em si (consulta `findStalePendingMetaEvents`/`findStalePendingHubSpotEvents`,
usando os novos índices `(status, received_at)`) está implementada e testada, mas ainda não
ligada a um cron — o README do pg-boss confirma suporte a "Cron scheduling" nativo; ligar isso
a um job recorrente é trabalho de Fase 2 (quando existir processamento real para o que a
varredura encontrar).

### 5. Handler da Meta trata lote completo

`routes/webhooks/meta.ts` agora itera `entry[]` → `changes[]` (ignorando `change.field !==
"messages"`, já que `message_template_status_update` tem formato diferente e é fora do escopo
desta fase) → `value.messages[]` e `value.statuses[]`, gravando e enfileirando cada item
separadamente (uma transação por item). Testado com um fixture de lote
(`test/fixtures/meta-webhook-batch.json`) com 2 `entry`, 2 mensagens e 2 status — o teste
confirma 4 linhas e 4 jobs.

### 6. Assinatura v3 da HubSpot: URL completa, e teste não-circular

Confirmei em
`developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/request-validation`
(a página específica para apps da nova plataforma de desenvolvedor — diferente da página de
apps legados que eu tinha lido antes) que `requestUri` é a **URL completa**
(protocolo+host+path+query), não só o path: os exemplos em Node e PHP da própria página
constroem `https://` + host + path antes de assinar. Corrigi
`verify-hubspot-channel-signature.ts` para receber `fullUrl` em vez de `uri`, e a rota monta
isso com `request.protocol` + `request.hostname` + `request.url`.

A página tem um exemplo completo e resolvido (segredo, método, URL, corpo, timestamp e
assinatura esperada em base64). Recalculei esse HMAC localmente com o Node antes de escrever
o teste — bateu exatamente com a assinatura publicada na doc
(`gbj1XPRvUt0noT7i7fXfTzOD4sLzQmf0VT28ZYq0EYg=`). O teste em
`test/unit/verify-hubspot-channel-signature.test.ts` agora usa esse exemplo da própria doc como
fixture (não mais um valor que o próprio teste gerou e depois comparou contra si mesmo).

Continua **não confirmado** que esse esquema v3 (de apps na nova plataforma) é o mesmo usado
para o `webhookUrl` do custom channel — a página não menciona `OUTGOING_CHANNEL_MESSAGE_CREATED`
nem custom channels. Mantive a flag desligada por padrão (item 1).

### 7. Template atual do HubSpot Projects confirmou `platformVersion` e formato do app

Em 2026-10-12, o template gerado por `hs project create` foi revisado localmente. Seu
`HUBSPOT_PROJECTS.md` confirma que um projeto HubSpot é file-based, que
`hsproject.json` define nome, diretório-fonte e versão da plataforma, e que arquivos
`*-hsmeta.json` definem os metadados dos componentes. O template declara explicitamente
`"platformVersion": "2026.09"`; por isso o ZapSpot usa agora esse mesmo valor em
`hubspot-project/hsproject.json`.

O `app-hsmeta.json` do template também confirma o formato de autenticação OAuth e de
`support` (`supportEmail`, `documentationUrl`, `supportUrl`), além de exigir
`permittedUrls`. Para o piloto, a
declaração do ZapSpot mantém o callback
`http://localhost:3000/oauth/callback` e pede somente `oauth`,
`conversations.custom_channels.read`, `conversations.custom_channels.write`,
`conversations.read`, `crm.objects.contacts.read` e
`crm.objects.contacts.write`. Os escopos `crm.schemas.contacts.*` e `files.write`
ficam fora desta declaração até haver uma etapa aprovada que realmente use criação de schemas
ou upload de arquivos. O manifesto declara `fetch` somente para
`https://api.hubapi.com`; `iframe` e `img` permanecem vazios.

### 8. Removido o fallback de `rawBody`

Tanto `routes/webhooks/meta.ts` quanto `routes/webhooks/hubspot-channel.ts` antes caíam para
`Buffer.from(JSON.stringify(request.body ?? {}))` quando `request.rawBody` estava ausente —
isso mascarava o problema (uma assinatura calculada sobre um corpo reconstruído nunca bate com
a assinatura original, mas o código fingia que havia um corpo para validar). Agora, sem corpo
bruto, a rota responde `401` imediatamente, sem tentar reconstruir nada.

### 9. Piloto: instalar primeiro, decidir depois

`distribution` continua `private` + `auth.type: oauth` (item 2 da seção (e)). Registrado como
**primeiro teste do piloto, antes de qualquer outra validação**: instalar o app numa conta que
não seja a de desenvolvedor — a conta real da Espanha Fácil. Critério: se a instalação
funcionar normalmente (app privado permite até 10 contas instaladas simultaneamente, ver item
d.6), seguimos com `private`; se não instalar (ex.: a conta da Espanha Fácil não aparecer como
elegível, ou algum bloqueio de distribuição), trocamos para `marketplace` antes de prosseguir.
Isso é passo manual do Boni, não código desta fase.

### 10. Demais itens da revisão

- **Regra de merge BSUID ↔ telefone:** decisão é **não fazer merge automático** entre um
  contato resolvido por `wa_bsuid` e um resolvido por `phone_e164`. Motivo: BSUID existe
  justamente para esconder o telefone real do usuário; não há, na documentação atual, nenhum
  campo que correlacione os dois de forma confiável para a mesma pessoa. Tentar adivinhar essa
  correlação (por nome do perfil, por horário, etc.) arrisca juntar conversas de pessoas
  diferentes no mesmo contato da HubSpot. Se um mesmo usuário aparecer primeiro por BSUID e
  depois por telefone (ou vice-versa), nascem dois `contacts_map` diferentes — reconciliação
  manual fica para uma ferramenta de suporte futura, fora do MVP.
- **9º dígito (números de celular brasileiros):** isto é conhecimento de domínio sobre
  numeração no Brasil, não um fato documentado pela Meta ou pela HubSpot — tratem como decisão
  de engenharia nossa, não como confirmação de doc. Operadoras brasileiras adicionaram um 9º
  dígito aos celulares em 2012-2016; nem todo sistema (incluindo contatos antigos já cadastrados
  na HubSpot) foi atualizado. Decisão: ao resolver/criar contato por telefone brasileiro (`+55`),
  gerar as duas variantes E.164 possíveis (com e sem o 9º dígito) e buscar um contato existente
  pelas duas antes de criar um novo; ao salvar, gravar a forma canônica (com o 9º dígito, padrão
  atual) em `phone_e164`.
- **Retenção de dados / LGPD:** proposta de política (a validar com o Boni, não é fato de
  doc): `webhook_events_meta`/`webhook_events_hubspot` guardam o payload bruto (que pode conter
  conteúdo de mensagem e dados pessoais) só como log operacional de curto prazo — purgar após
  90 dias, já que o registro "oficial" da conversa é a timeline da própria HubSpot. `messages`/
  `message_attachments`/`contacts_map`/`conversations` acompanham o ciclo de vida do contato na
  HubSpot: se a HubSpot notificar exclusão do contato (webhook de privacidade/GDPR da HubSpot,
  a confirmar em fase futura), apagamos em cascata. Mídia (áudio/imagem/documento) não fica
  guardada localmente além do tempo do pipeline de transcodificação — a cópia "permanente" vive
  na Files API da HubSpot, não em disco nosso. Isso ainda não está implementado (sem gatilho de
  exclusão em cascata nem job de purga) — é trabalho de fase futura; aqui só fixei a política.
- **`subscribed_apps` (Meta):** confirmado em
  `developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-webhooks`:
  `POST https://graph.facebook.com/{META_GRAPH_API_VERSION}/{WABA_ID}/subscribed_apps` inscreve
  nosso app para receber webhooks daquela WABA (retorna `{"success": true}`); `GET` no mesmo
  endpoint lista quem está inscrito. É um passo de setup (uma vez por WABA conectada), não uma
  rota nossa — fica documentado aqui para não esquecer no roteiro de conexão da Fase 2+.
- **Status/falha refletido no inbox:** continua **não confirmado** (item d.1 original) — a
  doc do custom channel não documenta nenhum endpoint para atualizar o status de uma mensagem
  já publicada (ex.: marcar como "falhou depois de enviada"). Plano B proposto para quando a
  Meta reportar `failed`: publicar uma nova mensagem (inbound, de sistema) no mesmo thread com
  o texto do erro, já que não há como "editar" a mensagem original via API documentada. Isso é
  decisão a validar na prática na Fase 2/3, não implementado ainda.

### 11. `signature_valid` passou a guardar o resultado real (null quando não verificado)

Antes, a rota do custom channel sempre gravava `signature_valid: true` quando chegava até o
insert — mesmo com `HUBSPOT_CHANNEL_SIGNATURE_VALIDATION_ENABLED=false`, quando na verdade a
assinatura nunca foi checada. Isso é enganoso: uma auditoria futura olhando essa coluna
concluiria (errado) que toda mensagem recebida tinha assinatura validada. Corrigido:
`webhook_events_hubspot.signature_valid` agora é nullable; a rota grava `null` quando a flag
está desligada (não verificado) e o resultado real (`true`) quando está ligada — nunca grava
`false`, porque uma assinatura inválida já é rejeitada com `401` antes de qualquer insert.
`MetaWebhookEventInput.signatureValid` não mudou: a verificação da Meta não é opcional (não
tem feature flag), então já era sempre um resultado real.

### 12. URL da assinatura v3 vem de `PUBLIC_BASE_URL` (env), não de `request.protocol`/`hostname`

`request.protocol` e `request.hostname` no Fastify podem vir de `X-Forwarded-Proto` e
`X-Forwarded-Host`/`Host`, headers que uma conexão não confiável pode definir livremente —
inclusive uma das CVEs do próprio Fastify que motivou o upgrade para a v5 nesta fase era
exatamente sobre isso ("request.protocol and request.host Spoofable via
X-Forwarded-Proto/Host"). Usar esses valores para montar a string que é assinada/comparada
abriria a porta para alguém manipular o host e tentar forjar ou confundir a validação.
Corrigido: a URL completa agora vem de `${PUBLIC_BASE_URL}${request.url}`, com
`PUBLIC_BASE_URL` fixado em env (o domínio real onde o ZapSpot está exposto, nunca inferido da
requisição). Teste novo confirma que um `Host` forjado no request não tem efeito nenhum no
resultado.

### 13. `ON CONFLICT DO NOTHING` nos dois stores, sem reenfileirar duplicata — testado no Postgres real

As duas rotas já tinham os índices únicos certos (item 3), mas os inserts ainda eram simples
`insert ... returning id`, que lançam erro de violação de unicidade em vez de absorver a
duplicata — na prática isso faria a rota responder `500` numa reentrega legítima da Meta ou da
HubSpot, quando o certo é responder `200` sem fazer nada de novo (a Meta reentrega por até 7
dias se não receber `200`; a HubSpot também pode reentregar). Corrigido: os inserts usam
`on conflict (...) where ... do nothing returning id` (uma variante por `item_type` em
`webhook_events_meta`, já que cada um tem seu próprio índice parcial — ver item 3); quando não
retorna linha, `saveMetaEvent`/`saveHubSpotEvent` retornam `null`, e as rotas usam isso para
**não publicar um segundo job na fila** nesse caso (sem o `null`, o `UnitOfWork` ainda faria
`commit` normalmente, já que duplicata não é erro).

Isso foi testado em três camadas: (a) unitário, o `InMemoryWebhookEventStore` replica a mesma
semântica de dedup; (b) integração com fakes, confirmando que a rota não publica job duplicado;
(c) **contra Postgres real** (`test/integration/webhook-event-store.postgres.test.ts`, pulado
sem `TEST_DATABASE_URL`, ver instruções no topo deste documento) — subi uma instância Postgres
16 descartável (mesma versão do `docker-compose.yml`), apliquei a migration de verdade e rodei
os 5 testes contra ela antes de remover a instância; todos passaram, incluindo o caso de
`message_status` diferente não ser deduplicado (`sent` e `delivered` do mesmo `wamid` são dois
eventos válidos) e o de `CHANNEL_ACCOUNT_*` (sem `message_id`) nunca ser deduplicado. Rodar a
migration de verdade também pegou um bug que só aparece em runtime: com `"type": "module"` no
`package.json`, o node-pg-migrate não carrega um arquivo `.js` com `exports.up = ...` (erro
"exports is not defined in ES module scope") — renomeei para `.cjs` (item 1 da seção anterior
sobre a migration).

## Fase 0

Checagem de documentação feita em 2026-10-12. Fontes: `developers.hubspot.com/docs/llms.txt`
e `developers.facebook.com/documentation/business-messaging/whatsapp/llms.txt`, mais as
páginas linkadas a partir deles. Nenhuma chamada foi feita a APIs reais; nenhuma credencial
foi usada.

## a) Estrutura de pastas proposta

```
zapspot/
├── CLAUDE.md
├── README.md
├── docker-compose.yml
├── .env.example
├── package.json                      # workspaces: hubspot-project não entra, server sim
├── tsconfig.base.json
├── docs/
│   └── architecture.md
├── hubspot-project/                   # projeto HubSpot (CLI, hsproject.json)
│   ├── hsproject.json
│   └── src/
│       └── app/
│           ├── app-hsmeta.json        # distribution, auth (oauth), scopes, permittedUrls
│           └── workflow-actions/
│               ├── send-template-hsmeta.json
│               ├── send-free-text-hsmeta.json
│               ├── send-media-hsmeta.json
│               ├── check-window-open-hsmeta.json
│               ├── wait-for-reply-hsmeta.json
│               └── update-opt-in-hsmeta.json
└── server/                            # backend Node/TS
    ├── package.json
    ├── tsconfig.json
    ├── src/
    │   ├── index.ts
    │   ├── config/env.ts              # Zod schema das env vars
    │   ├── db/
    │   │   ├── migrations/
    │   │   └── client.ts
    │   ├── queue/pgboss.ts
    │   ├── domain/
    │   │   ├── message.ts             # modelo interno de mensagem (independente de Meta/HubSpot)
    │   │   ├── contact.ts             # chave dupla: phone | bsuid
    │   │   └── window.ts              # cálculo da janela de 24h
    │   ├── ports/
    │   │   ├── hubspot-client.ts      # interface
    │   │   └── meta-client.ts         # interface
    │   ├── adapters/
    │   │   ├── hubspot/{real,fake}-hubspot-client.ts
    │   │   └── meta/{real,fake}-meta-client.ts
    │   ├── routes/
    │   │   ├── webhooks/
    │   │   │   ├── meta.ts            # GET verify + POST events
    │   │   │   └── hubspot-channel.ts # webhookUrl do custom channel
    │   │   ├── workflow-actions/*.ts  # um arquivo por ação, espelhando os hsmeta.json
    │   │   ├── oauth.ts                # /oauth/install, /oauth/callback
    │   │   └── health.ts
    │   ├── workers/
    │   │   ├── process-inbound-meta.ts
    │   │   ├── process-outbound-hubspot.ts
    │   │   ├── media-pipeline.ts
    │   │   └── template-sync.ts
    │   ├── security/
    │   │   ├── verify-meta-signature.ts
    │   │   └── verify-hubspot-signature.ts
    │   ├── crypto/aes-gcm.ts
    │   ├── hooks/
    │   │   ├── agent-hook.ts          # stub vazio — IA responde mensagens (futuro)
    │   │   └── calling-hook.ts        # stub vazio — Calling API (futuro)
    │   └── logger.ts
    └── test/{unit,integration}/
```

Observação: a HubSpot não documenta nomes de arquivo como `hsproject.json`/`*-hsmeta.json`
em uma página isolada — a estrutura acima foi confirmada em
`apps/developer-platform/build-apps/app-configuration.md`, que mostra exatamente essa árvore
(`src/app/<feature>/<nome>-hsmeta.json`).

## b) Modelo de dados (Postgres)

Convenção: toda tabela de negócio tem `tenant_id` (FK para `tenants.id`). pg-boss cria suas
próprias tabelas (`pgboss.*`), não listadas aqui.

**tenants**
`id (pk)`, `hubspot_portal_id (unique)`, `hubspot_app_id`, `status (active|suspended)`,
`created_at`, `updated_at`

**hubspot_oauth_tokens**
`id (pk)`, `tenant_id (fk, unique)`, `access_token_enc`, `refresh_token_enc`, `expires_at`,
`scopes (text[])`, `created_at`, `updated_at`

**meta_waba_connections** (uma por tenant; no MVP só existirá uma linha, mas o schema já é
multi-tenant)
`id (pk)`, `tenant_id (fk)`, `waba_id`, `business_id`, `phone_number_id` (**unique** — é a
chave que a rota do webhook da Meta usa para resolver o tenant), `display_phone_number`,
`access_token_enc` (token do system user), `status`, `created_at`, `updated_at`

> O app secret e o verify token do webhook são do **nosso** app Meta (globais, não por
> tenant) — ficam em env/secret manager, não nesta tabela.

**custom_channels** — **global, sem `tenant_id`** (corrigido na revisão de 2026-10-12: a
HubSpot registra um canal por app, não por portal instalado; quem é por portal é
`channel_accounts`)
`id (pk)`, `hubspot_channel_id (unique)`, `webhook_url`, `capabilities_json`, `created_at`,
`updated_at`

**channel_accounts**
`id (pk)`, `tenant_id (fk)`, `custom_channel_id (fk)`, `hubspot_channel_account_id`,
`hubspot_inbox_id`, `meta_waba_connection_id (fk)`, `delivery_identifier_type`
(`HS_PHONE_NUMBER|CHANNEL_SPECIFIC_OPAQUE_ID`), `delivery_identifier_value`, `created_at`

**contacts_map** — chave dupla telefone/BSUID
`id (pk)`, `tenant_id (fk)`, `hubspot_contact_id`, `phone_e164 (nullable)`,
`wa_bsuid (nullable)`, `opt_in (bool)`, `opt_in_updated_at`, `created_at`, `updated_at`
Índices únicos parciais: `(tenant_id, phone_e164) where phone_e164 is not null`,
`(tenant_id, wa_bsuid) where wa_bsuid is not null`

**conversations** — estado de janela/thread por (canal, contato); **corrigido na revisão**:
antes `last_inbound_at`/`window_open_until` viviam em `contacts_map`, mas é estado por canal,
não do contato em si
`id (pk)`, `tenant_id (fk)`, `channel_account_id (fk)`, `contact_id (fk)`,
`hubspot_conversation_thread_id (nullable` — id interno que a HubSpot retorna, só para
correlação/exibição`)`, `last_inbound_at (nullable)`, `window_open_until (nullable)`,
`created_at`, `updated_at`. Único por `(channel_account_id, contact_id)`.
`threadingModel` escolhido para o canal: `DELIVERY_IDENTIFIER` (ver seção "Fase 1 —
correções", item 2, para a justificativa).

**messages** — modelo interno, independente dos formatos Meta/HubSpot
`id (pk)`, `tenant_id (fk)`, `channel_account_id (fk)`, `contact_id (fk)`,
`direction (inbound|outbound)`, `status (queued|sent|delivered|read|played|failed)`,
`wamid (nullable, unique por tenant)`, `hubspot_message_id (nullable)`,
`integration_idempotency_id (unique por channel_account)`, `integration_thread_id`,
`in_reply_to_wamid (nullable)`, `content_type (text|image|document|video|audio|template|interactive|unsupported)`,
`text_body (nullable)`, `template_name (nullable)`, `template_language (nullable)`,
`error_json (nullable)`, `created_at`, `sent_at`, `delivered_at`, `read_at`, `played_at`,
`failed_at`

**message_attachments**
`id (pk)`, `message_id (fk)`, `kind (image|document|video|audio|sticker)`, `mime_type`,
`meta_media_id (nullable)`, `hubspot_file_id (nullable)`, `size_bytes`,
`duration_ms (nullable)`, `transcoded (bool)`, `created_at`

**webhook_events_meta** — **uma linha por item** (mensagem ou status), não por requisição
(corrigido na revisão: a Meta pode entregar vários itens no mesmo POST)
`id (pk)`, `tenant_id (nullable — resolvido por `phone_number_id` na própria rota; fica nulo
se o `phone_number_id` não bater com nenhuma `meta_waba_connections` conhecida)`, `item_type
(message|status)`, `wamid`, `message_status (nullable; sent|delivered|read|played|failed —
só para item_type=status; não confundir com a coluna `status` abaixo)`, `raw_payload (jsonb)`,
`signature_valid (bool)`, `received_at`, `processed_at (nullable)`, `status
(pending|processed|error` — status de PROCESSAMENTO do nosso pipeline`)`, `error (nullable)`.
Únicos: `(wamid) where item_type='message'`, `(wamid, message_status) where item_type='status'`.
Índice: `(status, received_at)`.

**webhook_events_hubspot** — log bruto + idempotência (eventos do custom channel:
`OUTGOING_CHANNEL_MESSAGE_CREATED`, `CHANNEL_ACCOUNT_*`)
`id (pk)`, `tenant_id`, `event_type`, `event_id (nullable, do payload)`, `message_id
(nullable — de `payload.message.id`; null para eventos `CHANNEL_ACCOUNT_*`)`, `raw_payload
(jsonb)`, `signature_valid (bool)`, `received_at`, `processed_at (nullable)`, `status`, `error`.
Único: `(message_id) where message_id is not null`. Índice: `(status, received_at)`.

**templates** — sync de `message_template_status_update`
`id (pk)`, `tenant_id (fk)`, `meta_template_name`, `language`, `category`, `status`,
`components_json`, `last_synced_at`

**workflow_action_callbacks** — para a ação assíncrona "Aguardar resposta"
`id (pk)`, `tenant_id (fk)`, `callback_id`, `contact_id (fk)`,
`status (pending|completed|expired)`, `expires_at`, `created_at`, `completed_at`,
`result_json (nullable)`

As propriedades de contato do item 6 do escopo (última mensagem recebida, opt-in, status do
último template, janela aberta até) **vivem na HubSpot** como Contact Properties criadas pelo
app na instalação (via CRM Properties API) — não são tabelas nossas. As colunas equivalentes
em `contacts_map` são a cópia operacional usada pelas Workflow Actions e pelos workers;
sincronizadas nas duas direções.

## c) Mapa de endpoints e eventos

### Webhooks da Meta (entrada no nosso servidor)
- `GET /webhooks/meta` — handshake de verificação: query `hub.mode=subscribe`,
  `hub.verify_token`, `hub.challenge`. Responder `200` com o `hub.challenge` se o token
  confere.
- `POST /webhooks/meta` — eventos: `messages` (mensagens recebidas), `statuses`
  (sent/delivered/read/played/failed), `message_template_status_update`,
  `message_template_quality_update`, `message_template_components_update`,
  `template_category_update`. Validar `X-Hub-Signature-256` (HMAC-SHA256 do corpo bruto,
  chave = app secret da Meta) antes de processar. Resposta deve ser `200` rápido; processamento
  real vai para a fila (pg-boss).

### Webhooks da HubSpot (entrada no nosso servidor)
- `POST /webhooks/hubspot-channel/:appWebhookSecret` — é o `webhookUrl` configurado no
  registro do custom channel (`POST /conversations/custom-channels/2026-09`), com UM segredo
  do app embutido no path (env `HUBSPOT_CHANNEL_WEBHOOK_SECRET`, comparação em tempo
  constante — não é mais por tenant, corrigido na revisão de 2026-10-12; ver seção "Fase 1 —
  correções", item 1). Tenant resolvido pelo `portalId` do corpo do evento. Recebe:
  - `OUTGOING_CHANNEL_MESSAGE_CREATED` (agente respondeu no inbox → precisamos enviar pela
    Cloud API)
  - `CHANNEL_ACCOUNT_CREATED` / `CHANNEL_ACCOUNT_UPDATED` / `CHANNEL_ACCOUNT_PURGED`
  Validação de assinatura v3 (`X-HubSpot-Signature-v3` + `X-HubSpot-Request-Timestamp`,
  HMAC-SHA256 com o client secret, sobre `method + URL completa + body + timestamp` —
  confirmado na doc de apps da nova plataforma, ver item 6 da seção "Fase 1 — correções"):
  implementada, mas **desligada por padrão**, porque continua **não confirmado** que esse
  esquema (documentado para apps em geral) vale também para o `webhookUrl` do custom channel
  especificamente — ver seção (d), item 1.
- `POST /webhooks/hubspot-lifecycle` (se necessário) — eventos de ciclo de vida do app
  (desinstalação), via a feature `webhooks` do projeto (`webhooks-hsmeta.json`), caso exista
  um tópico de `APP_UNINSTALL`. A ser confirmado na Fase 1 ao configurar o projeto.

### Ações de workflow (custom workflow actions) — `actionUrl` por ação
Cada ação é um `POST` recebido no `actionUrl` declarado em seu `*-hsmeta.json`, com body:
`callbackId`, `origin {portalId, actionDefinitionId, actionDefinitionVersion}`,
`context {source, workflowId}`, `object {objectId, objectType, properties}`, `inputFields`.

| Ação | Endpoint (nosso) | Tipo | Observação |
|---|---|---|---|
| Enviar template | `POST /workflow-actions/send-template` | síncrono | variáveis do CRM via `inputFields`/`object.properties` |
| Enviar mensagem livre | `POST /workflow-actions/send-free-text` | síncrono | falha controlada (`executionRules`) se janela fechada |
| Enviar áudio/arquivo | `POST /workflow-actions/send-media` | síncrono | usa pipeline de mídia |
| Verificar janela aberta | `POST /workflow-actions/check-window-open` | síncrono | `outputFields` booleano |
| Aguardar resposta | `POST /workflow-actions/wait-for-reply` | **assíncrono** | responde `outputFields.hs_execution_state = "BLOCK"` (+ `hs_expiration_duration`); completado depois com `POST /automation/actions/callbacks/2026-09/{callbackId}/complete` quando a resposta chegar ou o prazo expirar |
| Atualizar opt-in/opt-out | `POST /workflow-actions/update-opt-in` | síncrono | grava em `contacts_map` e na contact property |

### OAuth
- `GET /oauth/install` — redireciona para a URL de autorização da HubSpot com `client_id`,
  `scope`, `redirect_uri`.
- `GET /oauth/callback` — troca o código no endpoint de tokens configurado por
  `HUBSPOT_OAUTH_API_VERSION` e salva a autorização criptografada com o tenant.
  O ambiente de lançamento usa a versão `2026-09`. Instalações existentes
  sem essa configuração ainda usam o endpoint legado, cuja retirada está
  marcada para 16 de fevereiro de 2027.
  [OAuth HubSpot](https://developers.hubspot.com/docs/api-reference/latest/authentication/manage-oauth-tokens) ·
  [Retirada do OAuth v1](https://developers.hubspot.com/changelog/v1-oauth-api-deprecation)
- Refresh de token conforme expiração (`expires_at`), via `refresh_token`.

O site vive no mesmo Fastify das APIs em `server/site`. O checkout de
demonstração redireciona para `/onboarding` sem processar pagamentos.
O callback do piloto aceita somente portais cadastrados no ambiente,
valida estado vinculado ao navegador e salva os tokens em transação.
O botão de instalação inicia o OAuth. A autorização da conta é concluída
na HubSpot. O status do WhatsApp só passa a conectado quando o canal
ativo existe no Postgres. O piloto usa a distribuição privada da HubSpot.
Para clientes externos, a distribuição e o Meta Embedded Signup
precisam ser configurados no ambiente de lançamento.

Na Fase 1 do onboarding público, `HUBSPOT_SITE_ALLOWED_PORTALS=*` ativa
os escopos do fluxo aberto. O callback persiste o grant e o job
`tenant-provision` na mesma transação Postgres. O worker usa o token do
tenant e registra em `tenant_setup` a conclusão das propriedades e o ID da
pasta. As propriedades automáticas cobrem Contatos, Empresas e Negócios.
Os endpoints de criação de propriedade e grupo não listam um escopo de
escrita para Leads. [Criar propriedade](https://developers.hubspot.com/docs/api-reference/latest/crm/properties/create-property) ·
[Criar grupo](https://developers.hubspot.com/docs/api-reference/latest/crm/properties/property-groups/create-property)

A busca da pasta exige consentimento para `files.read`, além de `files.write`
para criação e upload. O upload usa `access: PRIVATE`. A pasta configurada
para o piloto só vale para o portal dono. Defina
`ZAPSPOT_INBOX_AUDIO_MIRROR_PORTAL` quando ele não for o portal do Inbox web
nem o único portal na lista do OAuth.
[Files API](https://developers.hubspot.com/docs/api-reference/latest/files/guide) ·
[Busca de pastas](https://developers.hubspot.com/docs/api-reference/latest/files/folders/search-folders)


O Embedded Signup usa v5 com a opção de coexistência desativada. O navegador
espera o código e o evento de conclusão, em qualquer ordem, e vincula o envio
ao portal da página. O servidor verifica o telefone na conta de mensagens
com o token obtido no signup. O PIN cifrado fica numa reserva suspensa antes
de chamar o registro remoto, de modo que uma resposta perdida pode ser
retentada com o mesmo PIN. A confirmação torna o número ativo.
[Embedded Signup v5](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-5) ·
[Onboarding de Tech Providers](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider)

O servidor valida o Inbox com o OAuth do mesmo portal e procura uma conta de
canal remota por número antes de criar uma nova. As respostas roteiam pelo
portal do evento, pela conta do canal e pelo token Meta daquela conexão.
Suspensões preservam os registros para reautorização. A HubSpot fica suspensa
quando o refresh do grant salvo é rejeitado. Em envios com HTTP 401, a
conexão Meta só é suspensa se ainda tiver o token usado na tentativa.
[Inboxes](https://developers.hubspot.com/docs/api-reference/latest/conversations/conversations/inbox/get-inboxes) ·
[Contas de canal](https://developers.hubspot.com/docs/api-reference/latest/conversations/conversations/channel-accounts/get-channel-accounts)


### Envio para a Meta (chamadas que nós fazemos)
- `POST https://graph.facebook.com/{META_GRAPH_API_VERSION}/{phone_number_id}/messages` —
  texto, mídia, template, marcar como lida.
- `GET /{media_id}` + download da URL retornada — baixar mídia recebida.
- `POST /{phone_number_id}/media` — subir mídia antes de enviar (quando não usamos link).
- `POST /{WABA_ID}/subscribed_apps` — inscreve nosso app para receber webhooks daquela WABA
  (retorna `{"success": true}`; `GET` no mesmo endpoint lista inscritos). Passo de setup, uma
  vez por WABA conectada — confirmado em
  `developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-webhooks`.

### Envio para a HubSpot (chamadas que nós fazemos)
- `POST /conversations/custom-channels/2026-09` — registrar canal (uma vez, setup).
- `POST /conversations/custom-channels/2026-09/{channelId}/channel-accounts` — conectar
  conta (uma vez, setup).
- `POST /conversations/custom-channels/2026-09/{channelId}/messages` — publicar mensagem
  (entrada do WhatsApp) ou refletir status. Campos confirmados: `text`, `richText`,
  `channelAccountId`, `integrationThreadId`, `integrationIdempotencyId`, `inReplyToId`,
  `messageDirection` (`INCOMING`/`OUTGOING`), `senders[]` (`deliverIdentifier`, `name`,
  `senderActorId?`), `recipients[]` (`deliveryIdentifier`, `name?`), `timestamp`,
  `attachments[]` (`type: FILE|QUICK_REPLIES|UNSUPPORTED_CONTENT`; `FILE` usa `fileId` +
  `fileUsageType: STICKER|VOICE_RECORDING|IMAGE|AUDIO|OTHER`), `associateWithContactId`
  (só com `CHANNEL_SPECIFIC_OPAQUE_ID`, contato precisa existir previamente).
- `POST files/{HUBSPOT_FILES_API_VERSION}/files` (multipart; versão atual confirmada:
  `2026-09` — corrigido de `v3`, que estava desatualizado) — subir mídia para anexar na
  mensagem. Quando esse pipeline de mídia for ativado, ele exigirá `files.write`; esse escopo
  não está na declaração OAuth atual do piloto.
- `POST /crm/v3/objects/contacts` — criar contato quando só temos BSUID (sem telefone),
  antes de publicar a mensagem com `associateWithContactId`.
- `PATCH /crm/v3/objects/contacts/{id}` — atualizar as contact properties do app.
- `POST /automation/actions/callbacks/2026-09/{callbackId}/complete` — completar a ação
  "Aguardar resposta" (`outputFields.hs_execution_state = SUCCESS|FAIL_CONTINUE`).

## d) O que NÃO consegui confirmar na documentação

1. **Assinatura do `webhookUrl` do custom channel.** Atualização de 2026-10-12: o esquema v3
   em si está totalmente confirmado e implementado corretamente (`X-HubSpot-Signature-v3` +
   `X-HubSpot-Request-Timestamp`, HMAC-SHA256 em base64 de `method + URL completa (com host) +
   body + timestamp`, com client secret — validado byte-a-byte contra o exemplo resolvido da
   própria doc em
   `developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/request-validation`).
   O que continua **não confirmado** é se esse mesmo esquema (documentado para requisições da
   HubSpot em geral) vale também para o `webhookUrl` específico do custom channel — nem essa
   página nem o guia de custom channels mencionam `OUTGOING_CHANNEL_MESSAGE_CREATED`. **Tratar
   como não confirmado até testar com uma entrega real na Fase 2+; a implementação já está
   pronta e testada, só falta ligar a flag.**
2. **Resposta de agente Breeze Customer Agent no webhook de saída.** Não há menção a um
   `senderActorId` de bot/agente de IA no payload de `OUTGOING_CHANNEL_MESSAGE_CREATED`; o
   guia só mostra `createdBy` (actorId de usuário humano) e `senderActorId` como "A-12345"
   descrito como agente humano. Não há confirmação sobre contas em beta de canais customizados
   nem sobre o comportamento com Breeze.
3. **Composer do inbox: suporte a template.** Não encontrado na documentação pública se o
   composer nativo oferece templates, ou se isso só existe via ação de workflow. Risco
   original do Boni — provavelmente só testável na prática.
4. **Composer do inbox: gravação de áudio vs. anexo de arquivo.** Em 2026-12-04, a
   documentação pública de UI Extensions não listava um ponto de extensão no editor do
   Inbox de Conversas. As capacidades do Custom Channel documentam anexos de saída,
   sem configuração de botão de gravação. Há um ponto de extensão na barra lateral
   do Help Desk (`helpdesk.sidebar`), cujo uso com o gravador precisa de validação.
   [Locais de UI Extensions](https://developers.hubspot.com/docs/apps/developer-platform/add-features/ui-extensions/overview#supported-locations).
   O Custom Channels documenta `outgoingAttachmentTypes: ["FILE"]`, MIME permitidos
   e `message.attachments` no webhook de saída. Validar um anexo sem texto e o acesso
   ao arquivo com a instalação de teste antes de ligar o pipeline de mídia. No Help
   Desk, validar `openIframeModal` e resolução do thread pelo ticket, com seleção
   explícita se houver mais de uma conversa elegível. Para refletir uma mensagem do
   gravador no histórico da HubSpot, provar publicação `OUTGOING` com arquivo privado,
   `fileUsageType: "VOICE_RECORDING"`, mesmo thread e sem reenvio pelo webhook.
   `fileUsageType` controla a prévia na HubSpot. A nota de voz no WhatsApp exige
   OGG/Opus e `audio.voice: true`, campo que o adaptador atual não envia.
   [Custom Channels](https://developers.hubspot.com/docs/api-reference/latest/conversations/custom-channels/guide)
   · [SDK de UI Extensions](https://developers.hubspot.com/docs/apps/developer-platform/add-features/ui-extensions/ui-extensions-sdk/overview#actions)
   · [Áudio na Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/audio-messages/).
5. **Template aceita áudio.** A documentação de templates (overview/components) não foi lida
   em profundidade quanto a mídia em templates de utilidade/marketing; os exemplos de mídia em
   template (`template-media.md`) cobrem imagem/documento/vídeo como header — áudio como
   header de template não foi confirmado nem negado.
6. **Limite de instalações / app de distribuição privada ou token estático.** Resolvido em
   parte: `distribution: "private"` permite até **10 contas** instaladas simultaneamente
   (confirmado em `authentication/oauth/working-with-oauth`). O que continua sem confirmação:
   se "token estático" (`auth.type: static`) é compatível com os endpoints de custom channel —
   o guia do custom channel não menciona `static`, só fala em app + scopes OAuth. Para o MVP
   usamos `distribution: private` + `auth.type: oauth` (não bate no limite de 10 com 1 tenant).
7. **Confirmação formal de "conta de teste no beta de canais customizados".** Scopes exigem
   Sales Hub ou Service Hub **Professional** (o guia do endpoint), mas a página de `scopes.md`
   (visão geral de escopos) listava os mesmos dois scopes como exigindo **Enterprise**. Há
   contradição entre as duas páginas — preciso que o Boni confirme com a própria conta de
   teste qual tier realmente libera o recurso.
8. **Formato exato assinado no `X-Hub-Signature-256` da Meta.** Confirmado: HMAC-SHA256 do
   corpo bruto JSON com o app secret, header no formato `sha256=<hex>`. Não confirmado:
   encoding explícito (assumido hex, pela página não cravar) — validar empiricamente no
   webhook de teste antes de confiar 100%.
9. **Máximo de `hs_expiration_duration` para ações assíncronas.** Confirmado o default de 1
   semana; não encontrado um teto máximo documentado.
10. **Formatos de áudio aceitos na recepção (webhook `messages`).** A documentação de
    `audio-messages.md` cobre envio; não cobre quais formatos chegam no webhook de mensagens
    recebidas (provavelmente o cliente do usuário final manda OGG/OPUS por padrão, mas não
    está documentado explicitamente).

## e) Perguntas para o Boni — respondidas em 2026-10-12

1. **Tier da conta HubSpot (Professional/Enterprise):** ainda não confirmado pelo Boni.
   **Decisão:** tratar como Professional no código e na doc, e marcar como **pré-requisito a
   validar antes do piloto** (não bloqueia a Fase 1, que não chama APIs reais).
2. **Distribuição do app:** `private`. Limite de instalações fica sem investigar por ora
   (não é um bloqueio para app privado de uso próprio).
3. **WABA/número de teste:** confirmado — WABA e app Meta são do próprio Boni; número de
   teste é o da tela "API Setup" do Meta for Developers (número de teste padrão, não um
   número real). O chip real da Espanha Fácil só entra depois da ponte estar funcionando.
   `meta_waba_connections` terá uma única linha nesta fase.
4. **Critério de "resposta" na ação "Aguardar resposta":** ainda não definido — fica para a
   fase em que essa ação for implementada (não faz parte da Fase 1).
5. **Conta/número de teste da Meta:** sim, via tela "API Setup" do Meta for Developers,
   usando o app e a WABA do próprio Boni.
6. **Conta HubSpot a usar:** conta de desenvolvedor/teste da HubSpot (não produção).

## Decisões adicionais para a Fase 1 (2026-10-12)

1. **Versões de API em config, nunca hardcoded.** `META_GRAPH_API_VERSION` e
   `HUBSPOT_CUSTOM_CHANNELS_API_VERSION` (+ `HUBSPOT_AUTOMATION_API_VERSION` quando for usada)
   são env vars lidas via `config/env.ts`. Nenhum cliente HTTP deve ter a versão escrita no
   código.
2. **Assinatura do `webhookUrl` do custom channel atrás de feature flag.** Como o esquema
   v3 não está confirmado para essa rota (item d.1), a verificação de assinatura HubSpot é
   controlada por `HUBSPOT_CHANNEL_SIGNATURE_VALIDATION_ENABLED` (default `false`). Enquanto
   desligada, a rota é protegida por um **segredo por tenant na própria URL**
   (`POST /webhooks/hubspot-channel/:tenantWebhookSecret`), gerado na criação do tenant e
   guardado em `tenants.inbound_webhook_secret`. Nunca logar o valor do segredo, da assinatura
   calculada ou de qualquer token — nem em nível debug.
3. **Fase 1 sem chamadas reais.** Só adapters fake (`FakeHubSpotClient`, `FakeMetaClient`),
   fixtures de payload (Meta `messages`/`statuses`, HubSpot `OUTGOING_CHANNEL_MESSAGE_CREATED`)
   e testes — incluindo verificação de `X-Hub-Signature-256` contra fixture.

## Plano de fases (lembrete)

- **Fase 0** (esta) — sem código.
- **Fase 1** (aprovada em 2026-10-12) — scaffold (server + projeto HubSpot), Docker Compose,
  migrations, healthcheck, webhooks com validação de assinatura, fila, adapters fake, testes.
  Sem chamar APIs reais.
- **Fase 2** (aprovada em 2026-10-12, com correções) — fluxo de entrada (Meta → HubSpot) e
  saída (HubSpot → Meta) de texto, idempotente via claim-então-mark, com fakes e testes. Sem
  chamar APIs reais.
- **Fase 3** (implementada em 2026-10-12, texto validado ponta a ponta em 2026-11-28, ver
  [status](status.md)) — adapters reais
  (Meta e HubSpot) atrás das mesmas portas, `boss.work()` ligado com `batchSize: 1`, scripts
  de smoke test manuais. `META_CLIENT_MODE`/`HUBSPOT_CLIENT_MODE` seguem em `"fake"` por
  padrão — nada dispara sozinho.
- **Fases seguintes** — mídia/áudio, status, templates, ações de workflow, contact properties.


## Espelhamento de saídas na Caixa de Entrada

Com `ZAPSPOT_INBOX_PORTAL` ativo, o Inbox web utiliza o mesmo histórico, janela de
atendimento, consentimento e fila de mídia do card. A lista cruza contatos que têm
mensagens no Postgres com uma leitura em lote dos proprietários no CRM. Cada acesso ao
histórico, anexo ou envio revalida a carteira. O piloto usa uma chave individual aleatória
por ID de usuário da HubSpot e guarda apenas seu hash na configuração. A sessão assinada
expira em oito horas. Remover ou rotacionar o hash invalida a sessão nas novas requisições.

O worker pode espelhar texto e templates de todo o portal piloto. Quando a pasta privada da
HubSpot estiver configurada, o worker também publica a gravação enviada à Meta. Os bytes
são enviados como `PRIVATE`, o ID do arquivo é persistido e o post da mensagem usa
`fileUsageType: VOICE_RECORDING`. Uma repetição do post reutiliza o ID do arquivo. Gravações
saem como OGG/Opus com `audio.voice: true`. A configuração antiga de espelhamento por
contato continua aplicável em outros portais. O espelhamento de mídia inbound está pendente.

O Postgres é o histórico compartilhado. Para texto e modelos novos do card e de
workflows, uma linha com aceite da Meta e sem ID da HubSpot é a pendência
de espelhamento. O worker do piloto consulta a base a cada cinco segundos,
sem depender de enfileiramento após o aceite. A reserva é atômica, vence em
dois minutos e pode ser retomada após uma queda. Registros anteriores à
migration ficam fora do espelhamento automático. A publicação usa
`OUTGOING` e `integrationIdempotencyId=zapspot-{messageId}`. O worker
persiste o ID retornado e só chama a Custom Channels API neste trecho.

Um webhook identificado pelo ID retornado é processado sem chamar a Meta.
Enquanto falta o resultado de uma publicação, o pg-boss adia em 30 segundos
os webhooks daquele número e canal. Rejeições HTTP determinísticas liberam
essa espera se nenhuma tentativa anterior tiver deixado resultado incerto.
Se a HubSpot rejeitar o replay da chave sem devolver o ID original, a
pendência exige reconciliação manual antes de liberar eventos desse número.
A resposta real da HubSpot ao replay ainda precisa ser verificada no portal piloto.

Com `DELIVERY_IDENTIFIER`, a HubSpot exige um thread aberto para publicar
uma saída. Um thread fechado deixa a publicação pendente. A abertura do
thread continua sob controle da equipe no Inbox. O card e a ação de texto
livre seguem sujeitos à janela independente da Meta. As propriedades do
contato piloto são reconciliadas a cada 15 segundos do mesmo histórico e
continuam a usar a flag separada de transcrição.

No piloto de 2026-11-29, a API retornou um ID válido para cada saída espelhada e
a Conversations API confirmou que as duas estavam em um thread diferente do
thread usado para a chegada de texto real e o envio nativo. O thread antigo
estava aberto e sem associação ao contato. O thread do espelho estava associado
ao contato. Referenciar a mensagem inbound do thread antigo em `inReplyToId`
foi aceito, mas manteve a saída no segundo thread. A evidência não identifica
qual regra interna levou a HubSpot a escolher o segundo thread. A verificação
deve comparar os IDs de thread e não apenas a aceitação da API.

Referência consultada em 2026-11-29. [Custom Channels API da HubSpot](https://developers.hubspot.com/docs/api-reference/latest/conversations/custom-channels/guide).

### Participantes do thread

Com `DELIVERY_IDENTIFIER`, o ZapSpot publica os mesmos dois números nos
dois sentidos. Na entrada, usa o telefone canônico em `contacts_map` como
remetente e o telefone registrado em `channel_accounts` como destinatário.
Na saída, o canal é remetente e o contato é destinatário. Usar o telefone
canônico mantém o identificador consistente quando a Meta e a CRM usam
variantes brasileiras com e sem o nono dígito.

No piloto de 2026-11-29, a Conversations API confirmou que uma entrada real
do WhatsApp, o espelho da saída do card e a resposta pelo Inbox ficaram no
mesmo thread associado ao contato. A Meta confirmou uma entrega por saída.
Os threads anteriores continuam no Inbox. Para ampliar o piloto, repetir
a verificação com um contato sem thread anterior.

Referência. [Custom Channels API](https://developers.hubspot.com/docs/api-reference/latest/conversations/custom-channels/guide#specifying-a-threading-model).


### Reabertura de conversa fechada

Para novas entradas de texto, o backend guarda o `conversationsThreadId`
retornado pela Custom Channels API. A chave local continua sendo o contato
e a conta de canal no tenant. Uma entrada atrasada não substitui a referência
confirmada por uma entrada mais recente.

No contato configurado em `HUBSPOT_REOPEN_THREAD_CONTACT`, com OAuth
`conversations.write`, o backend consulta o thread antes de publicar uma
entrada recente de texto ou espelhar uma saída manual recente do card.
Solicita `status: OPEN` apenas se a conversa estiver fechada e o
contato e a conta de canal coincidirem. Quando a reabertura é indisponível,
a publicação segue pela regra normal da HubSpot. A operação mantém separado
o status da conversa no Inbox do estado da janela de atendimento da Meta.
A nova entrada abre a janela da Meta pela regra já existente. Mídia e
ações de workflow seguem o próprio fluxo.

A API da HubSpot foi consultada em 2026-11-29. [Conversations API](https://developers.hubspot.com/docs/api-reference/latest/conversations/conversations/guide#update-or-restore-threads).
