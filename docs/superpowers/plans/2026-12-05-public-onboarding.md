# Onboarding público do ZapSpot: plano de implementação

> **Para Claude:** SUB-SKILL OBRIGATÓRIA: use superpowers:executing-plans para implementar este plano tarefa por tarefa.

**Objetivo:** qualquer visitante de `https://zapspot.pingodeluz.com` instala o ZapSpot na
própria conta HubSpot e sai com tudo pronto. Isso inclui as propriedades ZapSpot, a pasta
privada de arquivos, o número de WhatsApp conectado pelo Embedded Signup da Meta, o canal
ligado a um inbox escolhido e um checklist do que a HubSpot não deixa automatizar (card no
layout do registro).

**Arquitetura:** a instalação OAuth (`/oauth/install` → `/oauth/callback`) deixa de exigir a
lista de portais e enfileira um job idempotente `tenant-provision` no pg-boss. Esse job cria
as propriedades e a pasta e registra cada etapa em `tenant_setup`. O WhatsApp entra por
`/onboarding/whatsapp`, que roda o Embedded Signup no navegador. O servidor troca o `code`
por um token de negócio, inscreve o app na WABA, registra o número e grava a conexão
criptografada. Por fim, o usuário escolhe o inbox e o servidor conecta o channel account com
o token OAuth do portal. Todo envio para a Meta passa a usar o token da conexão do tenant,
nunca um token global.

**Stack:** Node 22, TypeScript estrito, Fastify, Postgres, pg-boss, Zod, Vitest. Do lado do
cliente, o JS SDK da Meta (`connect.facebook.net/en_US/sdk.js`).

[Estado atual](../../status.md) · [Arquitetura](../../architecture.md) · [Smoke tests](../../../server/scripts/smoke/README.md)

---

## 1. O que a pesquisa confirmou (2026-12-04)

Documentação oficial lida por subagentes. As fontes estão no fim da seção. Tudo marcado
**a confirmar** precisa ser checado na doc antes da tarefa correspondente.

### HubSpot

| Tema | Doc | Consequência para o ZapSpot |
|---|---|---|
| Distribuição | `private` + OAuth: até **10** contas na allowlist. `marketplace` + OAuth: até **25** instalações **sem listagem**, e qualquer conta instala pela URL. Sem limite depois de listado. | Hoje é `private`. Para o site público, mudar para `marketplace` no `app-hsmeta.json` e assinar o AUP. Até a listagem, o limite é 25 clientes. |
| App não verificado | A tela de instalação mostra um aviso, e o instalador precisa digitar "I accept the risk". | Avisar isso na página do onboarding até a listagem. |
| Listagem | Exige ≥ 3 instalações ativas e únicas, só OAuth, só os escopos usados, revisão manual em até 10 dias úteis, suporte, documentação de setup, termos e privacidade. | `support.documentationUrl` e `supportUrl` ainda apontam para `example.com`, o que é bloqueador da listagem. |
| Escopos | `requiredScopes` são obrigatórios. `optionalScopes` podem ser recusados. `conditionallyRequiredScopes` só são exigidos **quando entram no parâmetro `scope` da URL**. Quem instala precisa ser Super Admin ou ter acesso ao Marketplace. | Basta incluir `crm.schemas.*.write` e `automation` no `scope` da URL: ficam obrigatórios sem mexer no manifesto. |
| App cards | Não aparecem sozinhos. Super Admin ou quem tem permissão de customizar o layout do registro adiciona o card. Não há API para posicionar. | Vira um item manual do checklist, com link e instrução. |
| Ações de workflow | `isPublished: true` deixa a definição visível nas contas que instalaram o app. As nossas já estão `true`. | Nada a fazer, só conferir no portal novo. |
| Propriedades | Não há declaração de propriedades no projeto. O caminho é a CRM Properties API depois do OAuth (`crm.schemas.contacts.write`). | Já existe `provisionZapspotProperties`. Falta chamá-la na instalação. |
| Desinstalação | **Não existe** webhook de desinstalação documentado. | Detectar por `invalid_grant` no refresh do token e suspender o tenant. |
| Custom channel | Registrado **uma vez por app** (chave de desenvolvedor). Cada portal conecta um *channel account* com o próprio token OAuth (`POST …/{channelId}/channel-accounts` com `inboxId`, `name`, `deliveryIdentifier`, `authorized`). Os escopos `conversations.custom_channels.*` são "Sales Hub ou Service Hub **Enterprise**". | O modelo atual (`custom_channels` global, `channel_accounts` por tenant) já está certo. **O tier Enterprise contradiz o "Professional" do AGENTS.md** (item d.7): o Boni precisa decidir antes de abrir ao público. |

### Meta (WhatsApp Cloud API, Tech Provider)

