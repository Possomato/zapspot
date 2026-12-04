import { MONTHLY_PRICE, registerSiteBilling, type SiteBilling } from "./site-billing.js";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

const folder = new URL("../../site/", import.meta.url);
const maxStateAge = 10 * 60;
const maxSessionAge = 30 * 60;
const accountId = z.string().regex(/^[1-9]\d{0,19}$/);
const callbackQuery = z.object({ code: z.string().min(1).max(1024).optional(), state: z.string().max(200).optional(),
  error: z.string().max(256).optional() });

export type SiteOnboarding = {
  clientId: string;
  redirectUri: string;
  signingSecret: string;
  scopes: string[];
  optionalScopes?: string[];
  install: (code: string) => Promise<string>;
  status: (portalId: string) => Promise<{ whatsapp: boolean } | null>;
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

function html(reply: FastifyReply, title: string, content: string) {
  return reply.type("text/html; charset=utf-8").header("Cache-Control", "no-store")
    .header("Referrer-Policy", "same-origin").header("X-Content-Type-Options", "nosniff")
    .send(page(title, content));
}

export function registerZapSpotSite(app: FastifyInstance, onboarding?: SiteOnboarding, billing?: SiteBilling) {
  const assets = [
    ["/", "index.html", "text/html; charset=utf-8"],
    ["/site/styles.css", "styles.css", "text/css; charset=utf-8"],
    ["/site/app.js", "app.js", "application/javascript; charset=utf-8"],
    ["/site/zapspot-logo.svg", "zapspot-logo.svg", "image/svg+xml"],
    ["/site/zapspot-icon.svg", "zapspot-icon.svg", "image/svg+xml"],
  ] as const;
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
  if (billing) registerSiteBilling(app, billing, { portalId: verifiedPortal, html });
  else app.get("/conta", (_request, reply) => reply.redirect("/onboarding"));

  app.get<{ Querystring: { checkout?: string; result?: string } }>("/onboarding", async (request, reply) => {
    const portalId = verifiedPortal(request);
    if (billing && portalId && !(await billing.summary(portalId))?.active) return reply.redirect("/conta");
    const state = onboarding && portalId ? await onboarding.status(portalId).catch(() => null) : null;
    const notice = request.query.result === "erro"
      ? '<p class="notice" role="status">A conexão não foi concluída. Inicie novamente para autorizar o ZapSpot.</p>'
      : request.query.checkout === "simulado"
        ? '<p class="notice" role="status">Checkout simulado concluído. Você pode continuar para a instalação.</p>' : "";
    const mainButton = state && portalId
      ? `<a class="button" href="https://app.hubspot.com/contacts/${portalId}/objects/0-1">Abrir contatos na HubSpot</a>`
      : onboarding
        ? '<a class="button" href="/oauth/install">Instalar na HubSpot</a>'
        : '<a class="button" href="/onboarding/demo">Simular instalação</a>';
    return html(reply, "Instalação", `
      <h1>Instale o ZapSpot</h1><p>Conecte sua conta HubSpot e confira as etapas para começar a atender pelo WhatsApp.</p>${notice}
      <ol class="steps">
        <li><strong>HubSpot</strong><span>${state ? "Conta conectada." : "Escolha sua conta e autorize o aplicativo na HubSpot."}</span></li>
        <li><strong>WhatsApp</strong><span>${state?.whatsapp ? "Canal WhatsApp conectado." :
          state ? "O número de WhatsApp ainda precisa ser conectado à conta." : "Disponível após conectar a HubSpot."}</span></li>
      </ol>
      ${mainButton}
      ${state && !state.whatsapp ? '<p class="notice">A configuração do número é realizada durante o piloto.</p>' : ""}
      ${onboarding ? "" : '<p class="notice">Este ambiente simula a instalação. Nenhuma conta é conectada.</p>'}`);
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
