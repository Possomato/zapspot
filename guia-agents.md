# Instale o ZapSpot com uma IA

Este é o procedimento de instalação e verificação para desenvolvedores e
agências HubSpot. Leia também [AGENTS.md](AGENTS.md) e [o estado atual](docs/status.md).
A IA executa as etapas técnicas; o operador autoriza os apps nos navegadores e
preenche os segredos localmente. Não há site de onboarding.

## 1. Confira o ambiente e combine o destino

Identifique sistema operacional, versão do Node, acesso ao Postgres, domínio,
proxy HTTPS e portal/número de teste antes de alterar a infraestrutura.
Não substitua uma instalação existente nem reutilize seu banco sem confirmar
o destino. Use somente ativos de teste durante este procedimento.

Requisitos:

- Node.js 22.13+, npm, Git e Postgres 16+ acessível pela aplicação. Para anexos,
  instale também `ffmpeg`. A aplicação não requer Redis.
- Uma origem HTTPS estável para webhooks, card e workflows, por exemplo
  `https://zapspot.example.com`. O operador escolhe provedor, supervisor e proxy.
- Conta de desenvolvedor HubSpot, CLI `hs` compatível com o projeto, um app
  OAuth próprio e portal de teste autorizado na distribuição privada do app.
  Confirme Custom Channels e os escopos do manifesto no plano da conta. A
  divergência Professional/Enterprise ainda precisa ser resolvida em teste.
- App Meta próprio, portfólio empresarial, WABA, número e destinatário de
  teste, com usuário do sistema administrador atribuído aos ativos.

Se estiver atualizando a versão com assistente web, copie o valor de
`HUBSPOT_SITE_ALLOWED_PORTALS` para `HUBSPOT_PORTAL_ID`. As variáveis de site,
Basic Auth e Next foram removidas. Preserve banco, chave e credenciais existentes.

Uma instância atende um portal e um número. Agências operam instâncias
separadas por empresa. A hospedagem é livre; se quiser containers, o operador
cria sua configuração. O repositório não distribui Dockerfile nem Compose.

## 2. Prepare o código, o banco e os segredos

Na raiz do checkout:

```sh
npm ci
umask 077
# Execute apenas se .env ainda não existir; preserve uma configuração existente.
cp -n .env.example .env
chmod 600 .env
```

Peça ao operador que preencha `.env` em editor local ou pelo gerenciador de
segredos. Nunca peça tokens pelo chat, imprima `.env`, passe segredos em
argumentos, registre URLs com credenciais ou habilite logs HTTP completos.
Gere uma chave de 32 bytes em base64 para `ENCRYPTION_KEY` e segredos aleatórios
independentes para os webhooks. Grave-os diretamente no arquivo/cofre, sem
imprimir seu conteúdo na conversa. Preserve a chave original em atualizações.

Crie um banco dedicado, vazio, e um papel com acesso ao schema da aplicação e
ao schema `pgboss`. As migrações iniciais usam `pgcrypto`; se o provedor exigir,
peça ao administrador para disponibilizar a extensão. Não use banco de produção.

Preencha `DATABASE_URL`, `PUBLIC_BASE_URL`, `ENCRYPTION_KEY` e os valores de
HubSpot/Meta conforme `.env.example`. `ZAPSPOT_DATABASE_URL`, quando definido,
substitui `DATABASE_URL` tanto no runtime quanto nas migrações da raiz.
Comece com `HUBSPOT_CLIENT_MODE=fake` e `META_CLIENT_MODE=fake`.

```sh
npm run migrate:up
npm run setup -- check
npm run build
npm start
```

`npm start` carrega `.env` e executa API e worker juntos. `npm run dev` faz o
mesmo em modo de desenvolvimento. Outra opção é injetar as variáveis pelo
supervisor e executar `node server/dist/index.js` a partir da raiz.

Em outro terminal:

```sh
curl -fsS http://127.0.0.1:3000/health
curl -fsS http://127.0.0.1:3000/ready
curl -fsS http://127.0.0.1:3000/health/sync
```

`check` valida configuração, chave e migrações locais; não chama provedores.
Os probes mostram processo, schema/filas e sincronização. Nenhum deles comprova
entrega de mensagens. `/` retorna 404: não existe página inicial.

## 3. Prepare o HTTPS e publique seu app HubSpot

Encaminhe a origem pública para a API, porta 3000 por padrão. Restrinja o
acesso direto à porta no firewall e publique somente pelo proxy HTTPS.
Preserve corpo, URL e cabeçalhos de assinatura. Não registre corpos, query
strings, cabeçalhos de autenticação ou o caminho secreto do webhook do canal.
Confirme `/ready` pela origem HTTPS.

