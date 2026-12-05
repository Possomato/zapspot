import type { Pool } from "pg";
import { decrypt, encrypt } from "../../crypto/aes-gcm.js";
import { HubSpotRefreshRejectedError, type HubSpotOAuthClient } from "../hubspot/hubspot-oauth-client.js";
import { TenantRevokedError, type HubSpotTokenStore } from "../../ports/hubspot-token-store.js";

export interface PostgresHubSpotTokenStoreOptions {
  pool: Pool;
  oauthClient: HubSpotOAuthClient;
  encryptionKey: string;
  /** Refresh this many ms before the stored expiry, not exactly at it, so a slow request
   * doesn't start with a token that expires mid-flight. */
  refreshBufferMs?: number;
}

const DEFAULT_REFRESH_BUFFER_MS = 60_000;

export class PostgresHubSpotTokenStore implements HubSpotTokenStore {
  private readonly refreshBufferMs: number;

  constructor(private readonly options: PostgresHubSpotTokenStoreOptions) {
    this.refreshBufferMs = options.refreshBufferMs ?? DEFAULT_REFRESH_BUFFER_MS;
  }

  async getValidAccessToken(tenantId: string): Promise<string> {
    const result = await this.options.pool.query<{
      access_token_enc: string;
      refresh_token_enc: string;
      expires_at: Date;
      status: string;
    }>(
      `select o.access_token_enc, o.refresh_token_enc, o.expires_at, t.status
       from hubspot_oauth_tokens o join tenants t on t.id = o.tenant_id where o.tenant_id = $1`,
      [tenantId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error(`No HubSpot OAuth tokens stored for tenant ${tenantId}`);
    }

    if (row.status === "suspended") throw new TenantRevokedError();
    const expiresAt = new Date(row.expires_at).getTime();
    if (Date.now() < expiresAt - this.refreshBufferMs) {
      return decrypt(row.access_token_enc, this.options.encryptionKey);
    }

    const previousRefreshToken = decrypt(row.refresh_token_enc, this.options.encryptionKey);
    let refreshed;
    try {
      refreshed = await this.options.oauthClient.refreshAccessToken(previousRefreshToken);
    } catch (error) {
      if (!(error instanceof HubSpotRefreshRejectedError)) throw error;
      if (!await this.suspendCurrentGrant(tenantId, row.refresh_token_enc)) {
        return this.getValidAccessToken(tenantId);
      }
      throw new TenantRevokedError();
    }
    const newExpiresAt = new Date(Date.now() + refreshed.expiresInSeconds * 1000);

    const update = await this.options.pool.query(
      `update hubspot_oauth_tokens
       set access_token_enc = $2, refresh_token_enc = $3, expires_at = $4, updated_at = now()
       where tenant_id = $1 and refresh_token_enc = $5`,
      [
        tenantId,
        encrypt(refreshed.accessToken, this.options.encryptionKey),
        encrypt(refreshed.refreshToken, this.options.encryptionKey),
        newExpiresAt,
        row.refresh_token_enc,
      ],
    );

    return update.rowCount === 0 ? this.getValidAccessToken(tenantId) : refreshed.accessToken;
  }

  private async suspendCurrentGrant(tenantId: string, refreshToken: string): Promise<boolean> {
    const db = await this.options.pool.connect();
    try {
      await db.query("begin");
      // The install callback locks the tenant before replacing its grant.
      await db.query("select id from tenants where id = $1 for update", [tenantId]);
      const suspended = await db.query(
        `update tenants t set status = 'suspended', updated_at = now()
         where t.id = $1 and t.status = 'active' and exists (
           select 1 from hubspot_oauth_tokens o where o.tenant_id = t.id and o.refresh_token_enc = $2
         )`, [tenantId, refreshToken],
      );
      await db.query("commit");
      return suspended.rowCount === 1;
    } catch (error) {
      await db.query("rollback");
      throw error;
    } finally {
      db.release();
    }
  }
}
