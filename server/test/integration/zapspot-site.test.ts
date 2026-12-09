import { randomInt } from "node:crypto";
import Fastify from "fastify";
import { Pool, type PoolClient } from "pg";
import { buildSiteOnboarding } from "../../src/adapters/hubspot/site-onboarding.js";
import type PgBoss from "pg-boss";
import { createQueue } from "../../src/queue/pgboss.js";
import { QUEUE_TOPICS } from "../../src/queue/topics.js";
import type { Env } from "../../src/config/env.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { registerRawBodyCapture } from "../../src/plugins/raw-body.js";
import { registerZapSpotSite } from "../../src/routes/zapspot-site.js";

const password = "fixture-admin-password-24";
const authorization = "Basic " + Buffer.from(`admin:${password}`).toString("base64");
const origin = "https://zapspot.example";
const payload = { token: "fixture-meta-token", wabaId: "10", phoneNumberId: "20", businessId: "30" };

describe("ZapSpot site onboarding", () => {
  it("offers instance setup and leaves removed surfaces unavailable", async () => {
    const app = Fastify();
    registerZapSpotSite(app);
    try {
      const home = (await app.inject("/")).body;
      expect(home).toContain("Configurar instância");
      expect(home).not.toContain("R$");
      expect((await app.inject("/onboarding")).statusCode).toBe(503);
      expect((await app.inject("/oauth/install")).statusCode).toBe(503);
      for (const url of ["/checkout", "/conta", "/admin/billing", "/site/whatsapp-signup.js",
        "/inbox", "/api/inbox/session", "/site/inbox.js", "/site/inbox.css"]) {
        expect((await app.inject(url)).statusCode).toBe(404);
      }
      expect((await app.inject({ method: "POST", url: "/webhooks/stripe" })).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("exposes only public instance details for the independently hosted web process", async () => {
    const app = Fastify();
    registerZapSpotSite(app, undefined, undefined, undefined, { operatorName: "<Company>" });
    try {
      const status = await app.inject("/api/instance");
      expect(status.statusCode).toBe(200);
      expect(status.json()).toEqual({ operatorName: "<Company>" });
      const home = (await app.inject("/")).body;
      expect(home).toContain("&lt;Company&gt;");
      expect(home).not.toContain('href="/inbox"');
    } finally {
      await app.close();
    }
  });

  it("requires the instance administrator for every setup and OAuth entry point", async () => {
    const app = Fastify();
    const install = vi.fn(async () => "123");
    registerZapSpotSite(app, {
      adminPassword: password, portalId: "123", clientId: "test-app", redirectUri: origin + "/oauth/callback",
      signingSecret: "test-secret", scopes: ["oauth"], install,
      status: async () => ({ whatsapp: true, inbox: true }),
    });
    try {
      for (const url of ["/onboarding", "/onboarding/whatsapp", "/onboarding/inbox", "/oauth/install", "/oauth/callback?code=fake"]) {
        for (const headers of [{}, { authorization: "Basic " + Buffer.from("admin:wrong").toString("base64") }]) {
          const denied = await app.inject({ url, headers });
          expect(denied.statusCode).toBe(401);
          expect(denied.headers["www-authenticate"]).toContain("Basic");
          expect(denied.headers["cache-control"]).toBe("no-store");
        }
      }
      for (const url of ["/onboarding/whatsapp", "/onboarding/inbox", "/onboarding/retry"]) {
        expect((await app.inject({ url, method: "POST", headers: { origin } })).statusCode).toBe(401);
        expect((await app.inject({ url, method: "POST", headers: { authorization, origin: "https://elsewhere.example" } })).statusCode).toBe(403);
      }
      expect(install).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("uses signed OAuth state and submits Meta credentials only after authenticated same-origin confirmation", async () => {
    const logs: string[] = [];
    const app = Fastify({ logger: { level: "trace", stream: { write: (line: string) => { logs.push(line); } } } });
    registerRawBodyCapture(app);
    const connect = vi.fn().mockResolvedValue("connected");
    const install = vi.fn(async () => "123");
    registerZapSpotSite(app, {
      adminPassword: password, portalId: "123", clientId: "test-app", redirectUri: origin + "/oauth/callback",
      signingSecret: "test-secret", scopes: ["oauth"], install, status: async () => ({ whatsapp: true, inbox: true }),
    }, { connect });
    try {
      const path = "/onboarding/whatsapp";
      const headers = { authorization, origin };
      const start = await app.inject({ url: "/oauth/install", headers });
      const state = start.cookies[0]!;
      expect(state.httpOnly).toBe(true);
      expect(state.secure).toBe(true);
      const destination = new URL(start.headers.location!);
      expect(destination.origin).toBe("https://app.hubspot.com");
      const forged = await app.inject({ url: "/oauth/callback?code=fake&state=fake", headers });
      expect(forged.headers.location).toBe("/onboarding?result=erro");
      expect(install).not.toHaveBeenCalled();
      const callback = await app.inject({ url: `/oauth/callback?code=valid&state=${destination.searchParams.get("state")}`,
        headers, cookies: { [state.name]: state.value } });
      const session = callback.cookies.find(cookie => cookie.name === "__Host-zapspot-onboarding")!;
      const cookies = { [session.name]: session.value };
      const page = await app.inject({ url: path, headers, cookies });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('type="password"');
      expect(page.body).toContain('name="token"');
      expect(page.headers["cache-control"]).toBe("no-store");
      const binding = /name="binding" value="([^"]+)"/.exec(page.body)![1]!;
      const submit = (cookie: Record<string, string>, fields: object) =>
        app.inject({ method: "POST", url: path, cookies: cookie,
          headers: { ...headers, "content-type": "application/x-www-form-urlencoded" },
          payload: new URLSearchParams(fields as Record<string, string>).toString() });
      expect((await submit({}, { ...payload, binding })).statusCode).toBe(401);
      expect((await submit(cookies, { ...payload, binding: "fake" })).statusCode).toBe(401);
      expect((await submit(cookies, { ...payload, binding, phoneNumberId: "invalid" })).statusCode).toBe(400);
      expect(connect).not.toHaveBeenCalled();
      const connected = await submit(cookies, { ...payload, binding });
      expect(connected.statusCode).toBe(303);
      expect(connected.headers.location).toBe("/onboarding");
      expect(connected.body).not.toContain(payload.token);
      expect(connect).toHaveBeenCalledWith("123", payload);
      connect.mockRejectedValueOnce(new Error(payload.token));
      const upstreamFailure = await submit(cookies, { ...payload, binding });
      expect(upstreamFailure.headers.location).toBe("/onboarding/whatsapp?result=meta_failed");
      expect(upstreamFailure.body).not.toContain(payload.token);
      const malformed = await app.inject({ method: "POST", url: path, cookies,
        headers: { ...headers, "content-type": "application/json" },
        payload: "invalid " + payload.token,
      });
      expect(malformed.statusCode).toBe(415);
      expect(malformed.body).not.toContain(payload.token);
      expect(logs.join("")).not.toContain(payload.token);
      expect(logs.join("")).not.toContain(authorization);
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
      HUBSPOT_OAUTH_REDIRECT_URI: origin + "/oauth/callback", PUBLIC_BASE_URL: origin,
      ZAPSPOT_ADMIN_PASSWORD: password,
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
    [true, false, "/onboarding"],
    [false, false, "/onboarding?result=erro"],
    [true, true, "/onboarding?result=erro"],
  ])("limits OAuth to the configured portal (match %s, queue failure %s)", async (portalMatches, failQueue, location) => {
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
      HUBSPOT_SITE_ALLOWED_PORTALS: portalMatches ? String(portalId) : "123", HUBSPOT_APP_ID: "1234",
      HUBSPOT_OAUTH_REDIRECT_URI: origin + "/oauth/callback", PUBLIC_BASE_URL: origin,
      ZAPSPOT_ADMIN_PASSWORD: password,
      HUBSPOT_CLIENT_ID: "test-app", HUBSPOT_CLIENT_SECRET: "test-secret",
      ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
    } as Env, pool, enqueue);
    registerZapSpotSite(app, onboarding);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      access_token: "test-access", refresh_token: "test-refresh", expires_in: 1800,
      hub_id: portalId, scopes: onboarding!.scopes,
    })));
    try {
      const start = await app.inject({ url: "/oauth/install", headers: { authorization } });
      const destination = new URL(start.headers.location!);
      const scopes = destination.searchParams.get("scope")!.split(" ");
      expect(scopes).toEqual(expect.arrayContaining([
        "crm.schemas.contacts.write", "crm.schemas.companies.write", "crm.schemas.deals.write",
        "workflows.all.write", "workflows.all.trigger", "conversations.write",
        "crm.objects.deals.read", "crm.objects.companies.read",
      ]));
      expect(scopes).not.toContain("crm.objects.deals.write");
      expect(scopes).not.toContain("crm.objects.companies.write");
      expect(destination.searchParams.get("scope")).not.toContain("crm.objects.leads.");
      expect(destination.searchParams.get("optional_scope")?.split(" ")).toEqual([
        "crm.objects.leads.read", "files.write", "files.read",
      ]);
      const state = start.cookies[0]!;
      const callback = await app.inject({
        url: `/oauth/callback?code=valid&state=${destination.searchParams.get("state")}`,
        headers: { authorization }, cookies: { [state.name]: state.value },
      });
      expect(callback.headers.location).toBe(location);
      expect(enqueue).toHaveBeenCalledTimes(portalMatches ? 1 : 0);
      const installed = portalMatches && !failQueue;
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
