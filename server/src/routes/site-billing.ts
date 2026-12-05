import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { BillingAccount } from "../adapters/db/postgres-site-billing.js";
import { MONTHLY_PRICE_CENTS } from "../adapters/billing/stripe-billing.js";

export interface SiteBilling {
  origin: string;
  adminPassword: string;
  webhookSecret: string;
  checkout(portalId: string): Promise<string | null>;
  customerPortal(portalId: string): Promise<string | null>;
  summary(portalId: string): Promise<BillingAccount | null>;
  dashboard(): Promise<{ accounts: BillingAccount[]; billed: number; paid: number }>;
  sync(eventId: string, customer: string): Promise<void>;
}

const statusLabels = new Map(Object.entries({
  active: "Ativa", past_due: "Pagamento em atraso", pending: "Aguardando contratação",
  incomplete: "Pagamento pendente", canceled: "Cancelada", incomplete_expired: "Pagamento expirado",
  unpaid: "Em aberto", paused: "Pausada", trialing: "Em teste",
}));
const money = (cents: number) => "R$ " + (cents / 100).toLocaleString("pt-BR", {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});
export const MONTHLY_PRICE = money(MONTHLY_PRICE_CENTS);
const date = (value?: Date | null) => value?.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) ?? "—";
const post = (path: string, label: string) =>
  `<form method="post" enctype="text/plain" action="${path}"><button type="submit" class="button">${label}</button></form>`;

