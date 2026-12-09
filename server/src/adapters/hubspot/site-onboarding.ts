import type { Pool, PoolClient } from "pg";
import { encrypt } from "../../crypto/aes-gcm.js";
import type { Env } from "../../config/env.js";
import type { SiteOnboarding, SiteSetupStatus } from "../../routes/zapspot-site.js";
import { HubSpotOAuthClient } from "./hubspot-oauth-client.js";

// Keep in sync with config.auth.requiredScopes in the HubSpot app manifest.
const requiredScopes = [
  "oauth", "conversations.custom_channels.read", "conversations.custom_channels.write", "conversations.read",
  "crm.objects.owners.read", "crm.objects.contacts.read", "crm.objects.contacts.write",
  "crm.objects.deals.read", "crm.objects.deals.write", "crm.objects.companies.read", "crm.objects.companies.write",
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
      redirect.origin !== new URL(env.PUBLIC_BASE_URL).origin ||
      redirect.pathname !== "/oauth/callback" || redirect.search || redirect.hash || redirect.username || redirect.password) {
    throw new Error("ZapSpot onboarding requires a valid HubSpot app and OAuth callback");
  }
  const portalId = env.HUBSPOT_SITE_ALLOWED_PORTALS;
  const adminPassword = env.ZAPSPOT_ADMIN_PASSWORD;
  if (!/^[1-9]\d{0,18}$/.test(portalId) || !adminPassword || adminPassword.trim().length < 24) {
    throw new Error("ZapSpot onboarding requires one configured portal and an administrator password");
  }
  const usesProvisioning = Boolean(enqueueProvision);
  // Granular replacement for the legacy `automation` scope (custom workflow actions and callbacks).
  const workflowScopes = ["workflows.all.read", "workflows.all.write", "workflows.all.delete",
    "workflows.all.publish", "workflows.all.trigger"];
  const scopes = usesProvisioning ? [...requiredScopes, "crm.schemas.contacts.write", "crm.schemas.companies.write",
    "crm.schemas.deals.write", ...workflowScopes, "conversations.write"] : requiredScopes;
  // Lead scopes are optional so accounts without access to Leads can still install.
  const optionalScopes = ["crm.objects.leads.read", "crm.objects.leads.write",
    ...(usesProvisioning ? ["files.write", "files.read"]
      : env.ZAPSPOT_INBOX_AUDIO_MIRROR_FOLDER_ID ? ["files.write"] : [])];
  const client = new HubSpotOAuthClient({
    clientId: env.HUBSPOT_CLIENT_ID, clientSecret: signingSecret, redirectUri, apiVersion: env.HUBSPOT_OAUTH_API_VERSION,
  });

  return {
    adminPassword, portalId, clientId: env.HUBSPOT_CLIENT_ID, redirectUri, signingSecret, scopes,
    optionalScopes,
    async install(code) {
      const tokens = await client.exchangeCodeForTokens(code);
      const grantedScopes = tokens.scopes ?? [];
      if (tokens.portalId !== portalId ||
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
           on conflict (hubspot_portal_id) do update set updated_at = now(), status = 'active'
           where tenants.hubspot_app_id = excluded.hubspot_app_id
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
        await enqueueProvision?.(tenantId, db);
        await db.query("commit");
        return tokens.portalId;
      } catch (error) {
        await db.query("rollback");
        throw error;
      } finally {
        db.release();
      }
    },
    retryProvision: enqueueProvision ? async (requestedPortalId) => {
      if (requestedPortalId !== portalId) return;
      const db = await pool.connect();
      try {
        const result = await db.query<{ id: string }>(
          `select t.id from tenants t join tenant_setup s on s.tenant_id = t.id
           where t.hubspot_portal_id = $1 and t.hubspot_app_id = $2 and t.status = 'active'
             and s.last_error is not null`, [portalId, appId],
        );
        const tenant = result.rows[0];
        if (tenant) await enqueueProvision(tenant.id, db);
      } finally {
        db.release();
      }
    } : undefined,
    async status(requestedPortalId) {
      if (requestedPortalId !== portalId) return null;
      const result = await pool.query<SiteSetupStatus>(
        `select
           $3::boolean as "usesProvisioning",
           s.properties_ready_at is not null as properties,
           s.files_folder_id is not null as files,
           array['files.read', 'files.write'] <@ h.scopes as "filesGranted",
           s.last_error is not null as "setupError",
           coalesce(w.status = 'active', false) as whatsapp,
           coalesce(w.status = 'suspended' and not w.registration_pending, false) as reconnect,
           exists(select 1 from channel_accounts ca where ca.tenant_id = t.id
             and ca.meta_waba_connection_id = w.id and w.status = 'active') as inbox
         from tenants t join hubspot_oauth_tokens h on h.tenant_id = t.id
         left join tenant_setup s on s.tenant_id = t.id
         left join lateral (
           select id, status, registration_pending from meta_waba_connections
           where tenant_id = t.id order by (status = 'active') desc, created_at desc, id limit 1
         ) w on true
         where t.hubspot_portal_id = $1 and t.hubspot_app_id = $2 and t.status = 'active'`,
        [portalId, appId, usesProvisioning],
      );
      const state = result.rows[0];
      return state ? (usesProvisioning ? state : { whatsapp: state.whatsapp, inbox: state.inbox, reconnect: state.reconnect }) : null;
    },
  };
}
