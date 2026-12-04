import { HubSpotOAuthClient } from "../../src/adapters/hubspot/hubspot-oauth-client.js";
import { provisionZapspotProperties, zapspotPropertyObjects } from "../../src/adapters/hubspot/zapspot-contact-properties.js";
import { getOrRefreshAccessToken } from "./shared/oauth-token-cache.js";
import { requireEnv } from "./shared/require-env.js";

async function main() {
  const selection = process.argv[2];
  const objects = selection === "all" ? zapspotPropertyObjects : zapspotPropertyObjects.filter(object => object === selection);
  if (!objects.length) throw new Error("Specify contacts, leads, deals, companies or all.");
  const oauth = new HubSpotOAuthClient({
    clientId: requireEnv("HUBSPOT_CLIENT_ID"),
    clientSecret: requireEnv("HUBSPOT_CLIENT_SECRET"),
    redirectUri: requireEnv("HUBSPOT_OAUTH_REDIRECT_URI"),
  });
  const token = await getOrRefreshAccessToken(oauth);
  for (const object of objects) {
    await provisionZapspotProperties(token, requireEnv("HUBSPOT_CRM_API_VERSION"), object);
    console.log(`ZapSpot properties verified: ${object}`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Property provisioning failed");
  process.exitCode = 1;
});