| Tema | Doc | Consequência |
|---|---|---|
| Ser Tech Provider | Verificação do negócio + App Review com **Advanced Access** a `whatsapp_business_messaging` e `whatsapp_business_management`, com um vídeo por permissão. | Pré-requisito externo, feito pelo Boni (Fase 0). |
| Limite antes da revisão | Até 10 contas novas a cada 7 dias. Admins, desenvolvedores e testers do app testam o fluxo sem revisão. **Clientes reais só depois do Advanced Access.** | Dá para construir e testar tudo antes da aprovação. |
| Embedded Signup | `FB.login(cb, { config_id, response_type: 'code', override_default_response_type: true, extras: {...} })`. O evento `message` com `type: 'WA_EMBEDDED_SIGNUP'` traz `waba_id`, `phone_number_id` e `business_id` em `FINISH` (`CANCEL`/`ERROR` nos outros casos). O `code` vale 5 minutos. | Versão: a doc de implementação descreve a v4 (`extras: { setup: {} }`). A v5 (out/2026) usa `extras: { version: "v5" }`. **A confirmar:** qual usar. O plano assume v4, que é a documentada passo a passo. |
| Pós-signup | (1) `GET /{v}/oauth/access_token?client_id&client_secret&code` → token de integração do negócio. (2) `POST /{waba}/subscribed_apps`. (3) `POST /{phone}/register` com `messaging_product` e um `pin` de 6 dígitos, que vira o PIN de duas etapas. (4) O cliente cadastra o próprio meio de pagamento no WhatsApp Manager. | Tudo no servidor. O pagamento é do cliente (Tech Provider não compartilha linha de crédito). |
| Token | Token de *Business Integration System User*, por cliente. **Validade não declarada** na doc lida. Guardar como string opaca, sem tamanho máximo. | Guardar criptografado em `meta_waba_connections.access_token_enc` (já é `text`). Tratar 401 como "reconectar". |
| Webhooks | Por padrão vão todos para o callback do app. Dá para fazer override por WABA ou número. `account_update` vai sempre para o callback do app. | **O callback padrão do app Meta hoje aponta para um túnel antigo** (ver o roteiro do corte). Antes do primeiro cliente, apontar o callback do app para a VPS. |
| Coexistência | Um número que já usa o app WhatsApp Business pode entrar (evento `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`), e aí não precisa de `register`. | Fora do escopo agora. Tratar o evento como "não suportado ainda", com mensagem clara. |
| Domínio | O domínio da página precisa estar em *Allowed domains* e *Valid OAuth redirect URIs* do Facebook Login for Business, com "Login with the JavaScript SDK" e HTTPS obrigatório. | Configuração manual (Fase 0). |

**Fontes:** HubSpot: `apps/developer-platform/build-apps/app-configuration`,
`…/manage-apps-in-hubspot`, `…/authentication/oauth/working-with-oauth`,
`…/authentication/scopes`, `…/app-cards/overview`, `…/custom-workflow-actions`,
`…/configure-webhooks`, `list-apps/…/app-marketplace-listing-requirements`,
`api-reference/latest/conversations/custom-channels/guide`. Meta:
`whatsapp/embedded-signup/{overview,implementation,versions,onboarding-customers-as-a-tech-provider}`,
`solution-providers/{get-started-for-tech-providers,app-review,registering-phone-numbers}`,
`access-tokens`, `webhooks/override`.

**Ainda não confirmado (checar antes da tarefa que depende disso):**

1. O endpoint e o escopo para **listar inboxes** (Tarefa 8). Hipótese: Conversations Inbox &
   Messages API, `GET /conversations/v3/conversations/inboxes`, escopo `conversations.read`.
2. O endpoint para **criar pasta** na Files API `2026-09` (Tarefa 5).
3. Os escopos `crm.schemas.{companies,deals}.write` e o equivalente para **leads**.
4. Os campos do payload do webhook `messages` que identificam o cliente (hoje usamos
   `metadata.phone_number_id`, que já funciona no piloto).
5. Embedded Signup v4 ou v5.

## 2. O que já existe e será reaproveitado

- `server/src/routes/zapspot-site.ts`: `/onboarding`, `/oauth/install` (state assinado em
  cookie) e `/oauth/callback` (cookie de sessão assinado com o `portalId`).
- `server/src/adapters/hubspot/site-onboarding.ts`: troca do código, upsert de `tenants` e
  `hubspot_oauth_tokens` (recusa perda de escopo), `status()` e `HUBSPOT_SITE_ALLOWED_PORTALS`
  (obrigatório).
- `server/src/adapters/hubspot/zapspot-contact-properties.ts`: `provisionZapspotProperties(token, version, object)`, idempotente.
- `server/src/adapters/hubspot/hubspot-channel-admin.ts`: `connectChannelAccount`.
- `server/src/adapters/meta/meta-phone-registration.ts`: `register(phoneNumberId, pin)`.
- Tabelas `meta_waba_connections` (token criptografado, `phone_number_id` único) e
  `channel_accounts` (inbox e identificador de entrega por tenant).
- O card e as respostas do card já criam `RealMetaClient` com o token da conexão
  (`index.ts:95-103`, `:187`, `:198`), e a mídia de entrada também (`:325-340`).

**Pontos que hoje assumem um único cliente e precisam mudar:**

- `index.ts:313` + `:363`: o worker do canal HubSpot (respostas do Inbox → WhatsApp) usa o
  `metaClient` global com `META_ACCESS_TOKEN`.
- `ZAPSPOT_INBOX_AUDIO_MIRROR_FOLDER_ID`: uma pasta fixa do portal `52159134`.
- `HUBSPOT_SITE_ALLOWED_PORTALS` obrigatório e `distribution: "private"`.

## 3. Fase 0: pré-requisitos externos (Boni, manual)

Nada de código. Cada item é bloqueador de uma fase.

1. **Tier:** decidir entre Enterprise e Professional para os custom channels (contradição
   d.7). Se a doc disser Enterprise, a página de vendas e o onboarding precisam avisar isso.
