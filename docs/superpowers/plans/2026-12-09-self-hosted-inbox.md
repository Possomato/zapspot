# ZapSpot self-hosted and editable Inbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar instalação independente documentada e Inbox que consulta e edita o CRM real.

**Architecture:** Reaproveitar Fastify, OAuth, fila, mensagens e UI existentes. Substituir Embedded Signup por configuração direta autenticada e acrescentar adapter CRM com autorização por contato e associação.

**Tech Stack:** Node.js 22+, TypeScript estrito, Fastify, Postgres, pg-boss, Zod, Vitest, Next.js.

**Spec:** `docs/superpowers/specs/2026-12-09-self-hosted-inbox-design.md` (aprovada).

## Global Constraints

- Uma empresa/portal Inbox por instalação; apps e dados pertencem à empresa.
- Código e identificadores em inglês; interface e documentação em pt-BR.
- Não operar produção, credenciais reais ou APIs autenticadas nesta execução.
- Versões via ambiente; confirmar rotas/campos/escopos novos em documentação oficial antes de implementar.
- Defaults dos adapters continuam `fake`. Preservar migrações históricas e material local não versionado.
- Preservar UI e mensagens existentes; sem CRUD genérico, SSO, criação ou exclusão de registros.
- Não alterar visibilidade do GitHub nem escolher licença sem a decisão do Boni.

## Review Focus

- Instância sem Inbox ou sem credenciais precisa servir ajuda/estado, sem anunciar conexão concluída.
- Tentativa de configurar a instância por visitante, sessão forjada ou cross-origin deve falhar.
- Registro associado compartilhado exige política explícita: autorização pelo contato + associação atual, e proprietário somente por gestor.
- Mudança de responsável/associação entre abrir e salvar deve revogar o acesso na próxima requisição.
- Troca rápida de conversa, falha parcial do CRM e alteração concorrente não podem exibir nem sobrescrever silenciosamente os dados errados.

---

### Task 1: Instalação própria e retirada comercial

**Files:** `server/src/config/env.ts`, `server/src/index.ts`, `server/src/app.ts`, `server/src/routes/zapspot-site.ts`, `server/src/adapters/hubspot/site-onboarding.ts`, `server/src/application/connect-whatsapp.ts`, adapter Meta direto novo, `web/app/page.jsx`, `web/app/ajuda/`, `web/app/(legal)/`, `web/next.config.mjs`, `server/site/index.html`, `.env.example`, testes de onboarding/configuração e arquivos exclusivos de billing/Embedded Signup.

**Interfaces:**
- Consome configuração existente, OAuth, `createSiteInbox`, `PostgresTenantSetup` e conexão WhatsApp persistida.
- Produz assistente `/onboarding` protegido por admin, OAuth e conexão direta com token/IDs; portal específico configurado em ambiente.
- Preserva `WebInboxDeps` e serviços de mensagens; remove `billingAllowed` dos serviços e workers sem alterar seus demais contratos.
- Nova configuração `ZAPSPOT_ADMIN_PASSWORD` (mínimo 24 caracteres quando onboarding ativo); admin usa Basic Auth, sem cache, inclusive nas rotas OAuth e reconexão.
- Token Meta do system user é recebido por POST autenticado e cifrado; `META_APP_SECRET` permanece no ambiente. Validar app/token e vínculo número/conta; operações remotas mutáveis somente no submit explícito.

- [ ] Escrever testes para admin ausente/incorreto, POST cross-origin, validação do token e vínculo, conexão idempotente, indisponibilidade de setup e remoção de checkout/Stripe.
- [ ] Rodar os testes e observar falha pelo comportamento ausente.
- [ ] Implementar configuração direta, mantendo locks, criptografia e proteções existentes; preservar migrações antigas. Remover módulos de cobrança e Embedded Signup sem apagar o suporte a contas diretas.
- [ ] Reformular home/ajuda/legal para identificar a instância e operador; nenhuma cobrança ou compromisso em nome da Inob. Reaproveitar o visual, não redesenhar.
- [ ] Rodar testes focados, typechecks e suíte completa com Postgres descartável. Corrigir incompatibilidades de fixtures.
- [ ] Commit: `Replace hosted signup and billing with self-hosted setup`.

### Task 2: CRM real e editável no Inbox

