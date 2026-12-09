# Instalação própria do ZapSpot

Cada instalação pertence a uma empresa e atende um portal HubSpot e um número
WhatsApp. Uma agência pode operar instâncias separadas com conta, apps, domínio,
credenciais e backups de cada empresa. O operador responde pelo acesso dos
atendentes, segurança da infraestrutura, dados e obrigações com HubSpot e Meta.
O ZapSpot não cobra mensalidade. Infraestrutura, plano HubSpot e uso da Meta
podem gerar custos para o operador.

## Antes de começar

- Docker com Compose v2, Git, Node.js 22+ e npm. Use uma conta de desenvolvedor
  HubSpot, um portal de teste autorizado com um Inbox de conversas e a CLI
  HubSpot compatível com a plataforma do projeto (`2026.09`).
- App Meta com WhatsApp Cloud API, portfólio empresarial, WABA, número e
  destinatário de teste. Use um administrador do portfólio com acesso aos ativos.
- Uma origem HTTPS estável. O exemplo usa `https://zapspot.example.com`. Aponte
  DNS e terminação TLS para o seu proxy reverso. Para as etapas locais, mantenha
  o serviço acessível apenas em loopback.
- Confirme o acesso do portal a Custom Channels e aos escopos do manifesto,
  inclusive workflows solicitados pelo assistente. A documentação do canal e a
  matriz por tier divergem entre Professional e Enterprise. O requisito mínimo
  ainda precisa de confirmação em conta de teste. Leads é uma autorização
  opcional. [Guia de Custom Channels](https://developers.hubspot.com/docs/api-reference/latest/conversations/custom-channels/guide) ·
  [APIs por tier](https://developers.hubspot.com/docs/developer-tooling/platform/apis-by-tier).

## 1. Suba o ambiente local com adapters fake

Na raiz do checkout, prepare o arquivo local com permissões restritas:

```sh
umask 077
cp .env.example .env
openssl rand -hex 32
openssl rand -base64 32
```

Use a primeira saída para `POSTGRES_PASSWORD` e a segunda para `ENCRYPTION_KEY`.
A senha do banco deve estar em hexadecimal para uso na URL interna. Mantenha
`META_CLIENT_MODE=fake` e `HUBSPOT_CLIENT_MODE=fake`.

```sh
docker compose -f docker-compose.self-hosted.yml config --quiet
docker compose -f docker-compose.self-hosted.yml up --build -d
docker compose -f docker-compose.self-hosted.yml ps -a
curl -fsS http://127.0.0.1:8080/ready
```

O serviço `migrate` aplica todas as migrações no Postgres saudável e deve
terminar com código zero. A API e o worker aguardam esse resultado. A API
recebe requisições e enfileira eventos. O worker executa os jobs. O frontend
publica apenas `127.0.0.1:8080`, ajustável por `ZAPSPOT_WEB_PORT`. API, worker
e Postgres ficam na rede interna do Compose. As imagens da aplicação são
construídas no checkout. O Compose de desenvolvimento `docker-compose.yml`
continua disponível para subir apenas o banco local.

A home local deve abrir em `http://127.0.0.1:8080`. O modo fake verifica o
ambiente e mantém o assistente indisponível. Para interagir com o Inbox e o
editor usando dados sintéticos, siga [a demonstração](../README.md#experimente-localmente).

## 2. Prepare a origem e o projeto HubSpot

Configure o proxy HTTPS para encaminhar a origem inteira para
`http://127.0.0.1:8080`. Preserve a URL e o corpo das requisições e os
cabeçalhos `Authorization`, `Origin` e de assinatura. Deixe os caminhos de
webhook acessíveis às plataformas e exclua os caminhos sensíveis, query strings,
corpos e cabeçalhos de autenticação dos logs do proxy e da observabilidade.
Confira `/ready` pela origem HTTPS.

```sh
npm ci
npm run configure:hubspot -- https://zapspot.example.com
git diff -- hubspot-project
```

O utilitário aceita somente uma origem HTTPS, com barra final opcional. Ele
atualiza callback OAuth, permissões de URL, card, ações de workflow e páginas
de suporte no checkout. Os callbacks locais para smoke tests permanecem.
Edite `config.support.supportEmail` em
`hubspot-project/src/app/app-hsmeta.json` com o contato do operador.

Autentique a CLI na conta de desenvolvimento da empresa. Nos comandos abaixo,
substitua `CONTA_DEV` pelo alias dessa conta e `ID_DO_BUILD` pelo build que
acabou de validar. O projeto contém um app OAuth de distribuição privada.

```sh
cd hubspot-project
hs project validate --account CONTA_DEV
hs project upload --account CONTA_DEV --skip-auto-deploy
hs project deploy --account CONTA_DEV --build ID_DO_BUILD
cd ..
```

Na configuração do app, copie o App ID, Client ID e Client Secret. Na
distribuição privada, autorize o portal de teste da empresa a instalar o app.
[Comandos do projeto HubSpot](https://developers.hubspot.com/docs/developer-tooling/local-development/hubspot-cli/project-commands) ·
[Autenticação da CLI](https://developers.hubspot.com/docs/developer-tooling/local-development/hubspot-cli/personal-access-key).

### Registre o canal personalizado

Uma vez por app, o administrador registra o canal via API de Custom Channels.
Envie `POST` para `/conversations/custom-channels/2026-09` em
`https://api.hubapi.com`, usando a versão de `HUBSPOT_CUSTOM_CHANNELS_API_VERSION`,
com a chave de desenvolvedor em `hapikey` e o ID do app em `appId`, na query.
Use um cliente de API local de confiança e desabilite logs da solicitação.
O webhook usa o valor de `HUBSPOT_CHANNEL_WEBHOOK_SECRET` em seu caminho.
Gere-o com `openssl rand -hex 32` e substitua o marcador abaixo, sem registrar
a URL resultante em documentação ou logs.

```json
{
  "name": "ZapSpot WhatsApp",
  "webhookUrl": "https://zapspot.example.com/webhooks/hubspot-channel/SEGREDO_DO_CANAL",
  "capabilities": {
    "deliveryIdentifierTypes": ["HS_PHONE_NUMBER"],
    "threadingModel": "DELIVERY_IDENTIFIER",
    "allowOutgoingMessages": true
  }
}
```

Guarde o ID do canal para diagnóstico. O assistente consulta o canal do app
e conecta a conta do número ao Inbox escolhido. Evite registrar vários canais
no mesmo app. A assinatura v3 desse callback específico ainda precisa ser
confirmada. Com `HUBSPOT_CHANNEL_SIGNATURE_VALIDATION_ENABLED=false`, o
segredo no caminho protege o callback. [Registro do canal e capacidades](https://developers.hubspot.com/docs/api-reference/latest/conversations/custom-channels/guide#register-your-custom-channel-in-hubspot).

## 3. Configure os serviços e abra o assistente

Preencha `.env` com os valores de teste da empresa:

| Variáveis | Valor |
| --- | --- |
| `PUBLIC_BASE_URL`, `HUBSPOT_OAUTH_REDIRECT_URI` | A mesma origem do manifesto, sem barra final na base. O callback termina em `/oauth/callback`. |
| `HUBSPOT_APP_ID`, `HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET` | Credenciais do app OAuth da empresa. |
| `HUBSPOT_CHANNEL_WEBHOOK_SECRET` | O segredo usado ao registrar o canal. |
| `META_APP_ID`, `META_APP_SECRET` | ID e segredo do app Meta da empresa. |
| `META_WEBHOOK_VERIFY_TOKEN` | Outro valor aleatório, gerado com `openssl rand -hex 32`. |
| `ZAPSPOT_OPERATOR_NAME` | Nome exibido na home e nas páginas da instância. |
| `HUBSPOT_SITE_ALLOWED_PORTALS` | Um único ID decimal do portal HubSpot de teste. |
| `ZAPSPOT_ADMIN_PASSWORD` | Senha administrativa exclusiva, com pelo menos 24 caracteres. |
| `HUBSPOT_SITE_ONBOARDING_ENABLED` | `true` para abrir o assistente. |
| `HUBSPOT_CLIENT_MODE`, `META_CLIENT_MODE` | Altere deliberadamente ambos para `real` para a integração de teste. |

Use as versões de API de `.env.example` como referência e verifique o suporte
nas plataformas antes de instalar. As variáveis `META_TEST_*`,
`HUBSPOT_TEST_*` e `HUBSPOT_DEVELOPER_API_KEY` servem aos scripts manuais.
O token Meta da conexão será informado no assistente.

```sh
docker compose -f docker-compose.self-hosted.yml up -d
docker compose -f docker-compose.self-hosted.yml ps -a
```

1. No app Meta, configure `https://zapspot.example.com/webhooks/meta` com
   `META_WEBHOOK_VERIFY_TOKEN` e habilite o campo `messages`. Se houver
   callbacks alternativos no número ou na WABA, confira se apontam para a sua
   instância. [Webhooks da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint).
2. Abra `/onboarding` pela origem HTTPS e entre com o usuário `admin`. Autorize
   o app HubSpot no portal configurado com um super admin ou usuário com
   permissão para instalar apps. Para usar anexos e espelhar áudio, conceda
   `files.read` e `files.write`. Para usar Leads, conceda os escopos opcionais.
3. Na etapa WhatsApp, informe os IDs do portfólio, da WABA e do número, e o token
   de usuário do sistema administrador emitido para o app da empresa. Atribua
   a WABA e as permissões `whatsapp_business_messaging`,
   `whatsapp_business_management` e `business_management`. Informe o PIN atual
   se o número já exigir verificação em duas etapas. Sem PIN prévio, o
   assistente pode gerar um durante o registro. Para reconectar, use os mesmos
   ativos. [Permissões da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/permissions).
4. Escolha o Inbox da HubSpot. A conta de canal ligada a esse Inbox faz parte
   do fluxo de mensagens mesmo quando a equipe usa o Inbox web do ZapSpot.
   Confira os estados do assistente e faça o teste de ida e volta abaixo.

## 4. Habilite o Inbox web se a equipe for usá-lo

Defina `ZAPSPOT_INBOX_PORTAL` como o mesmo portal do assistente,
`HUBSPOT_CONTACT_CARD_ENABLED=true` e `WHATSAPP_MEDIA_ENABLED=true`. Use os
adapters reais e mantenha o App ID e a origem HTTPS do passo anterior. Essas
dependências fornecem histórico, templates e áudio ao Inbox. Para exibir o card
no CRM também, adicione o card ZapSpot ao layout de Contatos na HubSpot.

Em um terminal privado, emita uma chave por pessoa, usando seu ID de **usuário
HubSpot** (diferente do ID de proprietário):

```sh
npm run --silent inbox:key -- 123456
```

Envie a primeira linha (chave) ao atendente por um canal privado. Cadastre a
segunda linha (`userId:hash`) em `ZAPSPOT_INBOX_USERS`, com vírgulas entre
entradas. Para revogar remova a entrada. Para trocar uma chave gere outra para
o mesmo usuário e substitua a entrada. Aplique alterações de `.env` com
`docker compose -f docker-compose.self-hosted.yml up -d`.

O atendente usa ID e chave em `/inbox` e vê os contatos da sua carteira. Gestores
configurados em `HUBSPOT_CONTACT_CARD_MANAGERS` (`portalId:userId`, separados
por vírgulas) têm acesso ao portal do Inbox e podem trocar o proprietário do
contato ou da empresa. Conceda acesso somente a pessoas autorizadas a editar o
CRM associado à sua carteira. O ZapSpot usa seu próprio controle de acesso e
o token OAuth do portal. As permissões individuais do CRM da HubSpot continuam
a valer na interface da HubSpot. Consulte [campos, permissões e reautorização](inbox-crm.md).

### Limites das integrações

- O telefone do contato é somente leitura no Inbox. Criação, remoção e vínculo
  dos registros ficam no CRM. Falhas de Leads por escopo ou tier ficam restritas
  ao painel desse objeto.
- Texto livre e voz dependem da janela de atendimento da Meta. Use templates
  aprovados e consentimento para iniciar mensagens fora da janela.
- `HUBSPOT_WORKFLOW_TEMPLATE_PILOT_PORTAL` habilita o worker de ações para o portal
  indicado. Cada ação ainda precisa ser configurada e testada na HubSpot.
- O espelhamento de texto do card e dos workflows depende do portal do Inbox web
  ou de `HUBSPOT_OUTBOUND_MIRROR_CONTACT` (`portalId:contactId`). Para áudio, use
  a pasta privada provisionada se disponível ou a pasta indicada em
  `ZAPSPOT_INBOX_AUDIO_MIRROR_FOLDER_ID` com a autorização Files do portal.
  Reabertura de thread e atualização de propriedades ficam limitadas aos
  contatos indicados em `HUBSPOT_REOPEN_THREAD_CONTACT` e
  `HUBSPOT_ZAPSPOT_PROPERTY_CONTACT`.

## 5. Faça o primeiro teste e opere a instância

1. Do destinatário autorizado, envie uma mensagem ao número de teste e confirme
   que aparece no Inbox da HubSpot. Responda pelo Inbox da HubSpot dentro da
   janela de atendimento e confirme a entrega no telefone. O retorno de um ID
   de mensagem pela Meta comprova aceitação, e o webhook `delivered` ou o
   aparelho confirma entrega.
2. Se usar o Inbox web, atribua o contato ao atendente de teste e abra a mesma
   conversa. Teste leitura, resposta, edição de um campo e recarga. Com um
   segundo atendente sem vínculo, verifique que o contato e seus associados
   ficam inacessíveis, inclusive por URL direta.
3. Valide cada fluxo opcional que habilitou. O checklist do assistente confirma
   configuração. O aceite ponta a ponta depende dos testes acima.

| Sintoma | Onde conferir |
| --- | --- |
| API indisponível | `docker compose -f docker-compose.self-hosted.yml ps -a`, logs de `migrate`, `api` e `worker`, status de `/ready` e `/health/sync`. |
| Instalação OAuth recusada | Conta de teste permitida, App ID, callback HTTPS idêntico, portal permitido e escopos do manifesto. Se mudou escopos, publique o manifesto e reautorize. |
| Assistente sem Inbox para escolher | Canal no app certo, número conectado e Inbox de conversas no portal autorizado. |
| Mensagem não chega | Verificação e assinatura do webhook, campo `messages`, overrides Meta, conta de canal, fila e recibo de entrega. |
| Inbox web desabilitado ou falha ao iniciar | Portal, usuários, card, mídia, adapters reais e credenciais do app. Se só Leads falhar, confira tier e escopos. |

### Backups e atualizações

O Postgres usa um volume persistente. Faça backup do banco com regularidade e
guarde separadamente a `ENCRYPTION_KEY` original e a configuração da instância
em um cofre. É a chave AES-256-GCM que permite abrir os tokens após restauração.
Proteja o dump como dado sensível e preserve as permissões do arquivo.

```sh
umask 077
docker compose -f docker-compose.self-hosted.yml exec -T postgres \
  pg_dump -U zapspot -d zapspot -Fc > zapspot-backup.dump
```

Teste a restauração num Postgres separado, antes de ativar API ou worker,
usando `pg_restore -U zapspot -d zapspot --exit-on-error` num banco vazio.
Mantenha serviços restaurados em modo fake durante a validação. Para atualizar,
faça backup, pare `web api worker` com `docker compose stop` usando o mesmo
arquivo de instalação, atualize o checkout e repita `up --build -d`. O Compose
aguarda as migrações antes de iniciar a API e o worker. Preserve o volume do
banco durante a atualização.

Para testes de endpoints isolados, use o
[roteiro manual de smoke tests](../server/scripts/smoke/README.md).