2. **Meta Business Verification** da empresa dona do app Meta.
3. **Facebook Login for Business → Configurations:** criar a configuração a partir do modelo
   "WhatsApp Embedded Signup Configuration With 60 Expiration Token" e anotar o `config_id`.
4. **Client OAuth settings:** adicionar `zapspot.pingodeluz.com` em *Allowed domains* e em
   *Valid OAuth redirect URIs*, ativar "Login with the JavaScript SDK" e "Enforce HTTPS".
5. **Callback do app Meta:** trocar o callback padrão (túnel antigo) para
   `https://zapspot.pingodeluz.com/webhooks/meta`, assinar `messages` e `account_update`.
6. **App Review** (depois que a Fase 2 funcionar com usuários de teste): Advanced Access a
   `whatsapp_business_messaging` e `whatsapp_business_management`, com os dois vídeos.
7. **HubSpot:** assinar o AUP, trocar `support.documentationUrl`/`supportUrl` para páginas
   reais e criar um **segundo portal de teste** para validar a instalação "de fora".

## 4. Tarefas

Convenções para todas as tarefas:

- Postgres local de teste: `export LC_ALL=C`, porta 55432, `npx node-pg-migrate up -m migrations`.
- Rodar testes em `server/`: `npx vitest run <arquivo>`. Integração:
  `TEST_DATABASE_URL=postgres://zapspot@127.0.0.1:55432/zapspot npx vitest run <arquivo>`.
- Antes de cada commit: `npx tsc --noEmit` e a suíte inteira.
- Mensagem de commit terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Nenhum token, segredo ou `.env` em log, teste ou doc. Nos testes, `fetch` sempre falso.

---

### Fase 1: instalação HubSpot aberta e provisionamento

#### Tarefa 1: instalação aberta sem allowlist

**Arquivos:**
- Modificar: `server/src/config/env.ts` (regex de `HUBSPOT_SITE_ALLOWED_PORTALS`, regra da linha ~86)
- Modificar: `server/src/adapters/hubspot/site-onboarding.ts`
- Modificar: `.env.example`
- Teste: `server/test/unit/env.test.ts`, `server/test/integration/zapspot-site.test.ts`

Decisão: o valor `*` libera qualquer portal. A lista vazia continua proibida, para nenhum
deploy abrir a instalação por engano.

**Passo 1: testes que falham**

```ts
// env.test.ts
it("accepts '*' to open the site onboarding to any HubSpot account", () => {
  expect(parseEnv({ ...validEnv, HUBSPOT_SITE_ONBOARDING_ENABLED: "true", HUBSPOT_SITE_ALLOWED_PORTALS: "*" })
    .HUBSPOT_SITE_ALLOWED_PORTALS).toBe("*");
});
it("still rejects mixing '*' with portal ids", () => {
  expect(() => parseEnv({ ...validEnv, HUBSPOT_SITE_ALLOWED_PORTALS: "*,123" })).toThrow();
});
```

```ts
// zapspot-site.test.ts: instalação de um portal fora da lista quando a lista é "*"
it("installs any portal when the onboarding is open", async () => {
  // usar o mesmo harness de install existente, com HUBSPOT_SITE_ALLOWED_PORTALS="*"
  // e o OAuth falso devolvendo portalId "999000111"; esperar redirect para /conta ou /onboarding
});
```

**Passo 2:** `npx vitest run test/unit/env.test.ts`. Esperado: FAIL na regex.

**Passo 3: implementação mínima**

```ts
// env.ts
HUBSPOT_SITE_ALLOWED_PORTALS: z.string().regex(/^(?:\*|[1-9]\d*(?:,[1-9]\d*)*)?$/).default(""),
```

```ts
// site-onboarding.ts
const openInstall = env.HUBSPOT_SITE_ALLOWED_PORTALS === "*";
const allowedPortals = new Set(openInstall ? [] : env.HUBSPOT_SITE_ALLOWED_PORTALS.split(",").filter(Boolean));
if (!openInstall && !allowedPortals.size) throw new Error("Configure an allowed test portal for the ZapSpot onboarding");
const portalAllowed = (portalId: string) => openInstall || allowedPortals.has(portalId);
// trocar os dois usos de allowedPortals.has(...) por portalAllowed(...)
```

**Passo 4:** rodar os dois testes. Esperado: PASS.

**Passo 5:** commit `feat(site): allow open HubSpot install with HUBSPOT_SITE_ALLOWED_PORTALS=*`.

#### Tarefa 2: escopos de instalação completos

**Arquivos:**
- Modificar: `server/src/adapters/hubspot/site-onboarding.ts` (`scopes`, `optionalScopes`)
- Teste: `server/test/integration/zapspot-site.test.ts` (URL de `/oauth/install`)

Antes, confirmar na doc de escopos os nomes para companies, deals e leads (item 3 da lista
"a confirmar"). Os escopos `crm.schemas.contacts.write`, `automation` e
`conversations.write` já estão em `conditionallyRequiredScopes`, então entrar no `scope` da
URL basta para torná-los obrigatórios. Se faltar algum `crm.schemas.*.write`, ele precisa
entrar também no `conditionallyRequiredScopes` do manifesto (Tarefa 14).

**Passo 1: teste que falha**

