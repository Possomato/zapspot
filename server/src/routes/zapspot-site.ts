import { MONTHLY_PRICE, registerSiteBilling, type SiteBilling } from "./site-billing.js";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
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
  code: z.string().min(1).max(4096), wabaId: metaId, phoneNumberId: metaId, businessId: metaId,
});

export type SiteWhatsApp = {
  appId: string;
  configId: string;
  graphVersion: string;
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
<a class="text-link" href="/">Conhecer o ZapSpot</a></header>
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
    .send(page(title, content));
}

export function registerZapSpotSite(
  app: FastifyInstance, onboarding?: SiteOnboarding, billing?: SiteBilling, whatsApp?: SiteWhatsApp,
  inbox?: ReturnType<typeof createSiteInbox>,
) {
  const assets = [
    ["/", "index.html", "text/html; charset=utf-8"],
    ["/site/styles.css", "styles.css", "text/css; charset=utf-8"],
    ["/site/whatsapp-signup.js", "whatsapp-signup.js", "application/javascript; charset=utf-8"],
    ["/site/app.js", "app.js", "application/javascript; charset=utf-8"],
    ["/site/zapspot-logo.svg", "zapspot-logo.svg", "image/svg+xml"],
    ["/site/zapspot-icon.svg", "zapspot-icon.svg", "image/svg+xml"],
  ] as const;
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" },
    (_request, body, done) => done(null, Object.fromEntries(new URLSearchParams(String(body)))));
  for (const [path, file, mimeType] of assets) {
    app.get(path, async (_request, reply) => reply.type(mimeType).header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "no-cache").send(await readFile(new URL(file, folder))));
  }

  if (!billing) app.get("/checkout", async (_request, reply) => html(reply, "Checkout de demonstração", `
    <h1>Experimente o ZapSpot</h1>
    <p>Simule a contratação para conhecer o fluxo de instalação.</p>
    <section class="panel" aria-labelledby="order-title"><h2 id="order-title">Resumo do pedido</h2>
    <p><strong>ZapSpot · Acesso de teste</strong></p>
    <p>Plano mensal <strong>${MONTHLY_PRICE}</strong></p>
    <p>Total simulado <strong>R$ 0,00</strong></p>
    <p>Nenhum pagamento será processado. Esta etapa não solicita dados bancários.</p>
    <form method="post" enctype="text/plain" action="/checkout/simular"><button class="button" type="submit">Simular checkout</button></form>
    </section>`));

  if (!billing) app.post("/checkout/simular", async (_request, reply) => reply.header("Cache-Control", "no-store")
    .code(303).redirect("/onboarding?checkout=simulado"));

  const secure = onboarding?.redirectUri.startsWith("https:") ?? false;
  const stateCookie = secure ? "__Host-zapspot-state" : "zapspot-state";
  const sessionCookie = secure ? "__Host-zapspot-onboarding" : "zapspot-onboarding";

  const verifiedPortal = (request: FastifyRequest) => {
    const parsed = accountId.safeParse(onboarding && verifiedValue(onboarding.signingSecret, cookie(request, sessionCookie)));
    return parsed.success ? parsed.data : undefined;
  };
  if (billing) registerSiteBilling(app, billing, {
    portalId: verifiedPortal, html,
    installationActive: async (portalId) => Boolean(await onboarding?.status(portalId)),
  });
  else app.get("/conta", (_request, reply) => reply.redirect("/onboarding"));

  app.get<{ Querystring: { checkout?: string; result?: string } }>("/onboarding", async (request, reply) => {
    const portalId = verifiedPortal(request);
    const state = onboarding && portalId ? await onboarding.status(portalId).catch(() => null) : null;
    if (billing && portalId && state && !(await billing.summary(portalId))?.active) return reply.redirect("/conta");
    const notice = request.query.result === "erro"
      ? '<p class="notice" role="status">A conexão não foi concluída. Inicie novamente para autorizar o ZapSpot.</p>'
      : request.query.checkout === "simulado"
        ? '<p class="notice" role="status">Checkout simulado concluído. Você pode continuar para a instalação.</p>' : "";
    const mainButton = state && portalId
      ? state.whatsapp
        ? state.inbox !== true && inbox
          ? '<a class="button" href="/onboarding/inbox">Escolher Inbox</a>'
          : `<a class="button" href="https://app.hubspot.com/contacts/${portalId}/objects/0-1">Abrir contatos na HubSpot</a>`
        : `<a class="button" href="/onboarding/whatsapp">${state.reconnect ? "Reconectar WhatsApp" : "Conectar WhatsApp"}</a>`
      : onboarding
        ? '<a class="button" href="/oauth/install">Instalar na HubSpot</a>'
        : '<a class="button" href="/onboarding/demo">Simular instalação</a>';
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
      ${state?.setupError && onboarding?.retryProvision ? '<form method="post" action="/onboarding/retry"><button class="button" type="submit">Tentar provisionar de novo</button></form>' : ""}
      ${mainButton}
      ${state && portalId && !state.whatsapp
        ? `<a class="text-link" href="https://app.hubspot.com/contacts/${portalId}/objects/0-1">Abrir contatos na HubSpot</a>` : ""}
      ${state?.inbox && portalId ? `<section class="panel"><h2>Conclua na HubSpot</h2>
        <p>Em Configurações → Objetos → Contatos → Personalização do registro, adicione o card WhatsApp ao layout.
        Para Leads, repita no layout do objeto Leads.</p>
        <p>Ao editar um workflow, procure WhatsApp nas ações.</p>
      </section>` : ""}
      ${onboarding ? "" : '<p class="notice">Este ambiente simula a instalação. Nenhuma conta é conectada.</p>'}`);
  });

  app.get("/onboarding/whatsapp", async (request, reply) => {
    const portalId = verifiedPortal(request);
    if (!portalId || !onboarding || !await onboarding.status(portalId)) return reply.redirect("/onboarding");
    if (billing && !(await billing.summary(portalId))?.active) return reply.redirect("/conta");
    reply.header("Content-Security-Policy", "default-src 'self'; script-src 'self' https://connect.facebook.net; " +
      "frame-src https://www.facebook.com https://web.facebook.com; connect-src 'self' https://www.facebook.com https://graph.facebook.com; " +
      "base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
    return html(reply, "Conectar WhatsApp", `
      <h1>Conecte seu WhatsApp</h1>
      ${whatsApp ? `<section class="panel" data-meta-app-id="${whatsApp.appId}" data-config-id="${whatsApp.configId}"
        data-graph-version="${whatsApp.graphVersion}"
        data-signup-session="${signedValue(onboarding.signingSecret, `whatsapp-${portalId}`, maxSessionAge)}">
        <p>A Meta vai pedir que você escolha a conta da empresa e verifique o número.</p>
        <p>Cadastre o meio de pagamento da empresa no WhatsApp Manager para enviar mensagens.</p>
        <button class="button" id="connect" type="button" disabled>Abrir configuração da Meta</button>
        <p id="signup-status" role="status">Carregando configuração…</p>
      </section><script src="/site/whatsapp-signup.js" defer></script>`
        : "<p>Conexão do WhatsApp ainda não disponível.</p>"}
      <a class="text-link" href="/onboarding">Voltar à instalação</a>`);
  });

  app.post("/onboarding/whatsapp", { logLevel: "silent", bodyLimit: 8192 }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const portalId = verifiedPortal(request);
    if (!portalId || !onboarding) return reply.code(401).send({ error: "session_required" });
    if (request.headers.origin !== new URL(onboarding.redirectUri).origin) return reply.code(403).send({ error: "invalid_origin" });
    if (!whatsApp) return reply.code(503).send({ error: "unavailable" });
    const signupSession = request.headers["x-zapspot-signup-session"];
    if (typeof signupSession !== "string" ||
        verifiedValue(onboarding.signingSecret, signupSession) !== `whatsapp-${portalId}`) {
      return reply.code(401).send({ error: "session_required" });
    }
    if (!await onboarding.status(portalId)) return reply.code(401).send({ error: "session_required" });
    if (billing && !(await billing.summary(portalId))?.active) return reply.code(403).send({ error: "payment_required" });
    const input = whatsAppBody.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: "invalid_signup" });
    try {
      const result = await whatsApp.connect(portalId, input.data);
      if (result === "phone_in_use" || result === "number_already_connected") return reply.code(409).send({ error: result });
      if (result === "no_installation") return reply.code(401).send({ error: "session_required" });
      return reply.header("X-ZapSpot-Next", inbox ? "/onboarding/inbox" : "/onboarding").code(204).send();
    } catch {
      return reply.code(502).send({ error: "meta_failed" });
    }
  });

  app.get<{ Querystring: { result?: string } }>("/onboarding/inbox", async (request, reply) => {
    const portalId = verifiedPortal(request);
    if (!portalId || !onboarding || !await onboarding.status(portalId)) return reply.redirect("/onboarding");
    if (billing && !(await billing.summary(portalId))?.active) return reply.redirect("/conta");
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
    if (request.headers.origin !== new URL(onboarding.redirectUri).origin) return reply.code(403).send();
    const input = z.object({ inboxId: accountId, connectionId: z.uuid(), binding: z.string() }).safeParse(request.body);
    if (!input.success || verifiedValue(onboarding.signingSecret, input.data.binding) !== `inbox-${portalId}`) {
      return reply.code(400).send();
    }
    if (billing && !(await billing.summary(portalId))?.active) return reply.code(303).redirect("/conta");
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
    if (request.headers.origin !== new URL(onboarding.redirectUri).origin) return reply.code(403).send();
    await onboarding.retryProvision?.(portalId);
    return reply.code(303).redirect("/onboarding");
  });

  app.get("/onboarding/demo", async (_request, reply) => html(reply, "Instalação simulada", `
    <h1>Instalação simulada</h1>
    <p>Você concluiu o percurso de demonstração.</p>
    <ol class="steps"><li><strong>HubSpot</strong><span>Autorização simulada.</span></li>
    <li><strong>WhatsApp</strong><span>Conexão do número pendente em uma instalação real.</span></li></ol>
    <a class="button" href="/">Voltar ao ZapSpot</a>`));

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
      setCookies(reply, secure, [
        [stateCookie, "", 0],
        [sessionCookie, signedValue(onboarding.signingSecret, portalId, maxSessionAge), maxSessionAge],
      ]);
      return reply.redirect(billing ? "/conta" : "/onboarding");
    } catch {
      return error();
    }
  });
}
