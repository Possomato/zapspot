import type { Pool } from "pg";
import { decrypt, encrypt } from "../../crypto/aes-gcm.js";
import type { HubSpotOAuthClient } from "../hubspot/hubspot-oauth-client.js";
import type { HubSpotTokenStore } from "../../ports/hubspot-token-store.js";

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
    }>(
      `select access_token_enc, refresh_token_enc, expires_at from hubspot_oauth_tokens where tenant_id = $1`,
      [tenantId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error(`No HubSpot OAuth tokens stored for tenant ${tenantId}`);
    }

    const expiresAt = new Date(row.expires_at).getTime();
    if (Date.now() < expiresAt - this.refreshBufferMs) {
      return decrypt(row.access_token_enc, this.options.encryptionKey);
    }

    const previousRefreshToken = decrypt(row.refresh_token_enc, this.options.encryptionKey);
    const refreshed = await this.options.oauthClient.refreshAccessToken(previousRefreshToken);
    const newExpiresAt = new Date(Date.now() + refreshed.expiresInSeconds * 1000);

    await this.options.pool.query(
      `update hubspot_oauth_tokens
       set access_token_enc = $2, refresh_token_enc = $3, expires_at = $4, updated_at = now()
       where tenant_id = $1`,
      [
        tenantId,
        encrypt(refreshed.accessToken, this.options.encryptionKey),
        encrypt(refreshed.refreshToken, this.options.encryptionKey),
        newExpiresAt,
      ],
    );

    return refreshed.accessToken;
  }
}
