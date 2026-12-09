/** Local installation commands. Never called by the runtime or CI against real accounts. */
import { readdir } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { loadEnv } from "../src/config/env.js";
import { createPool } from "../src/db/client.js";
import { buildInstallation } from "../src/adapters/hubspot/installation.js";
import { HubSpotOAuthClient } from "../src/adapters/hubspot/hubspot-oauth-client.js";
import { PostgresHubSpotTokenStore } from "../src/adapters/db/postgres-hubspot-token-store.js";
import { RealHubSpotClient } from "../src/adapters/hubspot/real-hubspot-client.js";
import { HubSpotChannelAdmin } from "../src/adapters/hubspot/hubspot-channel-admin.js";
import { MetaDirectSetup } from "../src/adapters/meta/meta-direct-setup.js";
import { MetaPhoneRegistration } from "../src/adapters/meta/meta-phone-registration.js";
import { createConnectWhatsApp } from "../src/application/connect-whatsapp.js";
import { createInboxConnection } from "../src/application/connect-channel-account.js";
import { createQueue } from "../src/queue/pgboss.js";
import { QUEUE_TOPICS } from "../src/queue/topics.js";
import { waitForOAuthCallback } from "./smoke/shared/oauth-callback-server.js";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const commands = ["check", "oauth", "whatsapp", "channel", "inboxes", "connect", "status", "provision"];
  if (!command || command === "help") {
    console.log("npm run setup -- check|oauth|whatsapp|channel|inboxes|connect|status|provision [--apply]");
    console.log("Configuration and credentials: .env. See guia-agents.md. No secrets in command arguments.");
    return;
  }
  if (!commands.includes(command) || args.some(arg => arg !== "--apply") || args.length > 1) {
    throw new Error("Unknown command or argument; use help");
  }
  if (!["check", "status"].includes(command) && !args.includes("--apply")) {
    throw new Error("External setup calls require --apply; read guia-agents.md first");
  }
  const env = loadEnv();
  if (Buffer.from(env.ENCRYPTION_KEY, "base64").length !== 32) throw new Error("ENCRYPTION_KEY must encode 32 bytes");
  const pool = createPool(env.DATABASE_URL);
  let boss: Awaited<ReturnType<typeof createQueue>> | undefined;
  try {
    // Only inspect existing schema; check/status never create queues or refresh remote tokens.
    await pool.query("select 1 from tenants limit 0");
    await pool.query("select 1 from tenant_setup limit 0");
    if (command === "check") {
      const expected = (await readdir(new URL("../migrations/", import.meta.url)))
        .filter(file => file.endsWith(".cjs")).map(file => file.slice(0, -4));
      const applied = await pool.query<{ name: string }>("select name from pgmigrations");
      if (expected.some(name => !applied.rows.some(row => row.name === name))) throw new Error("Pending migrations");
      console.log("Environment and database schema OK. No external calls made; this is not an end-to-end test.");
      return;
    }
    if (!env.HUBSPOT_PORTAL_ID || !env.HUBSPOT_APP_ID || !/^[1-9]\d*$/.test(env.HUBSPOT_APP_ID)) {
      throw new Error("Configure HUBSPOT_PORTAL_ID and a numeric HUBSPOT_APP_ID");
    }
    if (command === "status") {
      const { rows } = await pool.query(
        `select t.status, exists(select 1 from hubspot_oauth_tokens o where o.tenant_id = t.id) as oauth,
          exists(select 1 from meta_waba_connections w where w.tenant_id = t.id and w.status = 'active') as whatsapp,
          exists(select 1 from channel_accounts c where c.tenant_id = t.id) as inbox,
          s.properties_ready_at is not null as properties, s.files_folder_id is not null as files,
          s.last_error is not null as setup_error
         from tenants t left join tenant_setup s on s.tenant_id = t.id
         where t.hubspot_portal_id = $1 and t.hubspot_app_id = $2`,
        [env.HUBSPOT_PORTAL_ID, env.HUBSPOT_APP_ID],
      );
      console.log(JSON.stringify(rows[0] ?? { installed: false }));
      return;
    }
    if (env.HUBSPOT_CLIENT_MODE !== "real") throw new Error("Setup requires deliberate HUBSPOT_CLIENT_MODE=real");
    if (command === "oauth") {
      boss = await createQueue(env.DATABASE_URL, true);
      const installation = buildInstallation(env, pool, async (tenantId, db) => {
        await boss!.send(QUEUE_TOPICS.TENANT_PROVISION, { tenantId }, {
          singletonKey: tenantId, db: { executeSql: (sql, values) => db.query(sql, values) },
        });
      });
      const state = randomBytes(32).toString("hex");
      const url = new URL("https://app.hubspot.com/oauth/authorize");
      url.searchParams.set("client_id", installation.clientId);
      url.searchParams.set("redirect_uri", installation.redirectUri);
      url.searchParams.set("scope", installation.scopes.join(" "));
      url.searchParams.set("optional_scope", installation.optionalScopes.join(" "));
      url.searchParams.set("state", state);
      const callback = await waitForOAuthCallback({
        port: new URL(installation.redirectUri).protocol === "https:"
          ? z.coerce.number().int().min(1).max(65535).parse(process.env.ZAPSPOT_SETUP_CALLBACK_PORT || "3104")
          : Number(new URL(installation.redirectUri).port), expectedState: state,
        onReady: () => console.log("Open in the browser on this machine and authorize the configured test portal:\n" + url),
      });
      await installation.install(callback.code);
      console.log("HubSpot authorization saved encrypted. Provisioning queued; start the runtime to process it.");
      return;
    }
    const oauth = new HubSpotOAuthClient({ clientId: env.HUBSPOT_CLIENT_ID, clientSecret: env.HUBSPOT_CLIENT_SECRET,
      redirectUri: env.HUBSPOT_OAUTH_REDIRECT_URI, apiVersion: env.HUBSPOT_OAUTH_API_VERSION });
    const tokens = new PostgresHubSpotTokenStore({ pool, oauthClient: oauth, encryptionKey: env.ENCRYPTION_KEY });
    const hubSpot = new RealHubSpotClient({ customChannelsApiVersion: env.HUBSPOT_CUSTOM_CHANNELS_API_VERSION,
      conversationsApiVersion: env.HUBSPOT_CONVERSATIONS_API_VERSION, crmApiVersion: env.HUBSPOT_CRM_API_VERSION,
      tokenStore: tokens });
    const admin = new HubSpotChannelAdmin({ appId: env.HUBSPOT_APP_ID,
      customChannelsApiVersion: env.HUBSPOT_CUSTOM_CHANNELS_API_VERSION, tokenStore: tokens });
    if (command === "channel") {
      // Register once using the official channel guide, then import its ID. Never blindly create another channel.
      const channelId = z.string().regex(/^[1-9]\d*$/).parse(required("HUBSPOT_CHANNEL_ID"));
      const webhookUrl = `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/webhooks/hubspot-channel/${env.HUBSPOT_CHANNEL_WEBHOOK_SECRET}`;
      const db = await pool.connect();
      try {
        await db.query("begin");
        await db.query("lock table custom_channels in exclusive mode");
        const current = await db.query<{ hubspot_channel_id: string }>("select hubspot_channel_id from custom_channels");
        if (current.rows.some(row => row.hubspot_channel_id !== channelId)) throw new Error("Another custom channel is already configured");
        await db.query(`insert into custom_channels (hubspot_channel_id, webhook_url)
          values ($1, $2) on conflict (hubspot_channel_id) do update set webhook_url = excluded.webhook_url`, [channelId, webhookUrl]);
        await db.query("commit");
      } catch (error) {
        await db.query("rollback");
        throw error;
      } finally { db.release(); }
      console.log("Channel ID saved locally. This does not register or update the remote webhook.");
      return;
    }
    if (command === "whatsapp") {
      if (env.META_CLIENT_MODE !== "real" || !env.META_APP_ID) throw new Error("Configure real Meta mode and META_APP_ID");
      const input = z.object({ token: z.string().min(1), pin: z.string().regex(/^\d{6}$/).optional(),
        businessId: z.string().regex(/^[1-9]\d*$/), wabaId: z.string().regex(/^[1-9]\d*$/), phoneNumberId: z.string().regex(/^[1-9]\d*$/) }).parse({
        token: required("META_SETUP_TOKEN"), pin: process.env.META_SETUP_PIN || undefined,
        businessId: required("META_BUSINESS_ID"), wabaId: required("META_WABA_ID"), phoneNumberId: required("META_PHONE_NUMBER_ID"),
      });
      const connect = createConnectWhatsApp({ pool, appId: env.HUBSPOT_APP_ID, encryptionKey: env.ENCRYPTION_KEY,
        meta: new MetaDirectSetup({ appId: env.META_APP_ID, appSecret: env.META_APP_SECRET, apiVersion: env.META_GRAPH_API_VERSION }),
        register: (phoneId, pin, accessToken) => new MetaPhoneRegistration({ apiVersion: env.META_GRAPH_API_VERSION, accessToken }).register(phoneId, pin),
      });
      const result = await connect(env.HUBSPOT_PORTAL_ID, input);
      if (result !== "connected") throw new Error("WhatsApp connection did not complete");
      console.log("WhatsApp connected; token and registration PIN stored encrypted.");
      return;
    }
    if (command === "provision") {
      const tenant = await pool.query<{ id: string }>(
        "select id from tenants where hubspot_portal_id = $1 and hubspot_app_id = $2 and status = 'active'",
        [env.HUBSPOT_PORTAL_ID, env.HUBSPOT_APP_ID],
      );
      if (!tenant.rows[0]) throw new Error("Authorize the configured portal first");
      boss = await createQueue(env.DATABASE_URL, true);
      await boss.send(QUEUE_TOPICS.TENANT_PROVISION, { tenantId: tenant.rows[0].id }, { singletonKey: tenant.rows[0].id });
      console.log("Provisioning queued; the running worker processes it. Inspect status after completion.");
      return;
    }
    const inbox = createInboxConnection({ pool, appId: env.HUBSPOT_APP_ID, hubSpot, admin,
      token: tenantId => tokens.getValidAccessToken(tenantId) });
    const options = await inbox.options(env.HUBSPOT_PORTAL_ID);
    if (!options) throw new Error("Connect WhatsApp first");
    if (command === "inboxes") {
      console.log(JSON.stringify({ connected: options.connected, inboxes: options.inboxes }));
      return;
    }
    const inboxId = z.string().regex(/^[1-9]\d*$/).parse(required("HUBSPOT_INBOX_ID"));
    const result = await inbox.connect(env.HUBSPOT_PORTAL_ID, options.connectionId, inboxId);
    if (result !== "connected") throw new Error("Inbox connection did not complete");
    console.log("WhatsApp channel account connected to the selected HubSpot Inbox.");
  } finally {
    try { await boss?.stop(); } finally { await pool.end(); }
  }
}

main().catch(() => {
  // Provider errors can contain request details. Never print them, tokens, codes or config values.
  console.error("Setup failed. Check the command, required configuration and the matching step in guia-agents.md. No credentials were printed.");
  process.exitCode = 1;
});