```sh
npm run configure:hubspot -- https://zapspot.example.com
git diff -- hubspot-project
```

O comando atualiza a origem da API no manifesto, card e workflows. OAuth
mantém callbacks local e público; links de documentação/suporte apontam ao
GitHub. Configure `supportEmail` no manifesto com o contato do operador.

Autentique `hs` na conta de desenvolvimento da empresa e confira o alias.
Substitua `CONTA_DEV` e `ID_DO_BUILD` pelos valores efetivos:

```sh
cd hubspot-project
hs project validate --account CONTA_DEV
hs project upload --account CONTA_DEV --skip-auto-deploy
hs project deploy --account CONTA_DEV --build ID_DO_BUILD
cd ..
```

Autorize o portal de teste na distribuição privada. Configure no `.env`
`HUBSPOT_APP_ID`, `HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET` e
`HUBSPOT_PORTAL_ID`. Não use as credenciais do autor do projeto.

## 4. Autorize a HubSpot sem site

Altere deliberadamente `HUBSPOT_CLIENT_MODE=real`. O comando solicita os
escopos do Inbox/card, propriedades e workflows; o portal precisa suportá-los.
Files e Leads são opcionais e dependem do consentimento e do plano.

Para teste na própria máquina, use
`HUBSPOT_OAUTH_REDIRECT_URI=http://localhost:3104/oauth/callback` e
`NODE_ENV=development`. A CLI e o navegador devem estar na mesma máquina.
O manifesto já inclui esse callback. Para teste via SSH, pode-se encaminhar
localmente a porta 3104 para a porta loopback correspondente no servidor.

Fora de testes localhost, use
`HUBSPOT_OAUTH_REDIRECT_URI=https://zapspot.example.com/oauth/callback`.
Configure no proxy **apenas `/oauth/callback`** para `127.0.0.1:3104`
(`ZAPSPOT_SETUP_CALLBACK_PORT`). O restante continua na porta da API.
A CLI abre um receptor temporário; o runtime não expõe rotas OAuth. Mantenha a
mesma URI configurada depois da instalação para as renovações dos tokens.

```sh
npm run setup -- oauth --apply
```

Abra a URL exibida no navegador e autorize o portal configurado. O receptor
valida `state`, troca o código e fecha. A confirmação válida é a do terminal,
pois receber o callback não garante sucesso na troca. Tokens são criptografados
no banco e o provisionamento é enfileirado. Com o runtime em modo real ativo,
o worker cria propriedades e, se Files foi concedido, a pasta de mídia.

```sh
npm run setup -- status
# Para repetir provisionamento após corrigir uma falha:
npm run setup -- provision --apply
```

`status` lê somente o banco. Não confirma validade atual dos tokens nos
provedores nem entrega ponta a ponta.

## 5. Registre o canal do app uma vez