```ts
it("asks for property, workflow and file scopes on install", async () => {
  const response = await app.inject({ url: "/oauth/install" });
  const url = new URL(response.headers.location as string);
  expect(url.searchParams.get("scope")!.split(" ")).toEqual(expect.arrayContaining([
    "crm.schemas.contacts.write", "automation", "conversations.write",
  ]));
  expect(url.searchParams.get("optional_scope")).toBe("files.write");
});
```

**Passo 3: implementação**

- Acrescentar `"crm.schemas.contacts.write", "automation", "conversations.write"` e os
  `crm.schemas.*.write` confirmados ao array `scopes`. Atualizar o comentário: requiredScopes
  **mais** os condicionais pedidos na URL.
- `optionalScopes: ["files.write"]` sempre (sem depender da env da pasta).
- A conferência `scopes.every(scope => grantedScopes.includes(scope))` continua valendo e
  passa a cobrir os novos escopos.

**Passo 5:** commit `feat(site): request property, workflow and file scopes on install`.

#### Tarefa 3: tabela `tenant_setup`

**Arquivos:**
- Criar: `server/migrations/1760284195000_tenant_setup.cjs`
- Teste: `server/test/integration/repositories.postgres.test.ts` (smoke da migração)

```js
exports.up = pgm => pgm.sql(`
  create table tenant_setup (
    tenant_id uuid primary key references tenants(id) on delete cascade,
    properties_ready_at timestamptz,
    files_folder_id text,
    last_error text,
    updated_at timestamptz not null default now()
  );
  alter table meta_waba_connections add column two_step_pin_enc text;
`);
exports.down = pgm => pgm.sql(`
  alter table meta_waba_connections drop column two_step_pin_enc;
  drop table tenant_setup;
`);
```

`last_error` guarda só a classe do erro (`"HTTP 403 creating contacts group"`), nunca
corpo de resposta nem token.

**Passos:** migrar o banco de teste, rodar `up`, `down` e `up`, e depois a suíte de integração.
Commit `feat(db): track tenant setup and Meta two-step PIN`.

#### Tarefa 4: job `tenant-provision` (propriedades)

**Arquivos:**
- Criar: `server/src/application/provision-tenant.ts`
- Criar: `server/src/adapters/db/postgres-tenant-setup.ts`
- Modificar: `server/src/index.ts` (fila e `work` no worker)
- Modificar: `server/src/adapters/hubspot/site-onboarding.ts` (`install` devolve `tenantId`; o callback enfileira)
- Teste: `server/test/unit/provision-tenant.test.ts`

**Passo 1: teste que falha**

```ts
import { describe, expect, it, vi } from "vitest";
import { createTenantProvisioner } from "../../src/application/provision-tenant.js";

function store() {
  const rows = new Map<string, { propertiesReadyAt?: Date; filesFolderId?: string; lastError?: string }>();
  return {
    rows,
    get: async (tenantId: string) => rows.get(tenantId) ?? {},
    markProperties: async (tenantId: string) => { rows.set(tenantId, { ...rows.get(tenantId), propertiesReadyAt: new Date() }); },
    recordFolder: async (tenantId: string, id: string) => { rows.set(tenantId, { ...rows.get(tenantId), filesFolderId: id }); },
    recordError: async (tenantId: string, message: string) => { rows.set(tenantId, { ...rows.get(tenantId), lastError: message }); },
  };
}

describe("createTenantProvisioner", () => {
  it("creates properties on every ZapSpot object once", async () => {
    const provision = vi.fn(async () => {});
    const s = store();
    const run = createTenantProvisioner({ store: s, token: async () => "t", provisionProperties: provision,
      createFolder: async () => "folder-1", objects: ["contacts", "deals"] });
    await run("tenant-1");
    await run("tenant-1");
    expect(provision.mock.calls.map(call => call[1])).toEqual(["contacts", "deals"]);
    expect(s.rows.get("tenant-1")).toMatchObject({ filesFolderId: "folder-1" });
  });

  it("records the failure and rethrows so pg-boss retries", async () => {
    const s = store();
    const run = createTenantProvisioner({ store: s, token: async () => "t",
      provisionProperties: async () => { throw new Error("Creating contacts group: HTTP 403"); },
      createFolder: async () => "f", objects: ["contacts"] });
    await expect(run("tenant-1")).rejects.toThrow("HTTP 403");
    expect(s.rows.get("tenant-1")?.lastError).toBe("Creating contacts group: HTTP 403");
  });
});
```

**Passo 3: implementação**

```ts
import type { ZapSpotPropertyObject } from "../adapters/hubspot/zapspot-contact-properties.js";

export interface TenantSetupStore {
  get(tenantId: string): Promise<{ propertiesReadyAt?: Date; filesFolderId?: string }>;
  markProperties(tenantId: string): Promise<void>;
  recordFolder(tenantId: string, folderId: string): Promise<void>;
  recordError(tenantId: string, message: string): Promise<void>;
}

export function createTenantProvisioner(deps: {
  store: TenantSetupStore;
  token: (tenantId: string) => Promise<string>;
  provisionProperties: (token: string, object: ZapSpotPropertyObject) => Promise<void>;
  createFolder: ((token: string) => Promise<string>) | undefined;
  objects: readonly ZapSpotPropertyObject[];
}) {
  return async (tenantId: string) => {
    try {
      const state = await deps.store.get(tenantId);
      const token = await deps.token(tenantId);
      if (!state.propertiesReadyAt) {
        for (const object of deps.objects) await deps.provisionProperties(token, object);
        await deps.store.markProperties(tenantId);
      }
      if (!state.filesFolderId && deps.createFolder) await deps.store.recordFolder(tenantId, await deps.createFolder(token));
    } catch (error) {
      await deps.store.recordError(tenantId, error instanceof Error ? error.message.slice(0, 200) : "unknown");
      throw error;
    }
  };
}
```

