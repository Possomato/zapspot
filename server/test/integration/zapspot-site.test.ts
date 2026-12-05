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
      expect((await app.inject("/")).body).toContain("O WhatsApp da sua equipe");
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

  it.each([
    ["*", false, "/onboarding"],
    ["123", false, "/onboarding?result=erro"],
    ["*", true, "/onboarding?result=erro"],
  ])("installs with portal configuration %s and simulated queue failure %s", async (allowedPortals, failQueue, location) => {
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
    registerZapSpotSite(app, onboarding);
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
          "automation", "conversations.write",
        ]));
        expect(destination.searchParams.get("optional_scope")).toBe("files.write files.read");
      }
      const state = start.cookies[0]!;
      const callback = await app.inject({
        url: `/oauth/callback?code=valid&state=${destination.searchParams.get("state")}`,
        cookies: { [state.name]: state.value },
      });
      expect(callback.headers.location).toBe(location);
      expect(enqueue).toHaveBeenCalledTimes(allowedPortals === "*" ? 1 : 0);
      const installed = allowedPortals === "*" && !failQueue;
      expect(await onboarding!.status(String(portalId))).toEqual(installed ? { whatsapp: false } : null);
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