**Files:** novo `server/src/adapters/hubspot/inbox-crm.ts`, novo `server/src/ports/inbox-crm.ts`, `server/src/adapters/db/postgres-web-inbox.ts`, `server/src/routes/web-inbox.ts`, `server/site/inbox.js`, `server/site/inbox.css`, `server/scripts/preview-inbox.ts`, manifesto HubSpot e escopos OAuth, testes CRM e Inbox.

**Interfaces:**
- Consome `HubSpotTokenStore`, `HUBSPOT_CRM_API_VERSION`, sessão/portal e `card.resolveContact` existentes.
- Acrescenta dependência `crm` ao Inbox, com leitura paginada e patch de objeto allowlisted; tipos exportados em `ports/inbox-crm.ts`.
- Rotas `/api/inbox/conversations/:contactId/crm` para leitura e `/api/inbox/conversations/:contactId/crm/:objectType/:recordId` para PATCH. Tipos aceitos: `contacts`, `deals`, `leads`, `companies`.
- Servidor resolve tenant e user, revalida propriedade do contato e associação para qualquer leitura/gravação. Gestores vêm do conjunto existente.
- Campos e regras são os da tabela da spec; formulário envia alterações e valores originais dos mesmos campos para detectar conflito antes do PATCH.
- Metadata para opções/labels/tipos/edição deve vir da HubSpot; erro parcial não interrompe mensagens. Não expor token, cache global sem tenant ou API fetch arbitrária.

- [ ] Confirmar e registrar docs oficiais de CRM objects, associações, propriedades, pipelines, owners, campos de Lead e escopos necessários.
- [ ] Escrever testes fake para leitura/gravação dos quatro objetos, paginação, associação removida, usuário de outra carteira, propriedade não permitida, owner por atendente, schema read-only e conflito.
- [ ] Rodar testes e observar falha antes da implementação.
- [ ] Implementar adapter e rotas com validação/erros, timeouts e acesso limitado; atualizar escopos e documentação de reautorização.
- [ ] Substituir dados fixos pelos resultados do endpoint; criar editores com salvar/cancelar, labels reais e proteção contra resposta atrasada após trocar de contato. Demo permanece explicitamente demo e exercita o mesmo contrato.
- [ ] Rodar testes focados, typechecks, suíte com Postgres e build web. Commit: `Connect Inbox CRM panels to live records and guarded editing`.

### Task 3: Pacote de instalação, README e integração final

**Files:** `README.md`, `docs/self-hosting.md`, `docker-compose.self-hosted.yml`, `.env.example`, `package.json`, utilitários de origem HubSpot e chave Inbox, manifestos, guias de smoke tests, `docs/architecture.md`, `docs/status.md`, CI se necessário.

**Interfaces:**
- Consome configuração/rotas finais das tarefas 1 e 2. Não reintroduzir billing ou Embedded Signup.
- Compose tem web/API/worker/Postgres e comando explícito de migração anterior ao boot; build local sem registry privado. Compose local existente continua utilizável para testes.
- Utilitário `configure-hubspot.ts` recebe origem HTTPS e atualiza manifestos localmente; nenhum upload/deploy automático. Utilitário de chave gera chave individual/hash sem credencial real.
- README descreve o que existe e limitações, sem afirmar licença open source já escolhida.

- [ ] Testar geração de origem completa (OAuth, cards, workflows, permittedUrls) e rejeição de origem com credenciais/path/query; observar RED.
- [ ] Implementar utilitários, Compose e env alinhados; URLs executáveis iniciais usam domínio de exemplo, sem apontar ao piloto.
- [ ] Escrever README curto com comandos corretos e guia detalhado; explicar permissões próprias do ZapSpot, edição por carteira, telefone de contato em leitura e requisitos/tier HubSpot sem promessa não confirmada.
- [ ] Validar instalação fake a partir de cópia limpa e migrações em Postgres descartável. Onde Docker não existir, validar Compose por parser e registrar a limitação de execução Docker.
- [ ] Conferir UI no navegador com fixtures: edição dos quatro objetos, troca rápida de conversa, erro parcial e mobile.
- [ ] Executar typechecks, builds, suíte completa e `git diff --check`; registrar evidência local, chamadas isoladas e ponta a ponta separadamente. Commit: `Document and package independent ZapSpot installations`.

## Finalização

- [ ] Revisão independente por tarefa e revisão final da branch; corrigir problemas relevantes e validar novamente somente o necessário.
- [ ] Publicar branch e PR draft no GitHub já autorizado, anexar PR a este chat. Sem merge, deploy ou mudança de visibilidade.
