# ZapSpot — guia para agentes

ZapSpot é uma integração self-hosted entre a WhatsApp Cloud API e o Inbox da
HubSpot via custom channel. Cada empresa opera sua instalação, domínio, banco,
app OAuth HubSpot, app Meta e número WhatsApp. O runtime preserva o isolamento
por tenant. Use o [guia de instalação por IA](guia-agents.md) para configurar a
instância e seus apps.

A equipe recebe e responde pelo Inbox da HubSpot e pode usar o card do CRM
e os workflows da HubSpot. Instagram Direct e Facebook Messenger ficam para
uma decisão futura do Boni.

Dono do projeto: Boni, dev HubSpot (Node.js/TypeScript). Respostas em pt-BR, concisas e
decisivas. Código, nomes de arquivos e identificadores em inglês.

## Instalação por IA

Para instalar, configurar, verificar ou atualizar uma instância, siga
[guia-agents.md](guia-agents.md). Ele é a fonte do procedimento operacional.
O projeto distribui a integração Node.js e usa Postgres. A hospedagem e o uso
de containers são decisões do operador. Não recrie site de onboarding nem
Inbox web na main. A variante web é preservada em `dev-inbox-web`; não a altere
como parte de tarefas da main.

## Como retomar em qualquer chat

1. Leia [docs/status.md](docs/status.md) para saber onde o trabalho parou e qual é o próximo passo.
2. Consulte [docs/architecture.md](docs/architecture.md) para decisões técnicas e
   [o roteiro de smoke tests](server/scripts/smoke/README.md) para validação manual.
3. Confira o código e a evidência antes de tratar uma anotação antiga como estado atual.
4. Ao encerrar uma sessão que mudou código, decisões ou verificações, atualize
   `docs/status.md` na mesma sessão. Substitua informações superadas em vez de acumular
   diários de chat. Registre a data, o que mudou, o que foi verificado, os bloqueios e um
   próximo passo concreto. Separe testes locais, chamadas isoladas e validação ponta a ponta.
   Preserve detalhes técnicos na arquitetura ou no roteiro correspondente. Nunca inclua
   tokens, segredos, conteúdo de `.env`, dados de clientes ou URLs com credenciais.

## Regras de trabalho (não negociáveis)

- Entregar arquivos completos, não trechos soltos. Mudanças em código existente devem ser
  mínimas e cirúrgicas — nunca refatorar o que não foi pedido.
- Preferir soluções nativas da HubSpot (inbox, workflows, propriedades, delays/ramificações
  nativos). Só codificar o que a HubSpot não faz nativamente.
- Nunca inventar endpoints, campos ou versões de API. Antes de implementar qualquer
  integração, confirmar na documentação oficial:
  - HubSpot: https://developers.hubspot.com/docs/llms.txt
  - Meta (WhatsApp Cloud API): https://developers.facebook.com/documentation/business-messaging/whatsapp/llms.txt
  Se algo estiver incerto na doc, dizer isso explicitamente em vez de supor.
- Nunca usar credenciais reais. Manter `.env.example` atualizado. Adapters fake/mock nos
  testes. Nunca logar tokens ou segredos (nem em debug).
- Nunca tocar em contas de produção. Apenas conta de desenvolvedor/teste da HubSpot e número
  de teste da Meta.
- Não fazer engenharia reversa de produtos concorrentes. Usar apenas documentação pública.
- Sem features, abstrações ou validações especulativas além do que a fase atual pede. Três
  linhas parecidas > abstração prematura.

## Versões de API confirmadas (ver docs/architecture.md para fontes e data da checagem)

- HubSpot Conversations Custom Channels API: `2026-09` (alias `latest`).
- HubSpot Automation Actions (workflow actions) v4 + callbacks: `2026-09`.
- HubSpot Files API: atual `2026-09` (`files/2026-09/files`; corrigido de `v3`).
- HubSpot CRM Objects (contacts, search e create): `2026-09`.
- Meta Graph API / WhatsApp Cloud API: `v26.0` (checado em 2026-10-12; Meta lança versões
  novas a cada poucos meses — reconfirmar antes de ir a produção).

