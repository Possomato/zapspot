/**
 * MANUAL SMOKE TEST — never run this from a test file or CI. Sends a REAL WhatsApp text
 * message via the Cloud API to your test recipient number. This actually arrives on a phone.
 *
 * Run from the `server/` directory, with the repo root's .env loaded:
 *
 *   npx tsx --env-file=../.env scripts/smoke/send-text-via-meta.ts ["optional message text"]
 *
 * Needs in .env: META_GRAPH_API_VERSION, META_TEST_SYSTEM_USER_TOKEN, META_TEST_PHONE_NUMBER_ID,
 * META_TEST_RECIPIENT_PHONE_NUMBER (a number added as an allowed test recipient in the Meta
 * for Developers "API Setup" screen — the Cloud API test number can only message numbers on
 * that allow-list).
 */
import { RealMetaClient } from "../../src/adapters/meta/real-meta-client.js";
import { requireEnv } from "./shared/require-env.js";

async function main(): Promise<void> {
  const phoneNumberId = requireEnv("META_TEST_PHONE_NUMBER_ID");
  const to = requireEnv("META_TEST_RECIPIENT_PHONE_NUMBER");
  const body = process.argv[2] ?? "ZapSpot smoke test — hello from the Cloud API.";

  const client = new RealMetaClient({
    apiVersion: requireEnv("META_GRAPH_API_VERSION"),
    accessToken: requireEnv("META_TEST_SYSTEM_USER_TOKEN"),
  });

  console.log(`Sending to ${to} via phone_number_id ${phoneNumberId}:`);
  console.log(`  "${body}"`);
  const result = await client.sendTextMessage({ phoneNumberId, to, body });
  console.log(`Sent. wamid = ${result.wamid}`);
  console.log("Check the recipient's WhatsApp now.");
}

main().catch((error: unknown) => {
  console.error("send-text-via-meta failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
