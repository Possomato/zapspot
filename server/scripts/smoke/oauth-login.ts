/**
 * MANUAL SMOKE TEST — never run this from a test file or CI. Opens HubSpot's real OAuth
 * authorize URL and makes a REAL token exchange call once you approve the install.
 *
 * Run from the `server/` directory, with the repo root's .env loaded:
 *
 *   npx tsx --env-file=../.env scripts/smoke/oauth-login.ts
 *
 * Replaces the old manual "paste HUBSPOT_OAUTH_CODE before it expires" flow: this script
 * starts a local server on the redirect URI, captures the `code` from HubSpot's redirect the
 * instant it arrives, and exchanges it right away. Run it once; later smoke scripts reuse/
 * refresh the cached token via scripts/smoke/shared/oauth-token-cache.ts.
 *
 * Needs in .env: HUBSPOT_CLIENT_ID, HUBSPOT_CLIENT_SECRET, HUBSPOT_OAUTH_REDIRECT_URI.
 * Optional: HUBSPOT_INSTALL_URL — if set, used verbatim as the authorize URL instead of one
 * built from HUBSPOT_CLIENT_ID/HUBSPOT_OAUTH_REDIRECT_URI + the scopes below (useful when
 * copying the "Exemplo de URL de instalação" straight from the app's Distribution tab).
 *
 * Never logs the authorization code or any token.
 */
import { exec } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HubSpotOAuthClient } from "../../src/adapters/hubspot/hubspot-oauth-client.js";
import { buildAuthorizeUrl } from "./shared/oauth-authorize-url.js";
import { waitForOAuthCallback } from "./shared/oauth-callback-server.js";
import { writeCache } from "./shared/oauth-token-cache.js";
import { createPool } from "../../src/db/client.js";
import { encrypt } from "../../src/crypto/aes-gcm.js";
import { requireEnv } from "./shared/require-env.js";

interface AppHsMeta {
  config: { auth: { requiredScopes: string[]; conditionallyRequiredScopes?: string[] } };
}

function loadRequiredScopes(): string[] {
  const path = fileURLToPath(new URL("../../../hubspot-project/src/app/app-hsmeta.json", import.meta.url));
  const meta = JSON.parse(readFileSync(path, "utf8")) as AppHsMeta;
  const { requiredScopes, conditionallyRequiredScopes = [] } = meta.config.auth;
  const selectedScopes = conditionallyRequiredScopes.filter(scope =>
    (scope === "crm.schemas.contacts.write" && process.argv.includes("--contact-properties")) ||
    (scope.startsWith("workflows.all.") && process.argv.includes("--workflow-actions")) ||
    (scope === "conversations.write" && process.argv.includes("--reopen-thread")));
  return [...requiredScopes, ...selectedScopes];
}

function tryOpenInBrowser(url: string): void {
  if (process.platform !== "darwin") {
    return;
  }
  exec(`open ${JSON.stringify(url)}`, () => {
    // Best-effort only — the URL is already printed above for the user to open by hand.
  });
}

async function main(): Promise<void> {
  const reopen = process.argv.includes("--reopen-thread");
  const pilotPortal = reopen ? requireEnv("HUBSPOT_REOPEN_THREAD_CONTACT").split(":")[0] : undefined;
  if (reopen && pilotPortal !== requireEnv("HUBSPOT_TEST_PORTAL_ID")) {
    throw new Error("Reopen OAuth requires the configured test portal");
  }
  const clientId = requireEnv("HUBSPOT_CLIENT_ID");
  const clientSecret = requireEnv("HUBSPOT_CLIENT_SECRET");
  const redirectUri = requireEnv("HUBSPOT_OAUTH_REDIRECT_URI");
  const redirectUrl = new URL(redirectUri);

  const authorizeUrl = buildAuthorizeUrl({
    clientId,
    redirectUri,
    scopes: loadRequiredScopes(),
    installUrlOverride: process.argv.some(arg =>
      arg === "--contact-properties" || arg === "--workflow-actions" || arg === "--reopen-thread")
      ? undefined : process.env.HUBSPOT_INSTALL_URL,
  });

  console.log("Abra esta URL e aprove a instalação do app (vou tentar abrir sozinho também):");
  console.log(`  ${authorizeUrl}`);
  tryOpenInBrowser(authorizeUrl);

  console.log(`Aguardando o callback em ${redirectUrl.origin}${redirectUrl.pathname} ...`);
  const port = Number(redirectUrl.port || (redirectUrl.protocol === "https:" ? 443 : 80));
  const { code } = await waitForOAuthCallback({ port, path: redirectUrl.pathname });

  console.log("Código recebido, trocando por tokens...");
  const oauthClient = new HubSpotOAuthClient({ clientId, clientSecret, redirectUri });
  const tokens = await oauthClient.exchangeCodeForTokens(code);
  if (pilotPortal) {
    const scopes = tokens.scopes ?? [];
    if (tokens.portalId !== pilotPortal || !scopes.includes("conversations.write")) {
      throw new Error("Expected conversations.write for the configured test portal");
    }
    const pool = createPool(requireEnv("DATABASE_URL"));
    const key = requireEnv("ENCRYPTION_KEY");
    try {
      const updated = await pool.query(
        `update hubspot_oauth_tokens o
         set access_token_enc = $3, refresh_token_enc = $4, expires_at = $5,
             scopes = $6, updated_at = now()
         from tenants t
         where t.id = o.tenant_id and t.hubspot_portal_id = $1 and t.hubspot_app_id = $2
           and t.status = 'active' and o.scopes <@ $6::text[]`,
        [pilotPortal, requireEnv("HUBSPOT_APP_ID"), encrypt(tokens.accessToken, key),
          encrypt(tokens.refreshToken, key), new Date(Date.now() + tokens.expiresInSeconds * 1000), scopes],
      );
      if (updated.rowCount !== 1) throw new Error("Existing pilot token was not updated. Verify the previous scopes were also granted.");
    } finally {
      await pool.end();
    }
    console.log("Permissão registrada para o portal piloto.");
    return;
  }
  writeCache(tokens);

  console.log("Instalado com sucesso. Token salvo em scripts/smoke/.local-oauth-tokens.json.");
}

main().catch((error: unknown) => {
  console.error("oauth-login failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
