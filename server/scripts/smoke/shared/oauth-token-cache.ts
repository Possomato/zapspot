import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { HubSpotOAuthClient, HubSpotTokens } from "../../../src/adapters/hubspot/hubspot-oauth-client.js";

// Gitignored. Contains a real access/refresh token — never print its contents, never commit it.
const CACHE_PATH = fileURLToPath(new URL("../.local-oauth-tokens.json", import.meta.url));

interface CachedTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

function readCache(): CachedTokens | null {
  if (!existsSync(CACHE_PATH)) {
    return null;
  }
  return JSON.parse(readFileSync(CACHE_PATH, "utf8")) as CachedTokens;
}

/** Exported so oauth-login.ts can persist tokens exchanged from a fresh authorize-URL install. */
export function writeCache(tokens: HubSpotTokens): void {
  const cached: CachedTokens = {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: Date.now() + tokens.expiresInSeconds * 1000,
  };
  writeFileSync(CACHE_PATH, JSON.stringify(cached, null, 2), { mode: 0o600 });
}

/**
 * Manual-smoke-test-only token cache: a local JSON file instead of the real
 * `hubspot_oauth_tokens` table, so these scripts don't need Postgres running or a seeded
 * tenant just to make one real API call. The real server (index.ts) uses
 * PostgresHubSpotTokenStore instead — this is deliberately simpler and NOT the production
 * path. Never logs the token itself.
 *
 * First run needs HUBSPOT_OAUTH_CODE in the environment (see scripts/smoke/README.md for how
 * to get one by visiting HubSpot's authorize URL once by hand). Later runs reuse/refresh the
 * cached token and don't need the code again.
 */
export async function getOrRefreshAccessToken(oauthClient: HubSpotOAuthClient): Promise<string> {
  const cached = readCache();

  if (cached && Date.now() < cached.expiresAt - 60_000) {
    return cached.accessToken;
  }

  if (cached) {
    const refreshed = await oauthClient.refreshAccessToken(cached.refreshToken);
    writeCache(refreshed);
    return refreshed.accessToken;
  }

  const code = process.env.HUBSPOT_OAUTH_CODE;
  if (!code) {
    throw new Error(
      "No cached HubSpot token yet, and HUBSPOT_OAUTH_CODE is not set.\n" +
        "Run scripts/smoke/oauth-login.ts once to install the app and cache a token.",
    );
  }
  const exchanged = await oauthClient.exchangeCodeForTokens(code);
  writeCache(exchanged);
  return exchanged.accessToken;
}
