import { randomInt } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import type PgBoss from "pg-boss";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildInstallation } from "../../src/adapters/hubspot/installation.js";
import { createQueue } from "../../src/queue/pgboss.js";
import { QUEUE_TOPICS } from "../../src/queue/topics.js";
import type { Env } from "../../src/config/env.js";
const origin = "https://zapspot.example";

describe.skipIf(!process.env.TEST_DATABASE_URL)("Local installation OAuth with Postgres", () => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  let boss: PgBoss;
  beforeAll(async () => { boss = await createQueue(process.env.TEST_DATABASE_URL!, true); });
  afterAll(async () => {
    await boss?.stop();
    await pool.end();
  });

  it("reactivates the same tenant after a new HubSpot authorization", async () => {
    const portalId = randomInt(2_000_000_000_000, 2_500_000_000_000);
    const onboarding = buildInstallation({
      HUBSPOT_CLIENT_MODE: "real",
      HUBSPOT_PORTAL_ID: String(portalId), HUBSPOT_APP_ID: "1234",
      HUBSPOT_OAUTH_REDIRECT_URI: "http://localhost:3104/oauth/callback", PUBLIC_BASE_URL: origin,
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
    [true, false],
    [false, false],
    [true, true],
  ])("limits OAuth to the configured portal (match %s, queue failure %s)", async (portalMatches, failQueue) => {
    const portalId = randomInt(1_000_000_000_000, 2_000_000_000_000);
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
    const onboarding = buildInstallation({
      HUBSPOT_CLIENT_MODE: "real",
      HUBSPOT_PORTAL_ID: portalMatches ? String(portalId) : "123", HUBSPOT_APP_ID: "1234",
      HUBSPOT_OAUTH_REDIRECT_URI: "http://localhost:3104/oauth/callback", PUBLIC_BASE_URL: origin,
      HUBSPOT_CLIENT_ID: "test-app", HUBSPOT_CLIENT_SECRET: "test-secret",
      ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
    } as Env, pool, enqueue);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      access_token: "test-access", refresh_token: "test-refresh", expires_in: 1800,
      hub_id: portalId, scopes: onboarding!.scopes,
    })));
    try {
      expect(onboarding.scopes).toEqual(expect.arrayContaining([
        "crm.schemas.contacts.write", "crm.schemas.companies.write", "crm.schemas.deals.write",
        "workflows.all.write", "workflows.all.trigger", "conversations.write",
      ]));
      if (portalMatches && !failQueue) await onboarding.install("valid-code");
      else await expect(onboarding.install("valid-code")).rejects.toThrow();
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
      await pool.query("delete from pgboss.job where name = $1 and singleton_key = $2",
        [QUEUE_TOPICS.TENANT_PROVISION, pendingTenantId]);
      await pool.query("delete from tenants where id = $1 and hubspot_portal_id = $2", [pendingTenantId, portalId]);
    }
  });
});
