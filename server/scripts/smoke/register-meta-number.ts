/**
 * MANUAL SMOKE TEST / ONE-TIME SETUP — never run this from a test file or CI. Registers the
 * Meta test phone number on the Cloud API (`POST /{phoneNumberId}/register`), which the
 * registration guide requires before Cloud API use.
 *
 * Registering is not enough for delivery on its own. If sends return HTTP 200 + a `wamid` but
 * nothing arrives, check `GET /{phoneNumberId}?fields=health_status`: Meta reports
 * WABA/business-level blocks there (e.g. 141006 payment method, 141010 business verification).
 *
 * Run from the `server/` directory, with the repo root's .env loaded:
 *
 *   npx tsx --env-file=../.env scripts/smoke/register-meta-number.ts
 *
 * Needs: META_GRAPH_API_VERSION, META_TEST_PHONE_NUMBER_ID, META_TEST_SYSTEM_USER_TOKEN.
 * META_TEST_PIN is optional: if empty, a new 6-digit PIN is generated and written straight
 * into the repo-root .env (never printed to the console) — this becomes the number's
 * two-step-verification PIN, so re-running this script later reuses the same one from .env
 * instead of generating a different one (Meta requires the EXISTING pin if one is already
 * set).
 */
import { randomInt } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MetaPhoneRegistration } from "../../src/adapters/meta/meta-phone-registration.js";
import { requireEnv } from "./shared/require-env.js";

const ENV_PATH = fileURLToPath(new URL("../../../.env", import.meta.url));

function getOrCreatePin(): string {
  const existing = process.env.META_TEST_PIN;
  if (existing) {
    return existing;
  }
  const pin = String(randomInt(100_000, 1_000_000));
  const content = readFileSync(ENV_PATH, "utf8");
  const updated = /^META_TEST_PIN=.*$/m.test(content)
    ? content.replace(/^META_TEST_PIN=.*$/m, `META_TEST_PIN=${pin}`)
    : `${content.trimEnd()}\nMETA_TEST_PIN=${pin}\n`;
  writeFileSync(ENV_PATH, updated);
  return pin;
}

async function main(): Promise<void> {
  const apiVersion = requireEnv("META_GRAPH_API_VERSION");
  const phoneNumberId = requireEnv("META_TEST_PHONE_NUMBER_ID");
  const accessToken = requireEnv("META_TEST_SYSTEM_USER_TOKEN");

  const pin = getOrCreatePin();
  const registration = new MetaPhoneRegistration({ apiVersion, accessToken });

  console.log(`Registering phone number ${phoneNumberId} on the Cloud API...`);
  await registration.register(phoneNumberId, pin);
  console.log("Registered. PIN stored in the repo-root .env as META_TEST_PIN (never printed here).");
}

main().catch((error: unknown) => {
  console.error("register-meta-number failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