function verifiedStripe(body: Buffer | undefined, header: unknown, secret: string): boolean {
  if (!body || typeof header !== "string") return false;
  const entries = header.split(",").map(item => item.trim());
  const timestamp = entries.find(item => /^t=\d+$/.test(item))?.slice(2);
  if (!timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = createHmac("sha256", secret).update(timestamp + ".").update(body).digest();
  return entries.some(item => /^v1=[a-f0-9]{64}$/i.test(item) &&
    timingSafeEqual(expected, Buffer.from(item.slice(3), "hex")));
}

const digest = (text: string) => createHash("sha256").update(text).digest();
const stripeEvents = new Set([
  "checkout.session.completed", "checkout.session.expired",
  "invoice.finalized", "invoice.paid", "invoice.payment_failed", "invoice.voided", "invoice.marked_uncollectible",
  "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted",
  "credit_note.created", "credit_note.updated", "credit_note.voided",
]);

export function registerSiteBilling(
  app: FastifyInstance,
  billing: SiteBilling,
  options: {
    portalId: (request: FastifyRequest) => string | undefined;
    installationActive: (portalId: string) => Promise<boolean>;
    html: (reply: FastifyReply, title: string, content: string) => unknown;
  },
) {
  const { portalId, html, installationActive } = options;
  app.get("/checkout", async (request, reply) => {
    const portal = portalId(request);
    const installed = portal && await installationActive(portal);
    const account = installed ? await billing.summary(portal) : null;
    const action = account?.active
      ? '<a class="button" href="/conta">Acessar minha conta</a>'
      : installed ? post("/checkout/assinar", "Continuar para o pagamento")
        : '<a class="button" href="/oauth/install">Conectar minha conta HubSpot</a>';
    return html(reply, "Assinatura", `
      <h1>Assine o ZapSpot</h1><section class="panel"><h2>Plano mensal</h2>
      <p><strong>${MONTHLY_PRICE} por mês</strong> · renovação automática</p>
      <p>Conecte o WhatsApp da sua equipe à HubSpot. O acesso acompanha o período pago.</p>
      <p class="notice">Ambiente de teste. Nenhuma cobrança real será feita.</p>
      ${action}</section>`);
  });

  app.get<{ Querystring: { pagamento?: string } }>("/conta", async (request, reply) => {
    const portal = portalId(request);
    if (!portal) return reply.redirect("/oauth/install");
    if (!await installationActive(portal)) {
      return html(reply, "Minha conta", `
        <h1>Minha conta</h1><p>Autorize a HubSpot novamente para acessar sua instalação.</p>
        <a class="button" href="/oauth/install">Reconectar HubSpot</a>`);
    }
    const account = await billing.summary(portal);
    const active = account?.active ?? false;
    const action = active ? '<a class="button" href="/onboarding">Acompanhar instalação</a>'
      : !account || ["pending", "canceled", "incomplete_expired"].includes(account.status)
        ? '<a class="button" href="/checkout">Assinar ZapSpot</a>' : "";
    return html(reply, "Minha conta", `
      <h1>Minha conta</h1><section class="panel"><h2>ZapSpot mensal</h2>
      <p>${MONTHLY_PRICE} por mês · ${statusLabels.get(account?.status ?? "pending") ?? "Em revisão"}</p>
      <p>Acesso ${active ? "liberado" : "indisponível"} · Período pago até ${date(account?.paid_until)}</p>
      ${account?.cancel_at_period_end && active ? "<p>Cancelamento agendado para o fim do período pago.</p>" : ""}
      ${request.query.pagamento === "retorno" && !active
        ? '<p class="notice" role="status">Aguardando confirmação do pagamento. <a href="/conta">Atualizar situação</a>.</p>' : ""}
      </section><section class="panel"><h2>Ativação</h2>
      <ol class="steps"><li><strong>HubSpot</strong><span>Conta autorizada nesta sessão.</span></li>
      <li><strong>WhatsApp</strong><span>${account?.connected ? "Canal cadastrado" : "Aguardando configuração assistida"}</span></li>
      <li><strong>Teste do canal</strong><span>${account?.activated && account.connected ? "Histórico de entrada e entrega confirmado" : "Aguardando uma troca de mensagens"}</span></li></ol>
      ${action}
      </section>${account ? post("/conta/cobranca", "Gerenciar cobrança") : ""}`);
  });

  const authenticatedPost = async (request: FastifyRequest, reply: FastifyReply, resolve: SiteBilling["checkout"], origin: string) => {
    const portal = portalId(request);
    if (!portal) return reply.code(401).send("Autorize sua conta HubSpot para continuar.");
    if (request.headers.origin !== billing.origin) return reply.code(403).send("Origem inválida.");
    if (!await installationActive(portal)) return reply.code(303).redirect("/conta");
    let destination: string | null;
    try {
      destination = await resolve(portal);
    } catch {
      request.log.warn("ZapSpot billing request failed");
      return reply.code(503).send("Cobrança temporariamente indisponível. Tente novamente.");
    }
    if (!destination) return reply.code(303).redirect("/conta");
    if (new URL(destination).origin !== origin) return reply.code(502).send("Endereço de cobrança inválido.");
    return reply.header("Cache-Control", "no-store").code(303).redirect(destination);
  };
  app.post("/checkout/assinar", (request, reply) =>
    authenticatedPost(request, reply, billing.checkout, "https://checkout.stripe.com"));
  app.post("/conta/cobranca", (request, reply) =>
    authenticatedPost(request, reply, billing.customerPortal, "https://billing.stripe.com"));

  app.get("/admin/assinaturas", async (request, reply) => {
    const authorization = request.headers.authorization ?? "";
    const expected = "Basic " + Buffer.from(`admin:${billing.adminPassword}`).toString("base64");
    if (!timingSafeEqual(digest(authorization), digest(expected))) {
      return reply.header("WWW-Authenticate", 'Basic realm="ZapSpot"').code(401).send("Acesso restrito.");
    }
    const { accounts, billed, paid } = await billing.dashboard();
    const subscribers = accounts.filter(a => a.active);
    const recurring = subscribers.filter(a => a.status === "active" && !a.cancel_at_period_end).length;
    const awaitingActivation = subscribers.filter(a => !a.connected || !a.activated).length;
    const lines = accounts.map(a => `<tr><td>${a.portal_id}</td><td>${statusLabels.get(a.status) ?? "Em revisão"}${a.cancel_at_period_end && a.active ? " · cancelamento agendado" : ""}</td>
      <td>${date(a.paid_until)}</td><td>${a.active ? "Liberado" : "Indisponível"}</td>
      <td>${a.activated && a.connected ? "Testado" : a.connected ? "Aguardando teste" : "Aguardando conexão"}</td></tr>`);
    return html(reply, "Assinaturas", `
      <h1>Operação comercial</h1><p>Dados do sandbox · mês atual no horário de Brasília</p>
      <section class="panel billing-summary">
        <p><strong>${subscribers.length}</strong> portais com acesso pago</p>
        <p><strong>${accounts.filter(a => a.status === "past_due" || a.status === "unpaid").length}</strong> em atraso</p>
        <p><strong>${awaitingActivation}</strong> pagos sem ativação confirmada</p>
        <p><strong>${money(recurring * MONTHLY_PRICE_CENTS)}</strong> MRR de assinaturas em dia</p>
        <p><strong>${money(billed)}</strong> faturado no mês</p>
        <p><strong>${money(paid)}</strong> recebido bruto no mês</p>
      </section><section class="panel"><h2>Assinaturas por portal</h2>
        ${lines.length ? `<div class="billing-table"><table><thead><tr><th>Portal</th><th>Assinatura</th>
           <th>Pago até</th><th>Acesso</th><th>Ativação</th></tr></thead><tbody>${lines.join("")}</tbody></table></div>`
          : "<p>Nenhuma assinatura registrada.</p>"}
      </section>`);
  });

  app.post("/webhooks/stripe", { logLevel: "silent" }, async (request, reply) => {
    if (!verifiedStripe(request.rawBody, request.headers["stripe-signature"], billing.webhookSecret)) {
      return reply.code(400).send();
    }
    const event = request.body as {
      id?: string; type?: string; livemode?: boolean; data?: { object?: { customer?: string } };
    } | null;
    if (event?.livemode !== false || typeof event.id !== "string" || !/^evt_[A-Za-z0-9_]+$/.test(event.id)) {
      return reply.code(400).send();
    }
    const customer = event.data?.object?.customer;
    if (stripeEvents.has(event.type ?? "") && typeof customer === "string" && /^cus_[A-Za-z0-9_]+$/.test(customer)) {
      await billing.sync(event.id, customer);
    }
    return reply.code(200).send({ received: true });
  });
}
