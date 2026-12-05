import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PostgresHubSpotTokenStore } from "../../src/adapters/db/postgres-hubspot-token-store.js";
import { decrypt, encrypt } from "../../src/crypto/aes-gcm.js";
import { TenantRevokedError } from "../../src/ports/hubspot-token-store.js";
import { HubSpotRefreshRejectedError, type HubSpotOAuthClient } from "../../src/adapters/hubspot/hubspot-oauth-client.js";

/**
 * The unit test for PostgresHubSpotTokenStore uses a fake Pool stub to exercise the
 * expiry/refresh decision logic in isolation; this one runs the real SQL (select + update on
 * hubspot_oauth_tokens, through actual encrypt/decrypt) against real Postgres, same rationale
 * as the other *.postgres.test.ts files in this directory.
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
const ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

describe.skipIf(!databaseUrl)("PostgresHubSpotTokenStore (real Postgres)", () => {
  const pool = new Pool({ connectionString: databaseUrl });
  let tenantId: string;

  beforeAll(async () => {
    const result = await pool.query<{ id: string }>(
      `insert into tenants (hubspot_portal_id, hubspot_app_id) values ($1, 1) returning id`,
      [Math.floor(Math.random() * 1_000_000_000)],
    );
    tenantId = result.rows[0]!.id;
  });

  afterAll(async () => {
    await pool.query(`delete from tenants where id = $1`, [tenantId]);
    await pool.end();
  });

  it("returns the decrypted token without touching the row when still valid", async () => {
    await pool.query(
      `insert into hubspot_oauth_tokens (tenant_id, access_token_enc, refresh_token_enc, expires_at, scopes)
       values ($1, $2, $3, $4, '{}')`,
      [
        tenantId,
        encrypt("valid-access-token", ENCRYPTION_KEY),
        encrypt("valid-refresh-token", ENCRYPTION_KEY),
        new Date(Date.now() + 10 * 60 * 1000),
      ],
    );
    const oauthClient = { refreshAccessToken: vi.fn() } as unknown as HubSpotOAuthClient;
    const store = new PostgresHubSpotTokenStore({ pool, oauthClient, encryptionKey: ENCRYPTION_KEY });

    const token = await store.getValidAccessToken(tenantId);

    expect(token).toBe("valid-access-token");
    expect(oauthClient.refreshAccessToken).not.toHaveBeenCalled();
  });

  it("refreshes and persists new encrypted tokens when expired, readable back by decrypt", async () => {
    const otherTenant = await pool.query<{ id: string }>(
      `insert into tenants (hubspot_portal_id, hubspot_app_id) values ($1, 1) returning id`,
      [Math.floor(Math.random() * 1_000_000_000)],
    );
    const expiredTenantId = otherTenant.rows[0]!.id;
    await pool.query(
      `insert into hubspot_oauth_tokens (tenant_id, access_token_enc, refresh_token_enc, expires_at, scopes)
       values ($1, $2, $3, $4, '{}')`,
      [
        expiredTenantId,
        encrypt("expired-access-token", ENCRYPTION_KEY),
        encrypt("old-refresh-token", ENCRYPTION_KEY),
        new Date(Date.now() - 1000),
      ],
    );
    const oauthClient = {
      refreshAccessToken: vi.fn(async (previous: string) => {
        expect(previous).toBe("old-refresh-token");
        return { accessToken: "new-access-token", refreshToken: "new-refresh-token", expiresInSeconds: 1800 };
      }),
    } as unknown as HubSpotOAuthClient;
    const store = new PostgresHubSpotTokenStore({ pool, oauthClient, encryptionKey: ENCRYPTION_KEY });

    const token = await store.getValidAccessToken(expiredTenantId);
    expect(token).toBe("new-access-token");

    const { rows } = await pool.query<{ access_token_enc: string; refresh_token_enc: string }>(
      `select access_token_enc, refresh_token_enc from hubspot_oauth_tokens where tenant_id = $1`,
      [expiredTenantId],
    );
    expect(decrypt(rows[0]!.access_token_enc, ENCRYPTION_KEY)).toBe("new-access-token");
    expect(decrypt(rows[0]!.refresh_token_enc, ENCRYPTION_KEY)).toBe("new-refresh-token");

    await pool.query(`delete from tenants where id = $1`, [expiredTenantId]);
  });

  it("suspends the tenant on an explicitly rejected refresh and skips later refresh attempts", async () => {
    await pool.query("update hubspot_oauth_tokens set expires_at = now() where tenant_id = $1", [tenantId]);
    const refreshAccessToken = vi.fn().mockRejectedValue(new HubSpotRefreshRejectedError());
    const store = new PostgresHubSpotTokenStore({
      pool, oauthClient: { refreshAccessToken } as unknown as HubSpotOAuthClient, encryptionKey: ENCRYPTION_KEY,
    });
    await expect(store.getValidAccessToken(tenantId)).rejects.toBeInstanceOf(TenantRevokedError);
    await expect(store.getValidAccessToken(tenantId)).rejects.toBeInstanceOf(TenantRevokedError);
    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect((await pool.query("select status from tenants where id = $1", [tenantId])).rows).toEqual([{ status: "suspended" }]);
  });

  it("throws when no row exists for the tenant", async () => {
    const oauthClient = { refreshAccessToken: vi.fn() } as unknown as HubSpotOAuthClient;
    const store = new PostgresHubSpotTokenStore({ pool, oauthClient, encryptionKey: ENCRYPTION_KEY });

    await expect(store.getValidAccessToken(randomUUID())).rejects.toThrow(/No HubSpot OAuth tokens/);
  });
});
