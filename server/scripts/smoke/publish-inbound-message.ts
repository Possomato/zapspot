/**
 * MANUAL SMOKE TEST — never run this from a test file or CI. Makes a REAL call to HubSpot's
 * custom channel messages endpoint, publishing a FAKE "inbound WhatsApp message" into the
 * connected inbox — no real WhatsApp message is sent by this script (compare with
 * send-text-via-meta.ts, which does send a real one). This is specifically meant to let you
 * see what the custom channel message actually looks like in the HubSpot inbox, and to
 * discover the real response body shape (the API guide doesn't document it — see
 * docs/architecture.md, "Fase 3").
 *
 * Run from the `server/` directory, with the repo root's .env loaded, AFTER register-channel.ts:
 *
 *   npx tsx --env-file=../.env scripts/smoke/publish-inbound-message.ts
 *
 * Needs in .env: HUBSPOT_CUSTOM_CHANNELS_API_VERSION, HUBSPOT_CRM_API_VERSION,
 * HUBSPOT_CLIENT_ID, HUBSPOT_CLIENT_SECRET, HUBSPOT_OAUTH_REDIRECT_URI,
 * META_TEST_RECIPIENT_PHONE_NUMBER (reused here as the "sender" of the fake inbound message).
 * Needs scripts/smoke/.local-state.json from register-channel.ts (channelId, channelAccountId).
 */
import { RealHubSpotClient } from "../../src/adapters/hubspot/real-hubspot-client.js";
import { HubSpotOAuthClient } from "../../src/adapters/hubspot/hubspot-oauth-client.js";
import { metaDigitsToE164 } from "../../src/domain/phone.js";
import { getOrRefreshAccessToken } from "./shared/oauth-token-cache.js";
import { readLocalState } from "./shared/local-state.js";
import { requireEnv } from "./shared/require-env.js";

async function main(): Promise<void> {
  const state = readLocalState();
  if (!state.channelId || !state.channelAccountId) {
    throw new Error(
      "Missing channelId/channelAccountId in scripts/smoke/.local-state.json — run " +
        "register-channel.ts first.",
    );
  }

  const oauthClient = new HubSpotOAuthClient({
    clientId: requireEnv("HUBSPOT_CLIENT_ID"),
    clientSecret: requireEnv("HUBSPOT_CLIENT_SECRET"),
    redirectUri: requireEnv("HUBSPOT_OAUTH_REDIRECT_URI"),
  });
  const client = new RealHubSpotClient({
    customChannelsApiVersion: requireEnv("HUBSPOT_CUSTOM_CHANNELS_API_VERSION"),
    crmApiVersion: requireEnv("HUBSPOT_CRM_API_VERSION"),
    tokenStore: { getValidAccessToken: () => getOrRefreshAccessToken(oauthClient) },
  });

  // Same conversion the real inbound flow applies to Meta's digits-only `from`.
  const senderPhone = metaDigitsToE164(requireEnv("META_TEST_RECIPIENT_PHONE_NUMBER"));
  console.log(`Publishing a fake inbound message from ${senderPhone} into channel account ${state.channelAccountId}...`);

  const result = await client.publishInboundMessage({
    tenantId: "smoke-test",
    channelId: state.channelId,
    channelAccountId: state.channelAccountId,
    integrationIdempotencyId: `smoke-test-${Date.now()}`,
    text: "ZapSpot smoke test — this is a FAKE inbound message; no real WhatsApp message was sent.",
    senderDeliveryIdentifier: { type: "HS_PHONE_NUMBER", value: senderPhone },
  });

  console.log(
    `Published. hubspotMessageId from response: ${result.hubspotMessageId || "(empty — response had no 'id' field; update real-hubspot-client.ts once you see the real shape)"}`,
  );
  console.log("Go check the HubSpot inbox now to see what actually landed there.");
}

main().catch((error: unknown) => {
  console.error("publish-inbound-message failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
