/**
 * MANUAL SMOKE TEST — never run this from a test file or CI. Makes REAL calls to the Meta
 * Graph API (read-only, to validate the test number) and the HubSpot API (registers a real
 * custom channel and connects a real channel account).
 *
 * Run from the `server/` directory, with the repo root's .env loaded:
 *
 *   npx tsx --env-file=../.env scripts/smoke/register-channel.ts
 *
 * Needs in .env: HUBSPOT_DEVELOPER_API_KEY, HUBSPOT_APP_ID, HUBSPOT_CUSTOM_CHANNELS_API_VERSION,
 * HUBSPOT_CLIENT_ID, HUBSPOT_CLIENT_SECRET, HUBSPOT_OAUTH_REDIRECT_URI, PUBLIC_BASE_URL,
 * HUBSPOT_CHANNEL_WEBHOOK_SECRET, HUBSPOT_TEST_INBOX_ID, META_GRAPH_API_VERSION,
 * META_TEST_SYSTEM_USER_TOKEN, META_TEST_PHONE_NUMBER_ID. First run also needs
 * HUBSPOT_OAUTH_CODE (see README.md).
 *
 * Writes the resulting channelId/channelAccountId to scripts/smoke/.local-state.json — the
 * publish-inbound-message.ts script reads them from there.
 */
import { RealMetaClient } from "../../src/adapters/meta/real-meta-client.js";
import { HubSpotChannelAdmin } from "../../src/adapters/hubspot/hubspot-channel-admin.js";
import { HubSpotOAuthClient } from "../../src/adapters/hubspot/hubspot-oauth-client.js";
import { getOrRefreshAccessToken } from "./shared/oauth-token-cache.js";
import { readLocalState, writeLocalState } from "./shared/local-state.js";
import { requireEnv } from "./shared/require-env.js";

async function main(): Promise<void> {
  const metaClient = new RealMetaClient({
    apiVersion: requireEnv("META_GRAPH_API_VERSION"),
    accessToken: requireEnv("META_TEST_SYSTEM_USER_TOKEN"),
  });
  const phoneNumberId = requireEnv("META_TEST_PHONE_NUMBER_ID");

  console.log(`Validating Meta test phone number ${phoneNumberId}...`);
  const phoneInfo = await metaClient.getPhoneNumber(phoneNumberId);
  console.log(
    `  display_phone_number=${phoneInfo.displayPhoneNumber} verified_name=${phoneInfo.verifiedName ?? "(none)"} quality_rating=${phoneInfo.qualityRating ?? "(none)"}`,
  );
  const deliveryPhone = phoneInfo.displayPhoneNumber.replace(/[\s-]/g, "");

  const oauthClient = new HubSpotOAuthClient({
    clientId: requireEnv("HUBSPOT_CLIENT_ID"),
    clientSecret: requireEnv("HUBSPOT_CLIENT_SECRET"),
    redirectUri: requireEnv("HUBSPOT_OAUTH_REDIRECT_URI"),
  });
  const admin = new HubSpotChannelAdmin({
    customChannelsApiVersion: requireEnv("HUBSPOT_CUSTOM_CHANNELS_API_VERSION"),
    developerApiKey: requireEnv("HUBSPOT_DEVELOPER_API_KEY"),
    appId: requireEnv("HUBSPOT_APP_ID"),
    tokenStore: { getValidAccessToken: () => getOrRefreshAccessToken(oauthClient) },
  });

  console.log("Registering the custom channel...");
  const { channelId } = await admin.registerChannel({
    name: "ZapSpot WhatsApp (smoke test)",
    webhookUrl: `${requireEnv("PUBLIC_BASE_URL")}/webhooks/hubspot-channel/${requireEnv("HUBSPOT_CHANNEL_WEBHOOK_SECRET")}`,
    capabilities: {
      deliveryIdentifierTypes: ["HS_PHONE_NUMBER"],
      threadingModel: "DELIVERY_IDENTIFIER",
      allowOutgoingMessages: true,
    },
  });
  console.log(`  channelId = ${channelId}`);

  console.log("Connecting the channel account...");
  const { channelAccountId } = await admin.connectChannelAccount(channelId, {
    tenantId: "smoke-test",
    inboxId: requireEnv("HUBSPOT_TEST_INBOX_ID"),
    name: "WhatsApp Test Number",
    deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: deliveryPhone },
  });
  console.log(`  channelAccountId = ${channelAccountId}`);

  writeLocalState({ ...readLocalState(), channelId, channelAccountId });
  console.log("Saved channelId/channelAccountId to scripts/smoke/.local-state.json");
}

main().catch((error: unknown) => {
  console.error("register-channel failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