Essas versões devem ser reconfirmadas se o trabalho for retomado muito depois da data acima.
Nunca hardcoded no código — sempre lidas via env (`config/env.ts`).

## Pré-requisitos a validar antes do piloto

- Tier da conta HubSpot: tratamos como **Professional** (Sales Hub ou Service Hub). Ainda não
  confirmado pelo Boni com a conta de teste real — validar antes de qualquer piloto com
  cliente, pois a doc tem contradição entre Professional e Enterprise (ver docs/architecture.md, item d.7).
- Assinatura do `webhookUrl` do custom channel: esquema v3 não confirmado para essa rota.
  Fica atrás da flag `HUBSPOT_CHANNEL_SIGNATURE_VALIDATION_ENABLED` (default `false`); enquanto
  desligada, a rota depende do segredo do app na URL. Nunca logar segredo, assinatura ou
  token, em nenhum nível de log.

## Stack

Node.js 22.13+, TypeScript estrito, Fastify, Postgres, pg-boss (fila, sem Redis), Zod, Vitest,
pino. Node.js e Postgres locais ou gerenciados; hospedagem livre.

## Arquitetura prevista (resumo)

Para distinguir decisões de arquitetura de funcionalidades já entregues, consulte [o estado atual](docs/status.md).

- Multi-tenant: tenant = `portalId` da HubSpot.
- Tokens OAuth (HubSpot) e tokens da Meta criptografados em repouso (AES-256-GCM).
- Contato com chave dupla: telefone (E.164) e WhatsApp BSUID (`CHANNEL_SPECIFIC_OPAQUE_ID`).
  Quando não há telefone, usar `associateWithContactId` com contato já existente (criar via
  CRM API antes de enviar a mensagem ao custom channel).
- Modelo interno de mensagem independente dos formatos Meta e HubSpot.
- Fila entre webhooks e processamento (pg-boss). Idempotência por `wamid` (Meta) e
  `integrationIdempotencyId` (HubSpot). Tabela de eventos de webhook recebidos (raw payload).
- Validação de assinatura: `X-Hub-Signature-256` (Meta, HMAC-SHA256 com o app secret) e
  assinatura dos webhooks da HubSpot (v3, HMAC-SHA256 com o client secret + timestamp) —
  ver riscos em docs/architecture.md sobre se o `webhookUrl` do custom channel usa o mesmo
  esquema dos webhook subscriptions genéricos.
- Pipeline de mídia isolado: baixar da Meta → transcodificar (ffmpeg) → subir na Files API da
  HubSpot, e o caminho inverso.
- Padrão ports/adapters: `HubSpotClient` e `MetaClient` atrás de interfaces, com
  implementação real (`Real*Client`) e fake, escolhida em runtime por
  `META_CLIENT_MODE`/`HUBSPOT_CLIENT_MODE` (default `"fake"` — só muda para `"real"` de
  propósito). Chamadas reais de setup (registrar canal, OAuth) só acontecem via scripts em
  `server/scripts/smoke/`, rodados manualmente, nunca por teste/CI.
- Ganchos vazios, sem implementação: `AgentHook` (IA responde mensagens) e módulo de
  chamadas (Calling API).

## Escopos esperados

- HubSpot: `conversations.custom_channels.read`, `conversations.custom_channels.write`,
  `conversations.read`, `crm.objects.contacts.read`, `crm.objects.contacts.write`,
  `automation` (para callbacks de ações assíncronas), mais o que as ações de workflow
  exigirem.
- Meta: `whatsapp_business_messaging`, `whatsapp_business_management`, `business_management`.

## Fases

Ver docs/architecture.md para plano de fases e decisão de parar ao fim de cada uma para
revisão do Boni.