`createFolder` é `undefined` quando o tenant não concedeu `files.write`: o espelho de mídia
fica desligado para ele, como hoje.

- `PostgresTenantSetup`: `insert … on conflict (tenant_id) do update`. `markProperties`
  limpa `last_error`.
- `index.ts`: `boss.createQueue("tenant-provision")`, um `work` que chama o provisionador
  com `retryLimit: 5` e `retryBackoff: true`. O token vem do `PostgresHubSpotTokenStore`
  (já renova). `provisionProperties` é `(token, object) =>
  provisionZapspotProperties(token, env.HUBSPOT_CRM_PROPERTIES_API_VERSION, object)`. Usar
  a env de versão que o script `scripts/smoke/provision-zapspot-properties.ts` já usa.
- `site-onboarding.install`: devolver `{ portalId, tenantId }`. A rota de callback faz
  `boss.send("tenant-provision", { tenantId }, { singletonKey: tenantId })`. Passar
  `enqueueProvision` como dependência do `SiteOnboarding`, para os testes não precisarem do
  pg-boss.

**Passo 4:** testes unitários + `zapspot-site.test.ts` (o callback enfileira uma vez).
**Passo 5:** commit `feat(onboarding): provision ZapSpot properties after install`.

#### Tarefa 5: pasta privada de arquivos por tenant

**Arquivos:**
- Modificar: `server/src/adapters/hubspot/real-hubspot-client.ts` (novo `createFolder`)
- Modificar: `server/src/index.ts` (onde hoje lê `ZAPSPOT_INBOX_AUDIO_MIRROR_FOLDER_ID`)
- Modificar: `server/src/workers/hubspot-outbound-mirror.ts` e `process-inbound-media.ts` só na assinatura do upload
- Teste: `server/test/unit/real-hubspot-client.test.ts`

Antes: confirmar na doc da Files API `2026-09` o endpoint de criação de pasta e o formato da
resposta (item 2 da lista "a confirmar"). Se não houver endpoint de pasta, manter o upload
com `folderPath` caso a doc permita, ou sem pasta.

- `createFolder({ tenantId, apiVersion, name: "ZapSpot" })` devolve o `id`. Se a pasta já
  existir, procurar pelo nome em vez de duplicar (seguir o que a doc oferecer).
- `uploadFile` passa a resolver `folderId` assim: `tenant_setup.files_folder_id` do tenant
  e, na falta dele, `ZAPSPOT_INBOX_AUDIO_MIRROR_FOLDER_ID` (só o portal piloto). Sem nenhum
  dos dois, o upload não acontece e a mídia fica só no ZapSpot (comportamento atual).
- Teste: `createFolder` faz `POST` com `Authorization: Bearer` e devolve o id. O teste de
  upload usa o `folderId` do tenant em vez da env.

Commit `feat(files): per-tenant private ZapSpot folder`.

---

### Fase 2: WhatsApp pelo Embedded Signup

#### Tarefa 6: adapter `MetaEmbeddedSignup`

**Arquivos:**
- Criar: `server/src/adapters/meta/meta-embedded-signup.ts`
- Teste: `server/test/unit/meta-embedded-signup.test.ts`

**Passo 1: testes que falham** (com `fetch` falso, conferindo URL, método e corpo; nunca o token em mensagens de erro)

```ts
it("exchanges the signup code for a business token", async () => {
  const fetchMock = vi.fn(async () => Response.json({ access_token: "biz-token", token_type: "bearer" }));
  const signup = new MetaEmbeddedSignup({ appId: "1", appSecret: "s", apiVersion: "v26.0", fetch: fetchMock });
  await expect(signup.exchangeCode("code-1")).resolves.toBe("biz-token");
  const url = new URL(fetchMock.mock.calls[0][0] as string);
  expect(url.pathname).toBe("/v26.0/oauth/access_token");
  expect(Object.fromEntries(url.searchParams)).toEqual({ client_id: "1", client_secret: "s", code: "code-1" });
});

it("subscribes the app to the customer WABA", async () => { /* POST /v26.0/{waba}/subscribed_apps, Bearer, espera { success: true } */ });

it("reads the display phone number", async () => { /* GET /v26.0/{phone}?fields=display_phone_number */ });

it("never puts the token or secret in errors", async () => {
  const signup = new MetaEmbeddedSignup({ appId: "1", appSecret: "s3cr3t", apiVersion: "v26.0",
    fetch: async () => new Response("{}", { status: 400 }) });
  await expect(signup.exchangeCode("c")).rejects.toThrow(/^Meta code exchange failed: HTTP 400$/);
});
```

**Passo 3: implementação**

