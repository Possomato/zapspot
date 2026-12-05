import { randomInt } from "node:crypto";
import Fastify from "fastify";
import { Pool, type PoolClient } from "pg";
import { buildSiteOnboarding } from "../../src/adapters/hubspot/site-onboarding.js";
import type PgBoss from "pg-boss";
import { createQueue } from "../../src/queue/pgboss.js";
import { QUEUE_TOPICS } from "../../src/queue/topics.js";
import type { Env } from "../../src/config/env.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { registerZapSpotSite } from "../../src/routes/zapspot-site.js";

describe("ZapSpot site onboarding", () => {
  it("shows the product, simulates checkout and identifies the demo as a simulation", async () => {
    const app = Fastify();
    registerZapSpotSite(app);
    try {
      const home = (await app.inject("/")).body;
      expect(home).toContain("O WhatsApp da sua equipe");
      expect(home).toMatch(/<a class="button" href="\/onboarding">Iniciar instalação<\/a>/);
      expect(home).toContain("permissão para instalar aplicativos");
      expect(home).toContain("administrador do portfólio empresarial");
      expect((await app.inject("/site/styles.css")).headers["content-type"]).toContain("text/css");
      expect((await app.inject("/checkout")).body).toContain("R$ 0,00");
      const checkout = await app.inject({
        method: "POST", url: "/checkout/simular", headers: { "content-type": "text/plain" }, payload: "",
      });
      expect(checkout.statusCode).toBe(303);
      expect(checkout.headers.location).toBe("/onboarding?checkout=simulado");
      expect((await app.inject(checkout.headers.location!)).body).toContain("Simular instalação");
      expect((await app.inject("/onboarding/demo")).body).toContain("Autorização simulada");
    } finally {
      await app.close();
    }
  });

  it("protects the WhatsApp page and submission with the signed portal session and site origin", async () => {
    const app = Fastify();
    const connect = vi.fn().mockResolvedValue("connected");
    registerZapSpotSite(app, {
      clientId: "test-app", redirectUri: "https://zapspot.example/oauth/callback",
      signingSecret: "test-secret", scopes: ["oauth"], install: async code => code === "other" ? "321" : "123",
      status: async () => ({ whatsapp: false }),
    }, undefined, { appId: "456", configId: "789", graphVersion: "v26.0", connect });
    try {
      const path = "/onboarding/whatsapp";
      expect((await app.inject(path)).headers.location).toBe("/onboarding");
      expect((await app.inject({ method: "POST", url: path })).statusCode).toBe(401);
      const beforeInstall = await app.inject("/onboarding");
      expect(beforeInstall.body).toContain("Quem precisa autorizar");
      expect(beforeInstall.body).toContain("permissão para instalar aplicativos");
      expect(beforeInstall.body).toContain("administrador do portfólio empresarial");
      const start = await app.inject("/oauth/install");
      const state = start.cookies[0]!;
      const callback = await app.inject({ url: `/oauth/callback?code=valid&state=${new URL(start.headers.location!).searchParams.get("state")}`,
        cookies: { [state.name]: state.value } });
      const session = callback.cookies.find(cookie => cookie.name === "__Host-zapspot-onboarding")!;
      const cookies = { [session.name]: session.value };
      const page = await app.inject({ url: path, cookies });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('data-meta-app-id="456"');
      expect(page.headers["content-security-policy"]).toContain("https://connect.facebook.net");
      expect((await app.inject("/site/whatsapp-signup.js")).statusCode).toBe(200);
      const payload = { code: "fixture-code", wabaId: "10", phoneNumberId: "20", businessId: "30" };
      const signupSession = /data-signup-session="([^"]+)"/.exec(page.body)![1]!;
      const submit = (origin: string, fields: object, sessionHeader = signupSession) => app.inject({
        method: "POST", url: path, cookies, headers: { origin, "x-zapspot-signup-session": sessionHeader }, payload: fields,
      });
      const otherStart = await app.inject("/oauth/install");
      const otherState = otherStart.cookies[0]!;
      const other = await app.inject({
        url: `/oauth/callback?code=other&state=${new URL(otherStart.headers.location!).searchParams.get("state")}`,
        cookies: { [otherState.name]: otherState.value },
      });
      const otherSession = other.cookies.find(cookie => cookie.name === "__Host-zapspot-onboarding")!;
      const switched = await app.inject({ method: "POST", url: path, payload,
        cookies: { [otherSession.name]: otherSession.value },
        headers: { origin: "https://zapspot.example", "x-zapspot-signup-session": signupSession } });
      expect(switched.statusCode).toBe(401);
      expect((await submit("https://elsewhere.example", payload)).statusCode).toBe(403);
      expect((await submit("https://zapspot.example", { ...payload, phoneNumberId: "invalid" })).statusCode).toBe(400);
      expect(connect).not.toHaveBeenCalled();
      expect((await submit("https://zapspot.example", payload)).statusCode).toBe(204);
      expect(connect).toHaveBeenCalledWith("123", payload);
    } finally {
      await app.close();
    }
  });

  it("rejects a forged callback and displays the verified portal after authorization", async () => {
    const app = Fastify();
    const install = vi.fn(async () => "52159134");
    registerZapSpotSite(app, {
      clientId: "test-app", redirectUri: "https://zapspot.example/oauth/callback",
      signingSecret: "test-secret", scopes: ["oauth"], install,
      status: async () => ({ whatsapp: false }),
    });
    try {
      const forged = await app.inject("/oauth/callback?code=fake&state=fake");
      expect(forged.headers.location).toBe("/onboarding?result=erro");
      expect(install).not.toHaveBeenCalled();
      const start = await app.inject("/oauth/install");
      const destination = new URL(start.headers.location!);
      expect(destination.origin).toBe("https://app.hubspot.com");
      const stateCookie = start.cookies[0]!;
      expect(stateCookie.name).toBe("__Host-zapspot-state");
      expect(stateCookie.httpOnly).toBe(true);
      expect(stateCookie.secure).toBe(true);
      const callback = await app.inject({
        url: `/oauth/callback?code=valid&state=${destination.searchParams.get("state")}`,
        cookies: { [stateCookie.name]: stateCookie.value },
      });
      expect(install).toHaveBeenCalledWith("valid");
      const session = callback.cookies.find(item => item.name === "__Host-zapspot-onboarding")!;
      const complete = await app.inject({ url: "/onboarding", cookies: { [session.name]: session.value } });
      expect(complete.body).toContain("Conta conectada.");
      expect(complete.body).toContain("O número de WhatsApp ainda precisa ser conectado");
      expect(complete.body).toContain("app.hubspot.com/contacts/52159134/objects/0-1");
    } finally {
      await app.close();
    }
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("ZapSpot site OAuth with Postgres", () => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  let boss: PgBoss;
  beforeAll(async () => { boss = await createQueue(process.env.TEST_DATABASE_URL!, true); });
  afterAll(async () => {
    await boss?.stop();
    await pool.end();
  });

  it("reactivates the same tenant after a new HubSpot authorization", async () => {
    const portalId = randomInt(2_000_000_000_000, 2_500_000_000_000);
    const onboarding = buildSiteOnboarding({
      HUBSPOT_SITE_ONBOARDING_ENABLED: "true", HUBSPOT_CLIENT_MODE: "real",
      HUBSPOT_SITE_ALLOWED_PORTALS: String(portalId), HUBSPOT_APP_ID: "1234",
      HUBSPOT_OAUTH_REDIRECT_URI: "https://zapspot.example/oauth/callback",
      HUBSPOT_CLIENT_ID: "test-app", HUBSPOT_CLIENT_SECRET: "test-secret",
      ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
    } as Env, pool)!;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      access_token: "test-access", refresh_token: "test-refresh", expires_in: 1800,
      hub_id: portalId, scopes: onboarding.scopes,
    })));
    try {
      await onboarding.install("first-code");
      const { rows: [tenant] } = await pool.query<{ id: string }>(
        "update tenants set status = 'suspended' where hubspot_portal_id = $1 returning id", [portalId],
      );
      expect(await onboarding.status(String(portalId))).toBeNull();
      await onboarding.install("new-code");
      expect((await pool.query("select id, status from tenants where hubspot_portal_id = $1", [portalId])).rows)
        .toEqual([{ id: tenant!.id, status: "active" }]);
    } finally {
      vi.unstubAllGlobals();
      await pool.query("delete from tenants where hubspot_portal_id = $1", [portalId]);
    }
  });

  it.each([
    ["*", false, false, "/onboarding"],
    ["123", false, false, "/onboarding?result=erro"],
    ["*", true, false, "/onboarding?result=erro"],
    ["*", false, true, "/conta"],
  ])("handles portal configuration %s, queue failure %s and enabled billing %s", async (allowedPortals, failQueue, billingEnabled, location) => {
    const portalId = randomInt(1_000_000_000_000, 2_000_000_000_000);
    const app = Fastify();
    let pendingTenantId: string | undefined;
    const enqueue = vi.fn(async (tenantId: string, db: PoolClient) => {
      pendingTenantId = tenantId;
      const result = await db.query("select 1 from hubspot_oauth_tokens where tenant_id = $1", [tenantId]);
      expect(result.rowCount).toBe(1);
      const options = { singletonKey: tenantId, db: { executeSql: (sql: string, values: unknown[]) => db.query(sql, values) } };
      expect(await boss.send(QUEUE_TOPICS.TENANT_PROVISION, { tenantId }, options)).toEqual(expect.any(String));
      expect(await boss.send(QUEUE_TOPICS.TENANT_PROVISION, { tenantId }, options)).toBeNull();
      if (failQueue) throw new Error("Simulated failure after queue insert");
    });
    const onboarding = buildSiteOnboarding({
      HUBSPOT_SITE_ONBOARDING_ENABLED: "true", HUBSPOT_CLIENT_MODE: "real",
      HUBSPOT_SITE_ALLOWED_PORTALS: allowedPortals, HUBSPOT_APP_ID: "1234",
      HUBSPOT_OAUTH_REDIRECT_URI: "https://zapspot.example/oauth/callback",
      HUBSPOT_CLIENT_ID: "test-app", HUBSPOT_CLIENT_SECRET: "test-secret",
      ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
    } as Env, pool, enqueue);
    registerZapSpotSite(app, onboarding, billingEnabled ? {
      origin: "https://zapspot.example", adminPassword: "fixture-admin", webhookSecret: "fixture-webhook",
      summary: async () => null, checkout: async () => null, customerPortal: async () => null,
      dashboard: async () => ({ accounts: [], billed: 0, paid: 0 }), sync: async () => {},
    } : undefined);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      access_token: "test-access", refresh_token: "test-refresh", expires_in: 1800,
      hub_id: portalId, scopes: onboarding!.scopes,
    })));
    try {
      const start = await app.inject("/oauth/install");
      const destination = new URL(start.headers.location!);
      if (allowedPortals === "*") {
        expect(destination.searchParams.get("scope")!.split(" ")).toEqual(expect.arrayContaining([
          "crm.schemas.contacts.write", "crm.schemas.companies.write", "crm.schemas.deals.write",
          "workflows.all.write", "workflows.all.trigger", "conversations.write",
        ]));
        expect(destination.searchParams.get("optional_scope")).toBe("files.write files.read");
      }
      const state = start.cookies[0]!;
      const callback = await app.inject({
        url: `/oauth/callback?code=valid&state=${destination.searchParams.get("state")}`,
        cookies: { [state.name]: state.value },
      });
      expect(callback.headers.location).toBe(location);
      if (billingEnabled) {
        const session = callback.cookies.find(cookie => cookie.name === "__Host-zapspot-onboarding")!;
        const cookies = { [session.name]: session.value };
        expect((await app.inject({ url: "/onboarding/whatsapp", cookies })).headers.location).toBe("/conta");
      }
      expect(enqueue).toHaveBeenCalledTimes(allowedPortals === "*" ? 1 : 0);
      const installed = allowedPortals === "*" && !failQueue;
      expect(await onboarding!.status(String(portalId))).toEqual(installed ? {
        whatsapp: false, inbox: false, reconnect: false, usesProvisioning: true, properties: false,
        files: false, filesGranted: false, setupError: false,
      } : null);
      const jobs = await pool.query(
        "select retry_limit, retry_backoff from pgboss.job where name = $1 and singleton_key = $2",
        [QUEUE_TOPICS.TENANT_PROVISION, pendingTenantId],
      );
      expect(jobs.rows).toEqual(installed ? [{ retry_limit: 5, retry_backoff: true }] : []);
    } finally {
      vi.unstubAllGlobals();
      await app.close();
      await pool.query("delete from pgboss.job where name = $1 and singleton_key = $2",
        [QUEUE_TOPICS.TENANT_PROVISION, pendingTenantId]);
      await pool.query("delete from tenants where id = $1 and hubspot_portal_id = $2", [pendingTenantId, portalId]);
    }
  });
});
