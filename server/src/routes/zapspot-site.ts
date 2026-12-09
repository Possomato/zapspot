import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { createSiteInbox } from "../application/connect-channel-account.js";
import type { createConnectWhatsApp } from "../application/connect-whatsapp.js";

const folder = new URL("../../site/", import.meta.url);
const maxStateAge = 10 * 60;
const maxSessionAge = 30 * 60;
const accountId = z.string().regex(/^[1-9]\d{0,19}$/);
const callbackQuery = z.object({ code: z.string().min(1).max(1024).optional(), state: z.string().max(200).optional(),
  error: z.string().max(256).optional() });

const metaId = z.string().regex(/^[1-9]\d{0,29}$/);
const whatsAppBody = z.strictObject({
  token: z.string().min(1).max(4096).regex(/^[A-Za-z0-9._~-]+$/),
  pin: z.union([z.string().regex(/^\d{6}$/), z.literal("")]).optional(),
  wabaId: metaId, phoneNumberId: metaId, businessId: metaId, binding: z.string().max(200),
});

export type SiteWhatsApp = {
  connect: ReturnType<typeof createConnectWhatsApp>;
};

export type SiteSetupStatus = {
  whatsapp: boolean;
  inbox?: boolean;
  reconnect?: boolean;
  properties?: boolean;
  files?: boolean;
  filesGranted?: boolean;
  setupError?: boolean;
  usesProvisioning?: boolean;
};

export type SiteOnboarding = {
  adminPassword: string;
  portalId: string;
  clientId: string;
  redirectUri: string;
  signingSecret: string;
  scopes: string[];
  optionalScopes?: string[];
  install: (code: string) => Promise<string>;
  status: (portalId: string) => Promise<SiteSetupStatus | null>;
  retryProvision?: (portalId: string) => Promise<void>;
};

function page(title: string, content: string) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · ZapSpot</title>
<link rel="icon" type="image/svg+xml" href="/site/zapspot-icon.svg">
  <link rel="stylesheet" href="/site/styles.css"></head><body>
