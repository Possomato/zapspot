/**
 * Resolves a tenant's current HubSpot OAuth access token, refreshing it first if it's expired
 * (or close to it). Backed by the `hubspot_oauth_tokens` table, encrypted at rest (AES-256-GCM
 * — see crypto/aes-gcm.ts). There is no fake implementation: nothing in the message-flow ports
 * (HubSpotClient) depends on this directly in a way tests need to fake — only
 * RealHubSpotClient and RealHubSpotClient's own tests (against a local fake HTTP server) touch
 * it.
 */
export interface HubSpotTokenStore {
  getValidAccessToken(tenantId: string): Promise<string>;
}

export class TenantRevokedError extends Error {
  constructor() { super("HubSpot authorization was revoked"); }
}
