import { describe, expect, it, vi } from "vitest";
import { PostgresHubSpotTokenStore } from "../../src/adapters/db/postgres-hubspot-token-store.js";
import { encrypt } from "../../src/crypto/aes-gcm.js";
import type { HubSpotOAuthClient } from "../../src/adapters/hubspot/hubspot-oauth-client.js";

const ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

function fakePool(row: { access_token_enc: string; refresh_token_enc: string; expires_at: Date } | null) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("select")) {
      return { rows: row ? [row] : [] };
    }
    return { rows: [] };
  });
  return { query } as unknown as import("pg").Pool & { query: typeof query };
}

function fakeOAuthClient(result: { accessToken: string; refreshToken: string; expiresInSeconds: number }) {
  return { refreshAccessToken: vi.fn(async () => result) } as unknown as HubSpotOAuthClient & {
    refreshAccessToken: ReturnType<typeof vi.fn>;
  };
}

describe("PostgresHubSpotTokenStore", () => {
  it("returns the decrypted access token without refreshing when it's still valid", async () => {
    const accessToken = "still-valid-token";
    const pool = fakePool({
      access_token_enc: encrypt(accessToken, ENCRYPTION_KEY),
      refresh_token_enc: encrypt("refresh-token", ENCRYPTION_KEY),
      expires_at: new Date(Date.now() + 10 * 60 * 1000),
    });
    const oauthClient = fakeOAuthClient({ accessToken: "unused", refreshToken: "unused", expiresInSeconds: 1800 });
    const store = new PostgresHubSpotTokenStore({ pool, oauthClient, encryptionKey: ENCRYPTION_KEY });

    const result = await store.getValidAccessToken("tenant-1");

    expect(result).toBe(accessToken);
    expect(oauthClient.refreshAccessToken).not.toHaveBeenCalled();
  });

  it("refreshes and persists the new encrypted tokens when the stored one is expired", async () => {
    const pool = fakePool({
      access_token_enc: encrypt("expired-token", ENCRYPTION_KEY),
      refresh_token_enc: encrypt("refresh-token-old", ENCRYPTION_KEY),
      expires_at: new Date(Date.now() - 1000),
    });
    const oauthClient = fakeOAuthClient({
      accessToken: "fresh-token",
      refreshToken: "refresh-token-new",
      expiresInSeconds: 1800,
    });
    const store = new PostgresHubSpotTokenStore({ pool, oauthClient, encryptionKey: ENCRYPTION_KEY });

    const result = await store.getValidAccessToken("tenant-1");

    expect(result).toBe("fresh-token");
    expect(oauthClient.refreshAccessToken).toHaveBeenCalledWith("refresh-token-old");

    const updateCall = pool.query.mock.calls.find(([sql]: [string]) => sql.includes("update"));
    expect(updateCall).toBeDefined();
    const [, params] = updateCall as [string, unknown[]];
    expect(params[0]).toBe("tenant-1");
    // Never the plaintext token in the params we'd be sending to the DB — only ciphertext.
    expect(params as string[]).not.toContain("fresh-token");
  });

  it("refreshes when within the refresh buffer even though not technically expired yet", async () => {
    const pool = fakePool({
      access_token_enc: encrypt("about-to-expire", ENCRYPTION_KEY),
      refresh_token_enc: encrypt("refresh-token-old", ENCRYPTION_KEY),
      expires_at: new Date(Date.now() + 5_000), // 5s left
    });
    const oauthClient = fakeOAuthClient({ accessToken: "fresh-token", refreshToken: "r2", expiresInSeconds: 1800 });
    const store = new PostgresHubSpotTokenStore({
      pool,
      oauthClient,
      encryptionKey: ENCRYPTION_KEY,
      refreshBufferMs: 60_000,
    });

    const result = await store.getValidAccessToken("tenant-1");

    expect(result).toBe("fresh-token");
  });

  it("throws clearly when no tokens are stored for the tenant", async () => {
    const pool = fakePool(null);
    const oauthClient = fakeOAuthClient({ accessToken: "x", refreshToken: "y", expiresInSeconds: 1800 });
    const store = new PostgresHubSpotTokenStore({ pool, oauthClient, encryptionKey: ENCRYPTION_KEY });

    await expect(store.getValidAccessToken("tenant-unknown")).rejects.toThrow(/No HubSpot OAuth tokens/);
  });
});
