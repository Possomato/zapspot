import type { Pool, PoolClient } from "pg";
import { encrypt } from "../../crypto/aes-gcm.js";
import type { Env } from "../../config/env.js";
import type { SiteOnboarding } from "../../routes/zapspot-site.js";
import { HubSpotOAuthClient } from "./hubspot-oauth-client.js";

// Keep in sync with config.auth.requiredScopes in the HubSpot app manifest.
const pilotScopes = [
  "oauth", "conversations.custom_channels.read", "conversations.custom_channels.write", "conversations.read",
  "crm.objects.owners.read", "crm.objects.contacts.read", "crm.objects.contacts.write",
  "crm.objects.leads.read", "crm.objects.deals.read", "crm.objects.companies.read",
];

export function buildSiteOnboarding(
  env: Env, pool: Pool, enqueueProvision?: (tenantId: string, db: PoolClient) => Promise<void>,
): SiteOnboarding | undefined {
  if (env.HUBSPOT_SITE_ONBOARDING_ENABLED !== "true" || env.HUBSPOT_CLIENT_MODE !== "real") return;
  const { HUBSPOT_APP_ID: appId, HUBSPOT_OAUTH_REDIRECT_URI: redirectUri, HUBSPOT_CLIENT_SECRET: signingSecret } = env;
  const redirect = new URL(redirectUri);
  const permittedOrigin = redirect.protocol === "https:" ||
    (redirect.protocol === "http:" && redirect.hostname === "localhost" && env.NODE_ENV !== "production");
  if (!appId || !/^[1-9]\d*$/.test(appId) || !permittedOrigin ||
      redirect.pathname !== "/oauth/callback" || redirect.search || redirect.hash || redirect.username || redirect.password) {
    throw new Error("ZapSpot onboarding requires a valid HubSpot app and OAuth callback");
  }
  const allowedPortals = new Set(env.HUBSPOT_SITE_ALLOWED_PORTALS.split(",").filter(Boolean));
  const openInstall = env.HUBSPOT_SITE_ALLOWED_PORTALS === "*";
  const portalAllowed = (portalId: string) => openInstall || allowedPortals.has(portalId);
  if (openInstall && !enqueueProvision) throw new Error("Open onboarding requires a provisioning queue");
  if (!openInstall && !allowedPortals.size) throw new Error("Configure an allowed test portal for the ZapSpot onboarding");
  const scopes = openInstall ? [...pilotScopes, "crm.schemas.contacts.write", "crm.schemas.companies.write",
    "crm.schemas.deals.write", "automation", "conversations.write"] : pilotScopes;
  const optionalScopes = openInstall ? ["files.write", "files.read"]
    : env.ZAPSPOT_INBOX_AUDIO_MIRROR_FOLDER_ID ? ["files.write"] : undefined;
  const client = new HubSpotOAuthClient({ clientId: env.HUBSPOT_CLIENT_ID, clientSecret: signingSecret, redirectUri });

  return {
    clientId: env.HUBSPOT_CLIENT_ID, redirectUri, signingSecret, scopes,
    optionalScopes,
    async install(code) {
      const tokens = await client.exchangeCodeForTokens(code);
      const grantedScopes = tokens.scopes ?? [];
      if (!tokens.portalId || !portalAllowed(tokens.portalId) ||
          !tokens.accessToken || !tokens.refreshToken || !Number.isFinite(tokens.expiresInSeconds) ||
          tokens.expiresInSeconds <= 0 || !scopes.every(scope => grantedScopes.includes(scope))) {
        throw new Error("ZapSpot received an unexpected installation grant");
      }
      const expiresAt = new Date(Date.now() + tokens.expiresInSeconds * 1000);
      const db = await pool.connect();
      try {
        await db.query("begin");
        const tenant = await db.query<{ id: string }>(
          `insert into tenants (hubspot_portal_id, hubspot_app_id) values ($1, $2)
           on conflict (hubspot_portal_id) do update set updated_at = now()
           where tenants.hubspot_app_id = excluded.hubspot_app_id and tenants.status = 'active'
           returning id`, [tokens.portalId, appId],
        );
        const tenantId = tenant.rows[0]?.id;
        if (!tenantId) throw new Error("The HubSpot account is unavailable");
        const installed = await db.query(
          `insert into hubspot_oauth_tokens (tenant_id, access_token_enc, refresh_token_enc, expires_at, scopes)
           values ($1, $2, $3, $4, $5)
           on conflict (tenant_id) do update set access_token_enc = excluded.access_token_enc,
             refresh_token_enc = excluded.refresh_token_enc, expires_at = excluded.expires_at,
             scopes = excluded.scopes, updated_at = now()
           where hubspot_oauth_tokens.scopes <@ excluded.scopes`,
          [tenantId, encrypt(tokens.accessToken, env.ENCRYPTION_KEY),
            encrypt(tokens.refreshToken, env.ENCRYPTION_KEY), expiresAt, grantedScopes],
        );
        if (installed.rowCount !== 1) throw new Error("The new authorization would remove existing permissions");
        // Enqueue on the same connection so the OAuth grant and job commit together.
        if (openInstall) await enqueueProvision?.(tenantId, db);
        await db.query("commit");
        return tokens.portalId;
      } catch (error) {
        await db.query("rollback");
        throw error;
      } finally {
        db.release();
      }
    },
    async status(portalId) {
      if (!portalAllowed(portalId)) return null;
      const result = await pool.query<{ whatsapp: boolean }>(
        `select exists (
           select 1 from channel_accounts ca
           join meta_waba_connections w on w.id = ca.meta_waba_connection_id and w.tenant_id = ca.tenant_id
           where ca.tenant_id = t.id and w.status = 'active'
         ) as whatsapp
         from tenants t join hubspot_oauth_tokens h on h.tenant_id = t.id
         where t.hubspot_portal_id = $1 and t.hubspot_app_id = $2 and t.status = 'active'`, [portalId, appId],
      );
      return result.rows[0] ?? null;
    },
  };
}