```ts
export interface MetaEmbeddedSignupOptions {
  appId: string; appSecret: string; apiVersion: string; fetch?: typeof fetch;
}

export class MetaEmbeddedSignup {
  private readonly base = "https://graph.facebook.com";
  constructor(private readonly options: MetaEmbeddedSignupOptions) {}
  private get fetch() { return this.options.fetch ?? fetch; }

  async exchangeCode(code: string): Promise<string> {
    const url = new URL(`${this.base}/${this.options.apiVersion}/oauth/access_token`);
    url.search = new URLSearchParams({ client_id: this.options.appId, client_secret: this.options.appSecret, code }).toString();
    const response = await this.fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Meta code exchange failed: HTTP ${response.status}`);
    const body = await response.json() as { access_token?: string };
    if (!body.access_token) throw new Error("Meta code exchange returned no token");
    return body.access_token;
  }

  async subscribeApp(wabaId: string, token: string): Promise<void> {
    const response = await this.fetch(`${this.base}/${this.options.apiVersion}/${encodeURIComponent(wabaId)}/subscribed_apps`, {
      method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000),
    });
    const body = response.ok ? await response.json() as { success?: boolean } : {};
    if (!body.success) throw new Error(`Meta app subscription failed: HTTP ${response.status}`);
  }

  async displayPhoneNumber(phoneNumberId: string, token: string): Promise<string> {
    const response = await this.fetch(
      `${this.base}/${this.options.apiVersion}/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number`,
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Meta phone lookup failed: HTTP ${response.status}`);
    const body = await response.json() as { display_phone_number?: string };
    if (!body.display_phone_number) throw new Error("Meta phone lookup returned no number");
    return body.display_phone_number;
  }
}
```

`RealMetaClient.getPhoneNumber` já existe, mas depende do token global do construtor. Usar
`new RealMetaClient({ apiVersion, accessToken: businessToken }).getPhoneNumber(id)` em vez de
`displayPhoneNumber` se ele devolver `display_phone_number`. Conferir e escolher **um** dos
dois, sem duplicar.

Commit `feat(meta): Embedded Signup code exchange and WABA subscription`.

#### Tarefa 7: concluir o signup no servidor (`POST /onboarding/whatsapp`)

**Arquivos:**
- Criar: `server/src/application/connect-whatsapp.ts`
- Modificar: `server/src/routes/zapspot-site.ts` (rota POST)
- Modificar: `server/src/config/env.ts` + `.env.example`: `META_APP_ID`, `META_EMBEDDED_SIGNUP_CONFIG_ID` (opcionais; sem eles o passo de WhatsApp mostra "configuração pendente")
- Teste: `server/test/unit/connect-whatsapp.test.ts`, `server/test/integration/zapspot-site.test.ts`

Fluxo, nesta ordem e idempotente:

1. Validar a sessão (cookie assinado com o `portalId`), o `Origin` igual ao do site e o corpo
   com Zod: `{ code, wabaId, phoneNumberId, businessId }`, todos `^\d+$` exceto `code`.
2. `exchangeCode(code)` → `token`.
3. `subscribeApp(wabaId, token)`.
4. Gerar o PIN com `randomInt(0, 1_000_000).toString().padStart(6, "0")` e chamar
   `MetaPhoneRegistration.register(phoneNumberId, pin)` com o token do negócio. **A
   confirmar:** `MetaPhoneRegistration` recebe o token pelo construtor? Ajustar para receber
   por chamada se preciso.
5. Ler `display_phone_number`.
6. Numa transação: `insert into meta_waba_connections (tenant_id, waba_id, business_id,
   phone_number_id, display_phone_number, access_token_enc, two_step_pin_enc)` com `on
   conflict (phone_number_id) do update … where meta_waba_connections.tenant_id =
   excluded.tenant_id`. **Zero linhas = número de outro tenant: recusar.**

Testes de `connect-whatsapp.test.ts` (com adapters falsos):

- O caminho feliz grava a conexão com o token e o PIN criptografados e devolve `{ displayPhoneNumber }`.
- Número já ligado a outro tenant → erro `phone_in_use` sem chamar `register`. Conferir a
  posse **antes** do passo 3, com um `select`, e de novo na transação.
- Falha no `register` não grava a conexão. Repetir a chamada funciona (o `code` não vale de
  novo, mas o teste cobre a idempotência da gravação).
- Nenhuma mensagem de erro contém `token`, `pin` ou `code`.

Rota: responde `204` ou `{ error: "phone_in_use" | "meta_failed" }` com `400`/`502`. Usa
`logLevel: "silent"` porque o corpo tem o `code`. Commit
`feat(onboarding): connect WhatsApp number from Embedded Signup`.

#### Tarefa 8: página `/onboarding/whatsapp` (cliente do Embedded Signup)

**Arquivos:**
- Modificar: `server/src/routes/zapspot-site.ts` (GET da página)
- Criar: `server/src/site/whatsapp-signup.js` (servido como asset `/site/whatsapp-signup.js`)
- Teste: `server/test/integration/zapspot-site.test.ts`

- A página só abre com sessão. Sem `META_APP_ID`/`META_EMBEDDED_SIGNUP_CONFIG_ID`, mostra
  "Conexão do WhatsApp ainda não disponível".
- Cabeçalho `Content-Security-Policy` próprio da página:
  `script-src 'self' https://connect.facebook.net; frame-src https://www.facebook.com https://web.facebook.com; connect-src 'self'`.
  **A confirmar:** os domínios exatos que o SDK usa. Ajustar depois de abrir a página no
  navegador e ler as violações do console.
- Os dados vão em `data-*` do `<main>` (`appId`, `configId`, versão Graph do SDK). O script:

```js
const root = document.querySelector("[data-meta-app-id]");
let signup = null;
window.addEventListener("message", event => {
  if (!/(^|\.)facebook\.com$/.test(new URL(event.origin).hostname)) return;
  let data; try { data = JSON.parse(event.data); } catch { return; }
  if (data?.type !== "WA_EMBEDDED_SIGNUP") return;
  if (data.event === "FINISH") signup = data.data;
  else if (data.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING") showError("coexistence");
  else if (data.event === "CANCEL" || data.event === "ERROR") showError(data.event.toLowerCase());
});
window.fbAsyncInit = () => FB.init({ appId: root.dataset.metaAppId, autoLogAppEvents: true, xfbml: false, version: root.dataset.graphVersion });
document.querySelector("#connect").addEventListener("click", () => FB.login(response => {
  const code = response.authResponse?.code;
  if (!code || !signup) return showError("incomplete");
  fetch("/onboarding/whatsapp", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, wabaId: signup.waba_id, phoneNumberId: signup.phone_number_id, businessId: signup.business_id }) })
    .then(r => r.ok ? location.assign("/onboarding/inbox") : r.json().then(b => showError(b.error)));
}, { config_id: root.dataset.configId, response_type: "code", override_default_response_type: true, extras: { setup: {} } }));
```

- Teste de integração: sem sessão → redirect para `/onboarding`. Com sessão e envs → `200`,
  `data-meta-app-id` presente e CSP com `connect.facebook.net`.
- Verificação manual (Chrome): o fluxo abre o popup da Meta com um usuário que é admin do
  app Meta, usando o número de teste. **Não** concluir com o número do piloto já conectado.

Commit `feat(onboarding): WhatsApp Embedded Signup page`.

#### Tarefa 9: token da Meta por tenant no worker do canal

**Arquivos:**
- Modificar: `server/src/index.ts:313,363` e a assinatura de deps de `createHubSpotChannelWorker`
- Modificar: `server/src/application/process-outbound-text-message.ts` (onde usa `metaClient`)
- Teste: `server/test/unit/process-outbound-text-message.test.ts`, `hubspot-channel-worker.test.ts`

- Trocar `metaClient: MetaClient` por
  `metaClientFor: (tenantId: string, phoneNumberId: string) => Promise<MetaClient>`.
- Real: busca `access_token_enc` em `meta_waba_connections` (mesmo SQL de `index.ts:329`)
  e cria `RealMetaClient`. Extrair essa busca para **uma** função em `index.ts`, usada também
  pelo download de mídia (`:325-340`). É a única deduplicação desta tarefa.
- Fake: devolve o `FakeMetaClient` de sempre.
- Teste novo: dois tenants com números diferentes; a resposta do Inbox do tenant B usa o
  cliente do tenant B.
- `META_ACCESS_TOKEN` passa a ser opcional também em `real` (só os scripts de smoke usam).
  Atualizar a checagem em `buildMetaClient` e o `.env.example`.

Commit `refactor(meta): resolve the Meta token per tenant connection`.

---

### Fase 3: inbox, checklist e ciclo de vida

#### Tarefa 10: escolher o inbox e conectar o channel account

**Arquivos:**
- Modificar: `server/src/routes/zapspot-site.ts` (`GET /onboarding/inbox`, `POST /onboarding/inbox`)
- Modificar: `server/src/adapters/hubspot/real-hubspot-client.ts` (`listInboxes`)
- Criar: `server/src/application/connect-channel-account.ts`
- Teste: `server/test/unit/connect-channel-account.test.ts`, `zapspot-site.test.ts`

Antes: confirmar o endpoint de inboxes (item 1 da lista "a confirmar").

- `GET`: lista os inboxes do portal (nome e id) num `<select>`. Se só houver um, ele já vem
  selecionado.
- `POST`: com a conexão Meta ativa do tenant e o `custom_channels` único (o
  `hubspot_channel_id` atual, `3718607` no piloto), chamar
  `HubSpotChannelAdmin.connectChannelAccount(channelId, { inboxId, name: "WhatsApp <display>",
  deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: <E.164> }, authorized: true }, token do tenant)`
  e inserir em `channel_accounts`. Se já existir channel account para essa conexão, não
  conectar de novo.
- Testes: grava `channel_accounts` com o inbox escolhido; a segunda chamada não duplica;
  sem conexão Meta → redirect para `/onboarding/whatsapp`.

Commit `feat(onboarding): connect the WhatsApp channel to a chosen inbox`.

#### Tarefa 11: status e checklist do onboarding

**Arquivos:**
- Modificar: `server/src/adapters/hubspot/site-onboarding.ts` (`status` devolve todas as etapas)
- Modificar: `server/src/routes/zapspot-site.ts` (`/onboarding`)
- Teste: `server/test/integration/zapspot-site.test.ts`

`status(portalId)` devolve `{ hubspot, properties, files, whatsapp, inbox, setupError }` de
`tenants`, `tenant_setup`, `meta_waba_connections` e `channel_accounts`. A página mostra:

1. HubSpot conectada.
2. Configuração da conta (propriedades ZapSpot e pasta). Mostra "em andamento" ou "falhou",
   com botão "Tentar de novo", que reenfileira `tenant-provision`.
3. WhatsApp: botão para `/onboarding/whatsapp` + aviso de que o cliente cadastra o meio de
   pagamento no WhatsApp Manager.
4. Inbox: botão para `/onboarding/inbox`.
5. **Manual, com instrução:** adicionar o card "WhatsApp" ao layout de Contato e Lead
   (Configurações → Objetos → Contatos → Personalizar registro), com link
   `https://app.hubspot.com/…/{portalId}/…`. **A confirmar:** a URL exata de personalização
   do registro.
6. Workflows: link para criar um workflow e procurar "WhatsApp" nas ações.

Teste: com a fixture de cada estado, a página mostra o próximo passo certo. Remover o texto
"A configuração do número é realizada durante o piloto". Commit
`feat(onboarding): full setup checklist`.

#### Tarefa 12: desinstalação e revogação

**Arquivos:**
- Modificar: `server/src/adapters/db/postgres-hubspot-token-store.ts` (refresh)
- Modificar: `server/src/adapters/meta/real-meta-client.ts` só se precisar expor o status `401`
- Teste: `server/test/unit/postgres-hubspot-token-store.test.ts`

- Refresh da HubSpot com `400` e `invalid_grant` → `update tenants set status = 'suspended'`
  e um erro tipado `TenantRevokedError`. Os workers tratam esse erro como falha sem retry.
  O `PostgresChannelRoutingDirectory` já filtra tenant inativo? Confirmar e testar.
- Reinstalar pelo site reativa o tenant: o upsert de `site-onboarding.install` hoje exige
  `status = 'active'`. Mudar para `set status = 'active'` quando o `hubspot_app_id` bate.
  Teste: suspenso → reinstala → ativo.
- Meta: `401` ao enviar → marcar a conexão como `suspended` e mostrar "Reconectar
  WhatsApp" na página. **Fora de escopo** tratar `account_update`, até haver necessidade.

Commit `feat(tenants): suspend on revoked HubSpot grant and reactivate on reinstall`.

---

### Fase 4: app HubSpot e validação ponta a ponta

#### Tarefa 13: plano de cobrança na instalação (só conferir)

`/oauth/callback` já redireciona para `/conta` quando a cobrança está ativa, e `/onboarding`
exige assinatura ativa. Conferir com teste que um portal novo, sem assinatura, cai em `/conta`
**antes** do passo de WhatsApp, e que o `tenant-provision` roda mesmo assim (propriedades não
dependem de pagamento). Ajustar só se o teste falhar.

#### Tarefa 14: manifesto do app para distribuição pública

**Arquivos:**
- Modificar: `hubspot-project/src/app/app-hsmeta.json`

- `"distribution": "marketplace"`. **Decisão do Boni (Fase 0):** só com o AUP assinado.
- `conditionallyRequiredScopes`: acrescentar os `crm.schemas.*.write` confirmados na Tarefa 2.
- `support`: URLs reais (página de documentação de setup e de suporte no site).
- Remover dos `redirectUrls` as portas locais que ninguém usa mais (`3103`, `3104`).
  Manter `localhost:3000`.
- `hs project validate --account 52159134`. Depois `hs project upload --account 52159134`,
  com o Boni confirmando a publicação. Conferir no painel o limite de 25 instalações e a URL
  de instalação de exemplo.

Commit `chore(hubspot-app): marketplace distribution for public onboarding`.

#### Tarefa 15: validação ponta a ponta em um portal novo

Roteiro manual, documentado em `server/scripts/smoke/README.md`:

1. Na VPS: `HUBSPOT_SITE_ALLOWED_PORTALS=*`, `META_APP_ID` e
   `META_EMBEDDED_SIGNUP_CONFIG_ID` no Environment do Dokploy (o Boni cola), seguidos de deploy.
2. No **segundo portal de teste**: entrar pelo site, instalar ("I accept the risk"),
   conferir propriedades `zapspot_*` nos quatro objetos e a pasta "ZapSpot".
3. Embedded Signup com o usuário admin do app Meta e um número de teste (não o do piloto).
4. Escolher o inbox e mandar uma mensagem do WhatsApp para o número novo. Ela chega no Inbox
   do portal novo, **e não no `52159134`**.
5. Responder pelo Inbox até `delivered`. Card adicionado ao layout funcionando. Uma ação de
   workflow visível.
6. Desinstalar o app no portal novo, provocar um refresh e conferir o tenant `suspended`.
   Reinstalar e conferir `active`.
7. Regressão no portal piloto `52159134`: entrada, resposta, card e workflow sem mudança.

Separar no `docs/status.md`: testes locais, chamadas isoladas e validação ponta a ponta.

## 5. Fora de escopo deste plano

- Listagem no HubSpot Marketplace (precisa de 3 instalações ativas e revisão manual).
- Coexistência com o app WhatsApp Business, override de webhook por cliente e `account_update`.
- Instagram e Messenger.
- Recriar o custom channel por cliente: o canal é um só por app, por desenho.

## 6. Ordem e paralelismo

Fase 0 corre em paralelo com tudo (é externa). Tarefas 1→2→3→4→5 em sequência. A Tarefa 6
pode começar junto com a 3. As Tarefas 7→8 dependem de 3 e 6. A 9 é independente e pode ir
antes. As Tarefas 10–12 dependem de 7. A 14 vem antes da 15, que fecha o plano.