<header class="top shell"><a class="wordmark" href="/"><img src="/site/zapspot-logo.svg" width="150" height="50" alt="ZapSpot"></a>
<a class="text-link" href="/">Voltar ao ZapSpot</a></header>
<main class="shell flow-page">${content}</main></body></html>`;
}

function cookie(request: FastifyRequest, name: string) {
  return request.headers.cookie?.split(";").map(value => value.trim())
    .find(value => value.startsWith(`${name}=`))?.slice(name.length + 1);
}

function setCookies(reply: FastifyReply, secure: boolean, values: [string, string, number][]) {
  return reply.header("Set-Cookie", values.map(([name, value, age]) =>
    `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`));
}

function signedValue(secret: string, value: string, lifetime: number) {
  const payload = `${value}.${Math.floor(Date.now() / 1000) + lifetime}`;
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
}

function verifiedValue(secret: string, signed: string | undefined) {
  if (!signed || signed.length > 200) return undefined;
  const match = /^([\w-]+)\.(\d+)\.([\w-]{43})$/.exec(signed);
  if (!match || Number(match[2]) <= Math.floor(Date.now() / 1000)) return undefined;
  const expected = createHmac("sha256", secret).update(`${match[1]}.${match[2]}`).digest();
  const actual = Buffer.from(match[3]!, "base64url");
  return actual.length === expected.length && timingSafeEqual(expected, actual) ? match[1] : undefined;
}

function escapeHtml(value: string) {
  const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return value.replace(/[&<>"']/g, char => entities[char]!);
}

function html(reply: FastifyReply, title: string, content: string) {
  return reply.type("text/html; charset=utf-8").header("Cache-Control", "no-store")
    .header("Referrer-Policy", "same-origin").header("X-Content-Type-Options", "nosniff")
    .header("Content-Security-Policy", "default-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
    .send(page(title, content));
}

export function registerZapSpotSite(
  app: FastifyInstance, onboarding?: SiteOnboarding, whatsApp?: SiteWhatsApp,
  inbox?: ReturnType<typeof createSiteInbox>,
  site: { operatorName?: string; webInboxEnabled?: boolean } = {},
) {
  const assets = [
    ["/site/styles.css", "styles.css", "text/css; charset=utf-8"],
    ["/site/app.js", "app.js", "application/javascript; charset=utf-8"],
    ["/site/zapspot-logo.svg", "zapspot-logo.svg", "image/svg+xml"],
    ["/site/zapspot-icon.svg", "zapspot-icon.svg", "image/svg+xml"],
  ] as const;
  for (const [path, file, mimeType] of assets) {
    app.get(path, async (_request, reply) => reply.type(mimeType).header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "no-cache").send(await readFile(new URL(file, folder))));
  }
  const instance = { operatorName: site.operatorName || null, webInboxEnabled: Boolean(site.webInboxEnabled) };
  app.get("/api/instance", async (_request, reply) =>
    reply.header("Cache-Control", "no-store").send(instance));
  app.get("/", async (_request, reply) => {
    const home = await readFile(new URL("index.html", folder), "utf8");
    return reply.type("text/html; charset=utf-8").header("Cache-Control", "no-cache").send(home
      .replace("<!-- operator -->", () => instance.operatorName
        ? "Operada por <strong>" + escapeHtml(instance.operatorName) + "</strong>" : "Operador a configurar")
      .replace("<!-- inbox -->", instance.webInboxEnabled
        ? '<a class="text-link" href="/inbox">Abrir Inbox web</a>' : "<span>Inbox web desabilitado</span>"));
  });
  void app.register(async setup => {
    const expected = onboarding && createHash("sha256").update("admin:" + onboarding.adminPassword).digest();
    const origin = onboarding && new URL(onboarding.redirectUri).origin;
    setup.addHook("onRequest", async (request, reply) => {
      reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
      if (!expected) return html(reply.code(503), "Instalação indisponível",
        "<h1>Assistente desabilitado</h1><p>Ative o assistente na configuração da instância.</p>");

      const credentials = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(request.headers.authorization ?? "")?.[1];
      const actual = credentials && createHash("sha256").update(Buffer.from(credentials, "base64")).digest();
      if (!actual || !timingSafeEqual(expected, actual)) {
        return reply.header("WWW-Authenticate", 'Basic realm="ZapSpot Setup", charset="UTF-8"').code(401).send();
      }
      if (request.method === "POST" && request.headers.origin !== origin) return reply.code(403).send();
    });
    // Setup accepts HTML form submissions. Keep the webhook raw JSON parser out of this scope.
    setup.removeContentTypeParser("application/json");
    setup.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" },
      (_request, body, done) => done(null, Object.fromEntries(new URLSearchParams(String(body)))));
    registerSetupRoutes(setup, onboarding, whatsApp, inbox);
  });
}

function registerSetupRoutes(
  app: FastifyInstance, onboarding?: SiteOnboarding, whatsApp?: SiteWhatsApp, inbox?: ReturnType<typeof createSiteInbox>,
) {
  const secure = onboarding?.redirectUri.startsWith("https:") ?? false;
  const stateCookie = secure ? "__Host-zapspot-state" : "zapspot-state";
  const sessionCookie = secure ? "__Host-zapspot-onboarding" : "zapspot-onboarding";
  const verifiedPortal = (request: FastifyRequest) => {
    if (!onboarding) return undefined;
    const portal = verifiedValue(onboarding.signingSecret, cookie(request, sessionCookie));
    return portal === onboarding.portalId ? portal : undefined;
  };

  app.get<{ Querystring: { result?: string } }>("/onboarding", async (request, reply) => {
    const portalId = verifiedPortal(request);
    const state = onboarding ? await onboarding.status(onboarding.portalId).catch(() => undefined) : null;
    if (state === undefined) return html(reply.code(503), "Instalação indisponível",
      '<h1>Instalação temporariamente indisponível</h1><a href="/onboarding">Tentar de novo</a>');
    const notice = request.query.result === "erro"
      ? '<p class="notice" role="status">A conexão não foi concluída. Inicie novamente para autorizar o ZapSpot.</p>'
      : "";
    const mainButton = state && portalId
      ? state.whatsapp
        ? state.inbox !== true && inbox
          ? '<a class="button" href="/onboarding/inbox">Escolher Inbox</a>'
          : `<a class="button" href="https://app.hubspot.com/contacts/${portalId}/objects/0-1">Abrir contatos na HubSpot</a>`
        : `<a class="button" href="/onboarding/whatsapp">${state.reconnect ? "Reconectar WhatsApp" : "Conectar WhatsApp"}</a>`
      : `<a class="button" href="/oauth/install">${state ? "Autorizar sessão na HubSpot" : "Autorizar na HubSpot"}</a>`;
    return html(reply, "Instalação", `
      <h1>Instale o ZapSpot</h1><p>Conecte sua conta HubSpot e confira as etapas para começar a atender pelo WhatsApp.</p>${notice}
      ${onboarding && !state ? `<div class="install-prep">
        <strong>Quem precisa autorizar</strong>
        <p><strong>HubSpot:</strong> um super admin ou alguém com permissão para instalar aplicativos.</p>
        <p><strong>Meta:</strong> um administrador do portfólio empresarial, com acesso ao número para receber o código de verificação.</p>
      </div>` : ""}
      <ol class="steps">
        <li><strong>HubSpot</strong><span>${state ? "Conta conectada." : "Escolha sua conta e autorize o aplicativo na HubSpot."}</span></li>
        ${state?.usesProvisioning ? `<li><strong>Configuração da conta</strong>
          <span>${state.setupError ? "Falhou. Você pode tentar de novo."
            : state.properties ? "Propriedades criadas." : "Provisionamento em andamento."}
          ${state.files ? " Pasta de arquivos pronta."
            : state.filesGranted ? " A pasta de arquivos está pendente." : " Arquivos no Inbox dependem da autorização de arquivos."}</span>
        </li>` : ""}
        <li><strong>WhatsApp</strong><span>${state?.whatsapp ? "Número de WhatsApp conectado." :
          state ? "O número de WhatsApp ainda precisa ser conectado à conta." : "Depois da autorização da HubSpot, conecte seu número e escolha o Inbox."}</span></li>
        ${state ? `<li><strong>Inbox da HubSpot</strong><span>${state.inbox ? "Canal WhatsApp conectado."
          : "Escolha um Inbox depois de conectar o WhatsApp."}</span></li>` : ""}
      </ol>
      ${portalId && state?.setupError && onboarding?.retryProvision ? '<form method="post" action="/onboarding/retry"><button class="button" type="submit">Tentar provisionar de novo</button></form>' : ""}
      ${mainButton}
      ${portalId && state?.whatsapp && whatsApp ? '<a class="text-link" href="/onboarding/whatsapp">Atualizar token WhatsApp</a>' : ""}
      ${state?.inbox ? "<p>Teste o envio e o recebimento de uma mensagem para validar a instalação.</p>" : ""}
      ${state && !whatsApp ? "<p>A conexão direta com a Meta está desabilitada nesta instância.</p>" : ""}
      ${state && portalId && !state.whatsapp
        ? `<a class="text-link" href="https://app.hubspot.com/contacts/${portalId}/objects/0-1">Abrir contatos na HubSpot</a>` : ""}
      ${state?.inbox && portalId ? `<section class="panel"><h2>Conclua na HubSpot</h2>
        <p>Em Configurações → Objetos → Contatos → Personalização do registro, adicione o card WhatsApp ao layout.
        Para Leads, repita no layout do objeto Leads.</p>
        <p>Ao editar um workflow, procure WhatsApp nas ações.</p>
      </section>` : ""}
    `);
  });

  app.get<{ Querystring: { result?: string } }>("/onboarding/whatsapp", async (request, reply) => {
    const portalId = verifiedPortal(request);
    if (!portalId || !onboarding || !await onboarding.status(portalId)) return reply.redirect("/onboarding");
    if (!whatsApp) return html(reply.code(503), "Conectar WhatsApp",
      '<h1>Conexão direta indisponível</h1><p>Configure o app Meta e o adapter real para conectar o número.</p>');
    const binding = signedValue(onboarding.signingSecret, `whatsapp-${portalId}`, maxSessionAge);
    const notices = new Map([
      ["phone_in_use", "O número já está vinculado a outra conta ou instalação."],
      ["number_already_connected", "Esta instalação já tem outro número vinculado."],
      ["meta_failed", "A conexão falhou. Confira o app, o token, as permissões, os IDs, o PIN e o webhook na Meta."],
    ]);
    const notice = request.query.result && notices.get(request.query.result);
    return html(reply, "Conectar WhatsApp", `
      <h1>Conecte o WhatsApp da empresa</h1>
      ${notice ? `<p class="notice" role="status">${notice}</p>` : ""}
      <p>No painel do app Meta, configure o callback <code>${escapeHtml(new URL(onboarding.redirectUri).origin)}/webhooks/meta</code>,
        use o token de verificação definido no servidor e habilite o campo <code>messages</code>.</p>
      <form class="panel" method="post" action="/onboarding/whatsapp" autocomplete="off">
        <input type="hidden" name="binding" value="${binding}">
        <label for="business">ID do portfólio empresarial Meta</label>
        <input id="business" name="businessId" type="text" inputmode="numeric" pattern="[1-9][0-9]{0,29}" maxlength="30" required>
        <label for="waba">ID da conta do WhatsApp Business (WABA)</label>
        <input id="waba" name="wabaId" type="text" inputmode="numeric" pattern="[1-9][0-9]{0,29}" maxlength="30" required>
        <label for="phone">ID do número de telefone na Meta</label>
        <input id="phone" name="phoneNumberId" type="text" inputmode="numeric" pattern="[1-9][0-9]{0,29}" maxlength="30" required>
        <label for="token">Token do usuário do sistema administrador</label>
        <input id="token" name="token" type="password" maxlength="4096" required>
        <label for="pin">PIN atual de verificação em duas etapas (se já configurado)</label>
        <input id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6">
        <p>Ao confirmar, o ZapSpot vincula o app à WABA para receber webhooks e registra o número na Cloud API
          se esta for a primeira conexão. Nessa etapa, se não houver PIN, deixe o campo vazio para gerar um.
          Para atualizar credenciais, informe os mesmos IDs.</p>
        <button class="button" type="submit">Confirmar conexão</button>
      </form>
      <a class="text-link" href="/onboarding">Voltar à instalação</a>`);
  });

  app.post("/onboarding/whatsapp", { logLevel: "silent", bodyLimit: 8192 }, async (request, reply) => {
    const portalId = verifiedPortal(request);
    if (!portalId || !onboarding) return reply.code(401).send({ error: "session_required" });
    if (!whatsApp) return reply.code(503).send({ error: "unavailable" });
    const input = whatsAppBody.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: "invalid_credentials" });
    const { binding, pin, ...credentials } = input.data;
    if (verifiedValue(onboarding.signingSecret, binding) !== `whatsapp-${portalId}`) {
      return reply.code(401).send({ error: "session_required" });
    }
    try {
      const result = await whatsApp.connect(portalId, pin ? { ...credentials, pin } : credentials);
      if (result === "phone_in_use" || result === "number_already_connected") {
        return reply.code(303).redirect(`/onboarding/whatsapp?result=${result}`);
      }
      if (result === "no_installation") return reply.code(401).send({ error: "session_required" });
      return reply.code(303).redirect(inbox ? "/onboarding/inbox" : "/onboarding");
    } catch {
      return reply.code(303).redirect("/onboarding/whatsapp?result=meta_failed");
    }
  });

  app.get<{ Querystring: { result?: string } }>("/onboarding/inbox", async (request, reply) => {
    const portalId = verifiedPortal(request);
    if (!portalId || !onboarding || !await onboarding.status(portalId)) return reply.redirect("/onboarding");
    if (!inbox) return html(reply, "Inbox da HubSpot", "<h1>Conecte o Inbox</h1><p>A configuração do Inbox ainda não está disponível.</p>");
    try {
      const choices = await inbox.options(portalId);
      if (!choices) return reply.redirect("/onboarding/whatsapp");
      if (choices.connected) return reply.redirect("/onboarding");
      const options = choices.inboxes.map(({ id, name }) =>
        `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`).join("");
      const binding = signedValue(onboarding.signingSecret, `inbox-${portalId}`, maxSessionAge);
      const notice = request.query.result === "other_inbox"
        ? "Este número já está conectado a outro Inbox."
        : request.query.result === "error" ? "A conexão falhou. Tente novamente." : "";
      return html(reply, "Inbox da HubSpot", `<h1>Conecte o Inbox</h1>
        ${notice ? `<p class="notice" role="status">${notice}</p>` : ""}
        ${options ? `<form class="panel" method="post" action="/onboarding/inbox">
          <input type="hidden" name="binding" value="${binding}">
          <input type="hidden" name="connectionId" value="${escapeHtml(choices.connectionId)}">
          <label for="inbox">Inbox que receberá as mensagens</label>
          <select id="inbox" name="inboxId" required>
            ${choices.inboxes.length > 1 ? '<option value="" disabled selected>Selecione o Inbox</option>' : ""}${options}
          </select>
          <button type="submit" class="button">Conectar Inbox</button>
        </form>` : "<p>Crie um Inbox na HubSpot e volte a esta página.</p>"}
        <a class="text-link" href="/onboarding">Voltar à instalação</a>`);
    } catch {
      return html(reply.code(502), "Inbox da HubSpot",
        '<h1>Conecte o Inbox</h1><p>Não foi possível consultar os Inboxes da HubSpot.</p><a href="/onboarding/inbox">Tentar de novo</a>');
    }
  });

  app.post("/onboarding/inbox", { bodyLimit: 2048 }, async (request, reply) => {
    const portalId = verifiedPortal(request);
    if (!portalId || !onboarding || !inbox) return reply.code(303).redirect("/onboarding");
    const input = z.object({ inboxId: accountId, connectionId: z.uuid(), binding: z.string() }).safeParse(request.body);
    if (!input.success || verifiedValue(onboarding.signingSecret, input.data.binding) !== `inbox-${portalId}`) {
      return reply.code(400).send();
    }
    let result: string;
    try {
      result = await inbox.connect(portalId, input.data.connectionId, input.data.inboxId);
    } catch {
      result = "error";
    }
    return reply.code(303).redirect(result === "connected" ? "/onboarding"
      : result === "no_whatsapp" ? "/onboarding/whatsapp"
      : result === "other_inbox" ? "/onboarding/inbox?result=other_inbox" : "/onboarding/inbox?result=error");
  });

  app.post("/onboarding/retry", async (request, reply) => {
    const portalId = verifiedPortal(request);
    if (!portalId || !onboarding) return reply.code(303).redirect("/onboarding");
    await onboarding.retryProvision?.(portalId);
    return reply.code(303).redirect("/onboarding");
  });

  app.get("/oauth/install", async (_request, reply) => {
    if (!onboarding) return reply.redirect("/onboarding");
    const nonce = randomBytes(32).toString("base64url");
    const url = new URL("https://app.hubspot.com/oauth/authorize");
    url.search = new URLSearchParams({ client_id: onboarding.clientId, redirect_uri: onboarding.redirectUri,
      scope: onboarding.scopes.join(" "), state: nonce,
      ...(onboarding.optionalScopes?.length ? { optional_scope: onboarding.optionalScopes.join(" ") } : {}),
    }).toString();
    setCookies(reply, secure, [[stateCookie, signedValue(onboarding.signingSecret, nonce, maxStateAge), maxStateAge]]);
    return reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer").redirect(url.toString());
  });

  app.get("/oauth/callback", { logLevel: "silent" }, async (request, reply) => {
    const error = () => {
      setCookies(reply, secure, [[stateCookie, "", 0]]);
      return reply.redirect("/onboarding?result=erro");
    };
    reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
    if (!onboarding) return error();
    const input = callbackQuery.safeParse(request.query);
    const expected = verifiedValue(onboarding.signingSecret, cookie(request, stateCookie));
    if (!input.success || input.data.error || !expected || !input.data.code || expected !== input.data.state) return error();
    try {
      const portalId = accountId.parse(await onboarding.install(input.data.code));
      if (portalId !== onboarding.portalId) return error();
      setCookies(reply, secure, [
        [stateCookie, "", 0],
        [sessionCookie, signedValue(onboarding.signingSecret, portalId, maxSessionAge), maxSessionAge],
      ]);
      return reply.redirect("/onboarding");
    } catch {
      return error();
    }
  });
}
