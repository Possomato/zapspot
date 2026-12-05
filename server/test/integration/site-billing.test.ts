import Fastify from "fastify";
import { createHmac } from "node:crypto";
import { expect, it, vi } from "vitest";
import { registerRawBodyCapture } from "../../src/plugins/raw-body.js";
import type { BillingAccount } from "../../src/adapters/db/postgres-site-billing.js";
import { registerZapSpotSite } from "../../src/routes/zapspot-site.js";

it("requires a verified portal for checkout, protects the admin, and rejects forged Stripe events", async () => {
  const app = Fastify();
  registerRawBodyCapture(app);
  let account: BillingAccount | null = null;
  let installationActive = true;
  const billing = {
    origin: "https://zapspot.example", adminPassword: "synthetic-long-admin-password-fixture",
    webhookSecret: "whsec_synthetic_fixture",
    summary: vi.fn(async () => account), checkout: vi.fn(async () => "https://checkout.stripe.com/c/pay/test"),
    customerPortal: vi.fn(async () => null), dashboard: vi.fn(async () => ({ accounts: [], billed: 0, paid: 0 })),
    sync: vi.fn(async () => {}),
  };
  registerZapSpotSite(app, {
    clientId: "test-app", redirectUri: "https://zapspot.example/oauth/callback", signingSecret: "test-secret",
    scopes: ["oauth"], install: async () => "1234", status: async () => installationActive ? { whatsapp: false } : null,
  }, billing);
  try {
    const landing = await app.inject("/checkout");
    expect(landing.body).toContain("R$ 199,00");
    expect(landing.headers["referrer-policy"]).toBe("same-origin");
    const origin = { origin: billing.origin };
    expect((await app.inject({ method: "POST", url: "/checkout/assinar", headers: origin })).statusCode).toBe(401);
    expect((await app.inject("/admin/assinaturas")).statusCode).toBe(401);
    const start = await app.inject("/oauth/install");
    const state = new URL(start.headers.location!).searchParams.get("state");
    const result = await app.inject({
      url: `/oauth/callback?code=valid&state=${state}`, cookies: { [start.cookies[0]!.name]: start.cookies[0]!.value },
    });
    expect(result.headers.location).toBe("/conta");
    const session = result.cookies[1]!;
    const cookies = { [session.name]: session.value };
    expect((await app.inject({ url: "/onboarding", cookies })).headers.location).toBe("/conta");
    expect((await app.inject({ url: "/onboarding/whatsapp", cookies })).headers.location).toBe("/conta");
    expect((await app.inject({ url: "/onboarding/inbox", cookies })).headers.location).toBe("/conta");
    expect((await app.inject({
      method: "POST", url: "/checkout/assinar", headers: { origin: "https://other.example" }, cookies,
    })).statusCode).toBe(403);
    const checkout = await app.inject({ method: "POST", url: "/checkout/assinar", headers: origin, cookies });
    expect(checkout.headers.location).toBe("https://checkout.stripe.com/c/pay/test");
    expect(billing.checkout).toHaveBeenCalledTimes(1);
    expect(billing.checkout).toHaveBeenCalledWith("1234");
    account = {
      portal_id: "1234", status: "active", paid_until: new Date(Date.now() + 10000), active: true,
      connected: true, activated: true, cancel_at_period_end: true,
    };
    const page = await app.inject({ url: "/conta", cookies });
    expect(page.body).toContain("Acesso liberado");
    expect(page.body).toContain("Cancelamento agendado");
    expect((await app.inject({ url: "/onboarding", cookies })).statusCode).toBe(200);
    const admin = await app.inject({ url: "/admin/assinaturas", headers: {
      authorization: "Basic " + Buffer.from(`admin:${billing.adminPassword}`).toString("base64"),
    } });
    expect(admin.statusCode).toBe(200);
    expect(admin.body).toContain("Operação comercial");
    const payload = JSON.stringify({
      id: "evt_test", type: "invoice.paid", livemode: false, data: { object: { customer: "cus_example" } },
    });
    const timestamp = Math.floor(Date.now() / 1000);
    const hmac = createHmac("sha256", billing.webhookSecret).update(`${timestamp}.${payload}`).digest("hex");
    const webhook = (signature: string) => app.inject({
      method: "POST", url: "/webhooks/stripe", payload,
      headers: { "content-type": "application/json", "stripe-signature": signature },
    });
    expect((await webhook("t=1,v1=fake")).statusCode).toBe(400);
    expect((await webhook(`t=${timestamp},v1=${hmac}`)).statusCode).toBe(200);
    expect(billing.sync).toHaveBeenCalledTimes(1);
    expect(billing.sync).toHaveBeenCalledWith("evt_test", "cus_example");

    installationActive = false;
    expect((await app.inject({ url: "/conta", cookies })).body).toContain("Reconectar HubSpot");
    expect((await app.inject({ url: "/onboarding", cookies })).body).toContain("Instalar na HubSpot");
  } finally {
    await app.close();
  }
});
