import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createPool } from "../../src/db/client.js";

const origin = "https://zapspot-pilot.vercel.app";
const { DATABASE_URL, META_APP_SECRET, HUBSPOT_CLIENT_SECRET, HUBSPOT_CHANNEL_WEBHOOK_SECRET } = process.env;
if (process.env.META_CLIENT_MODE !== "fake" || process.env.HUBSPOT_CLIENT_MODE !== "fake" ||
    !DATABASE_URL || !new URL(DATABASE_URL).hostname.endsWith(".neon.tech") ||
    !META_APP_SECRET || !HUBSPOT_CLIENT_SECRET || !HUBSPOT_CHANNEL_WEBHOOK_SECRET) {
  throw new Error("Use the isolated Vercel pilot database and synthetic webhook configuration.");
}

const db = createPool(DATABASE_URL);
const run = randomUUID();
const portalId = Number.parseInt(run.slice(0, 8), 16) + 1_000_000_000;
const phoneNumberId = `pilot-${run}`;
const channel = `pilot-channel-${run}`;
const account = `pilot-account-${run}`;
const incoming = `wamid.synthetic.${run}`;
const outgoing = `synthetic-${run}`;
const customerPhone = "+15550100200";
let tenant: string | undefined;

const jsonHeaders = { "Content-Type": "application/json" };
const signature = (key: string, data: string, encoding: "hex" | "base64") =>
  createHmac("sha256", key).update(data).digest(encoding);

async function post(path: string, body: string, headers: Record<string, string>) {
  let response;
  try {
    response = await fetch(origin + path, {
      method: "POST", body, headers: { ...jsonHeaders, ...headers }, signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new Error("Could not reach the Vercel pilot webhook");
  }
  return response.status;
}

async function waitForState(table: "webhook_events_meta" | "webhook_events_hubspot", id: string) {
  const where = table === "webhook_events_meta" ? "wamid" : "message_id";
  for (let attempt = 0; attempt < 18; attempt++) {
    const { rows } = await db.query<{ status: string; signature_valid: boolean }>(
      `select status,signature_valid from ${table} where ${where}=$1`, [id],
    );
    assert.ok(rows.length <= 1, "Duplicate webhook event");
    if (rows[0]?.status === "error") throw new Error("The worker marked the event as failed");
    if (rows[0]?.status === "processed") {
      assert.equal(rows[0].signature_valid, true);
      return;
    }
    await delay(1500);
  }
  throw new Error("The Vercel daemon did not process the event in time");
}

try {
  const health = await fetch(origin + "/health", { signal: AbortSignal.timeout(12000) });
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });
  const { rows } = await db.query<{ id: string }>(
    "insert into tenants(hubspot_portal_id,hubspot_app_id) values($1,99999123) returning id", [portalId],
  );
  tenant = rows[0]!.id;
  const connection = await db.query<{ id: string }>(
    `insert into meta_waba_connections(tenant_id,waba_id,business_id,phone_number_id,display_phone_number,access_token_enc)
     values($1,'synthetic-waba','synthetic-business',$2,'+15550100300','synthetic') returning id`, [tenant, phoneNumberId],
  );
  const customChannel = await db.query<{ id: string }>(
    "insert into custom_channels(hubspot_channel_id,webhook_url) values($1,$2) returning id", [channel, origin],
  );
  await db.query(
    `insert into channel_accounts(tenant_id,custom_channel_id,hubspot_channel_account_id,hubspot_inbox_id,
       meta_waba_connection_id,delivery_identifier_type,delivery_identifier_value)
     values($1,$2,$3,'synthetic-inbox',$4,'HS_PHONE_NUMBER','+15550100300')`,
    [tenant, customChannel.rows[0]!.id, account, connection.rows[0]!.id],
  );

  const meta = JSON.stringify({ entry: [{ changes: [{ field: "messages", value: {
    metadata: { phone_number_id: phoneNumberId },
    messages: [{ id: incoming, from: customerPhone.slice(1), type: "text", text: { body: "ZapSpot smoke inbound" } }],
  } }] }] });
  assert.equal(await post("/webhooks/meta", meta, { "X-Hub-Signature-256": "sha256=invalid" }), 401);
  const metaHeaders = { "X-Hub-Signature-256": "sha256=" + signature(META_APP_SECRET, meta, "hex") };
  assert.equal(await post("/webhooks/meta", meta, metaHeaders), 200);
  assert.equal(await post("/webhooks/meta", meta, metaHeaders), 200);
  await waitForState("webhook_events_meta", incoming);

  const hsPath = `/webhooks/hubspot-channel/${HUBSPOT_CHANNEL_WEBHOOK_SECRET}`;
  const hs = JSON.stringify({ type: "OUTGOING_CHANNEL_MESSAGE_CREATED", portalId, message: {
    id: outgoing, channelAccountId: account, text: "ZapSpot smoke outbound",
    recipients: [{ deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: customerPhone } }],
  } });
  assert.equal(await post(hsPath, hs, {}), 401);
  const now = String(Date.now());
  const hsHeaders = {
    "X-HubSpot-Request-Timestamp": now,
    "X-HubSpot-Signature-V3": signature(HUBSPOT_CLIENT_SECRET, "POST" + origin + hsPath + hs + now, "base64"),
  };
  assert.equal(await post(hsPath, hs, hsHeaders), 200);
  assert.equal(await post(hsPath, hs, hsHeaders), 200);
  await waitForState("webhook_events_hubspot", outgoing);
  const messages = await db.query<{ direction: string; status: string }>(
    "select direction,status from messages where tenant_id=$1 order by direction", [tenant],
  );
  assert.deepEqual(messages.rows, [
    { direction: "inbound", status: "delivered" }, { direction: "outbound", status: "sent" },
  ]);
  console.log("Vercel pilot: signed and duplicated inbound/outbound events processed once with fake adapters.");
} finally {
  if (tenant) {
    await db.query("delete from webhook_events_meta where wamid=$1", [incoming]);
    await db.query("delete from messages where tenant_id=$1", [tenant]);
    await db.query("delete from tenants where id=$1", [tenant]);
    await db.query("delete from custom_channels where hubspot_channel_id=$1", [channel]);
  }
  await db.end();
}
