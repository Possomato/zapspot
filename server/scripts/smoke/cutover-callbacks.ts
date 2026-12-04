/**
 * MANUAL CUTOVER SCRIPT — never run this from a test file or CI. Makes REAL calls to the
 * HubSpot Custom Channels API and the Meta Graph API for the test portal/number only.
 *
 * Without --apply it only reads and prints where the HubSpot channel and the Meta phone,
 * WABA and app callbacks point. With --apply it points the HubSpot channel webhookUrl and the
 * Meta phone and WABA overrides to the given origin, then reads them back.
 *
 * Run from the `server/` directory, with the repo root's .env loaded:
 *
 *   npx tsx --env-file=../.env scripts/smoke/cutover-callbacks.ts https://zapspot.pingodeluz.com
 *   npx tsx --env-file=../.env scripts/smoke/cutover-callbacks.ts https://zapspot.pingodeluz.com --apply
 *
 * Needs in .env: HUBSPOT_DEVELOPER_API_KEY, HUBSPOT_APP_ID, HUBSPOT_CUSTOM_CHANNELS_API_VERSION,
 * HUBSPOT_CHANNEL_WEBHOOK_SECRET, META_GRAPH_API_VERSION, META_TEST_SYSTEM_USER_TOKEN,
 * META_TEST_PHONE_NUMBER_ID, META_TEST_WABA_ID, META_WEBHOOK_VERIFY_TOKEN. Reads the channel id
 * from scripts/smoke/.local-state.json. Never prints secrets: callback URLs are shown with the
 * per-tenant secret path segment masked.
 *
 * Docs: https://developers.hubspot.com/docs/api-reference/latest/conversations/custom-channels/guide
 *       https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/override
 */
import { randomBytes } from "node:crypto";
import { readLocalState } from "./shared/local-state.js";
import { requireEnv } from "./shared/require-env.js";

const TEST_APP_ID = "56758508";
const origin = new URL(process.argv[2] ?? "");
const apply = process.argv.includes("--apply");
if (origin.protocol !== "https:" || origin.href !== `${origin.origin}/`) {
  throw new Error("Pass the stable HTTPS origin, without a path or trailing slash");
}
if (requireEnv("HUBSPOT_APP_ID") !== TEST_APP_ID) throw new Error("Expected the ZapSpot test app");

const channelSecret = requireEnv("HUBSPOT_CHANNEL_WEBHOOK_SECRET");
const hubspotCallback = `${origin.origin}/webhooks/hubspot-channel/${channelSecret}`;
const metaCallback = `${origin.origin}/webhooks/meta`;
const mask = (url: string | undefined) => (url ?? "(none)").split(channelSecret).join("***");
const request = (url: URL | string, init?: RequestInit) =>
  fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(12000) });

async function hubspotChannel(): Promise<void> {
  const channelId = readLocalState().channelId;
  if (!channelId || !/^\d+$/.test(channelId)) throw new Error("channelId missing in .local-state.json");
  const collection = `https://api.hubapi.com/conversations/custom-channels/${requireEnv("HUBSPOT_CUSTOM_CHANNELS_API_VERSION")}`;
  const auth = { hapikey: requireEnv("HUBSPOT_DEVELOPER_API_KEY"), appId: TEST_APP_ID };
  const list = new URL(collection);
  list.search = new URLSearchParams({ ...auth, channelId }).toString();
  const base = new URL(`${collection}/${channelId}`);
  base.search = new URLSearchParams(auth).toString();
  const read = async (): Promise<string | undefined> => {
    const response = await request(list);
    if (!response.ok) throw new Error(`HubSpot GET HTTP ${response.status}`);
    const body = (await response.json()) as { webhookUrl?: string; results?: { id: string | number; webhookUrl?: string }[] };
    return (body.results?.find((item) => String(item.id) === channelId) ?? body).webhookUrl;
  };
  const before = await read();
  console.log(`HubSpot channel ${channelId}: ${mask(before)}`);
  if (!apply || before === hubspotCallback) return;
  const response = await request(base, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl: hubspotCallback }),
  });
  if (!response.ok) throw new Error(`HubSpot PATCH HTTP ${response.status}`);
  await response.body?.cancel();
  const after = await read();
  console.log(`HubSpot channel ${channelId} now: ${mask(after)} (${after === hubspotCallback ? "OK" : "MISMATCH"})`);
  if (after !== hubspotCallback) process.exitCode = 1;
}

async function metaCallbacks(): Promise<void> {
  const token = requireEnv("META_TEST_SYSTEM_USER_TOKEN");
  const verifyToken = requireEnv("META_WEBHOOK_VERIFY_TOKEN");
  const phone = requireEnv("META_TEST_PHONE_NUMBER_ID");
  const waba = requireEnv("META_TEST_WABA_ID");
  const api = `https://graph.facebook.com/${requireEnv("META_GRAPH_API_VERSION")}/`;
  const graph = async <T>(path: string, body?: unknown): Promise<T> => {
    const response = await request(api + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await response.json()) as T & { error?: { code?: number } };
    if (!response.ok) throw new Error(`Meta HTTP ${response.status} API code ${data.error?.code ?? "unknown"}`);
    return data;
  };
  type Config = { phone_number?: string; whatsapp_business_account?: string; application?: string };
  const read = async () =>
    (await graph<{ webhook_configuration: Config }>(`${phone}?fields=webhook_configuration`)).webhook_configuration;
  const show = (label: string, config: Config) =>
    console.log(`Meta ${label}: phone=${config.phone_number ?? "(none)"} waba=${config.whatsapp_business_account ?? "(none)"} app=${config.application ?? "(none)"}`);
  const before = await read();
  show("callbacks", before);
  if (!apply) return;

  const challenge = randomBytes(12).toString("hex");
  const challengeUrl = new URL(metaCallback);
  challengeUrl.search = new URLSearchParams({
    "hub.mode": "subscribe", "hub.challenge": challenge, "hub.verify_token": verifyToken,
  }).toString();
  const verified = await request(challengeUrl);
  if (verified.status !== 200 || (await verified.text()) !== challenge) {
    throw new Error(`New origin failed the Meta verification challenge (HTTP ${verified.status})`);
  }
  const override = { override_callback_uri: metaCallback, verify_token: verifyToken };
  if (before.whatsapp_business_account !== metaCallback) {
    if (!(await graph<{ success?: boolean }>(`${waba}/subscribed_apps`, override)).success) {
      throw new Error("Meta did not confirm the WABA override");
    }
  }
  if (before.phone_number !== metaCallback) {
    if (!(await graph<{ success?: boolean }>(phone, { webhook_configuration: override })).success) {
      throw new Error("Meta did not confirm the phone override");
    }
  }
  const after = await read();
  show("callbacks now", after);
  if (after.phone_number !== metaCallback || after.whatsapp_business_account !== metaCallback) process.exitCode = 1;
}

console.log(apply ? `Applying callbacks for ${origin.origin}` : `Read-only check (target ${origin.origin})`);
await hubspotChannel();
await metaCallbacks();