Consulte a [documentação oficial de Custom Channels](https://developers.hubspot.com/docs/api-reference/latest/conversations/custom-channels/guide).
Antes de criar, confira se o app já tem um canal e reutilize-o. Essa API usa
chave de desenvolvedor e App ID, não o token OAuth do portal. Use um cliente
local confiável, sem logs de URL/corpo; nunca coloque a chave na conversa.

Para criar, envie `POST` para
`https://api.hubapi.com/conversations/custom-channels/{versão}` com `hapikey`
e `appId` na query. Leia a versão de `HUBSPOT_CUSTOM_CHANNELS_API_VERSION`.
O corpo é:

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

Substitua o marcador com `HUBSPOT_CHANNEL_WEBHOOK_SECRET` localmente. A doc
permite consultar/atualizar o canal com `GET`/`PATCH` no mesmo caminho, usando
`hapikey`, `appId` e `channelId` na query. Confirme o `webhookUrl` remoto.
Se a criação falhar ou sua resposta se perder, confira o estado remoto antes
de repetir; não crie um segundo canal automaticamente.

Preencha `HUBSPOT_CHANNEL_ID` com o ID confirmado e importe-o no banco:

```sh
npm run setup -- channel --apply
```

Esse comando **somente salva o canal localmente**; não registra nem corrige o
webhook remoto. A assinatura v3 desse callback continua pendente de confirmação;
com a flag desligada, o segredo no caminho protege a rota.

## 6. Conecte o WhatsApp e o Inbox

Configure `META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN` e os
campos `META_BUSINESS_ID`, `META_WABA_ID`, `META_PHONE_NUMBER_ID`,
`META_SETUP_TOKEN` e, se já existir, `META_SETUP_PIN` no `.env` local.
Use token de usuário do sistema administrador do app com ativos atribuídos e
permissões `whatsapp_business_messaging`, `whatsapp_business_management` e
`business_management`. Ligue deliberadamente `META_CLIENT_MODE=real`.

```sh
npm run setup -- whatsapp --apply
```

O comando valida app, token e ativos, assina a WABA e registra o número. O
PIN é preservado criptografado antes do registro para permitir nova tentativa.
Se o número já tiver PIN, informe o existente. Uma instalação aceita um número;
migrar para outro exige um procedimento próprio, não troca automática.

No painel Meta, configure o callback
`https://zapspot.example.com/webhooks/meta`, o verify token da instância e o
campo `messages`. Confira também overrides do número e da WABA e se apontam
para a instância correta. Não confunda registro do número com verificação e
liberação da empresa. Instalar o código não elimina exigências das plataformas.

```sh
npm run setup -- inboxes --apply
```

Escolha o Inbox e grave seu ID em `HUBSPOT_INBOX_ID`. Depois:

```sh
npm run setup -- connect --apply
npm run setup -- status
```

A conexão reutiliza a conta do canal existente quando compatível e impede
vincular o mesmo número a outro Inbox inadvertidamente. Reinicie o runtime
após alterar as variáveis. Remova `META_SETUP_TOKEN` do ambiente do serviço
quando concluir: o runtime resolve o token criptografado da conexão no banco.
Guarde os segredos de instalação no cofre para futuras reconexões.

## 7. Habilite o que for usar e faça o aceite

- Card: `HUBSPOT_CONTACT_CARD_ENABLED=true`, adicione o card ao layout do CRM.
  O acesso depende do proprietário do contato ou dos gestores configurados em
  `HUBSPOT_CONTACT_CARD_MANAGERS` (`portalId:userId`, separados por vírgula).
- Anexos/voz: `WHATSAPP_MEDIA_ENABLED=true`, `ffmpeg` instalado, permissões
  `files.read` e `files.write` concedidas e pasta provisionada.
- Workflows: `HUBSPOT_WORKFLOW_TEMPLATE_PILOT_PORTAL` com o portal de teste.
  Configure e teste as ações nativas. Card/workflows espelham as saídas para
  o portal único indicado em `HUBSPOT_PORTAL_ID`.
- Reabertura de thread e atualização de propriedades seguem limitadas aos
  contatos indicados em `HUBSPOT_REOPEN_THREAD_CONTACT` e
  `HUBSPOT_ZAPSPOT_PROPERTY_CONTACT`. Não assuma habilitação para toda a base.

Envie uma mensagem do destinatário autorizado ao número de teste. Confirme
entrada no Inbox da HubSpot, responda por ele dentro da janela da Meta e
confira a entrega no aparelho ou recibo `delivered` assinado. Um HTTP 200 com
ID comprova aceitação, não entrega. Teste card com proprietário e usuário fora
da carteira e confirme o espelhamento no mesmo thread. Teste mídia, templates
e workflows somente quando habilitados. Não envie mensagens sem autorização.

Registre separadamente: testes locais, chamadas isoladas e aceite integrado.
Use o [roteiro de smoke tests](server/scripts/smoke/README.md) para diagnóstico;
seus scripts legados têm credenciais e caches próprios e não substituem o setup.

## 8. Opere, atualize e prepare publicação

Mantenha o processo Node ativo com o supervisor escolhido. O padrão executa
API e worker juntos; os argumentos `--http-only` e `--worker-only` permitem
separação quando necessária. Monitore readiness, sincronização e falhas da fila.

Faça backups regulares do Postgres e guarde `ENCRYPTION_KEY` e a configuração
em cofre separado. Teste restauração em banco isolado com adapters fake.
Antes de atualizar, faça backup, pare a aplicação, atualize o código, execute
`npm ci`, `npm run migrate:up`, `npm run build` e reinicie. Não regenere a chave.

Para publicar open source: mantenha a licença MIT, confira o conteúdo e o
histórico Git por segredos, dados do piloto e arquivos específicos do operador,
revogue credenciais expostas e valide uma instalação limpa antes de mudar a
visibilidade. Publicar este código não publica um app no Marketplace nem
aprova a empresa na Meta. `dev-inbox-web` é uma variante preservada; não a
altere nem a mescle durante tarefas da main.

Fontes oficiais: [OAuth HubSpot](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/oauth/working-with-oauth),
[Custom Channels](https://developers.hubspot.com/docs/api-reference/latest/conversations/custom-channels/guide),
[registro do número Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration).
Reconfirme versões e requisitos antes de instalar; os comandos de setup não
fazem downgrade de permissões, migração de produção ou liberação de contas.
