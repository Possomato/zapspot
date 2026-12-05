import { buildWebInbox } from "./adapters/db/postgres-web-inbox.js";
import Fastify, { type FastifyBaseLogger } from "fastify";
import { registerHealthRoute } from "./routes/health.js";
import { StripeBilling } from "./adapters/billing/stripe-billing.js";
import { PostgresSiteBilling } from "./adapters/db/postgres-site-billing.js";
import { buildSiteOnboarding } from "./adapters/hubspot/site-onboarding.js";
import { WorkflowSendTemplate } from "./workers/workflow-send-template.js";
import type { WorkflowSendExecution } from "./routes/workflow-send-template.js";
import { WhatsAppWorkflowTemplates } from "./adapters/meta/whatsapp-workflow-templates.js";
import { provisionZapspotProperties, syncZapspotContactProperties } from "./adapters/hubspot/zapspot-contact-properties.js";
import { createTenantProvisioner } from "./application/provision-tenant.js";
import { PostgresTenantSetup } from "./adapters/db/postgres-tenant-setup.js";
import { loadEnv } from "./config/env.js";
import { createLogger } from "./logger.js";
import { createPool } from "./db/client.js";
import { PostgresRuntimeHealth } from "./adapters/db/postgres-runtime-health.js";
import { createQueue } from "./queue/pgboss.js";
import { buildApp } from "./app.js";
import { PostgresTenantDirectory } from "./adapters/db/postgres-tenant-directory.js";
import { PostgresMetaWabaConnectionDirectory } from "./adapters/db/postgres-meta-waba-connection-directory.js";
import { PostgresUnitOfWork } from "./adapters/db/postgres-unit-of-work.js";
import { PostgresWebhookEventStore } from "./adapters/db/postgres-webhook-event-store.js";
import { PostgresChannelRoutingDirectory } from "./adapters/db/postgres-channel-routing-directory.js";
import { PostgresContactRepository } from "./adapters/db/postgres-contact-repository.js";
import { PostgresConversationRepository } from "./adapters/db/postgres-conversation-repository.js";
import { PostgresMessageRepository } from "./adapters/db/postgres-message-repository.js";
import { PostgresHubSpotTokenStore } from "./adapters/db/postgres-hubspot-token-store.js";
import { PostgresContactCardHistory } from "./adapters/db/postgres-contact-card-history.js";
import { PostgresContactCardReplies } from "./adapters/db/postgres-contact-card-replies.js";
import { PostgresInboundMediaStore } from "./adapters/db/postgres-inbound-media-store.js";
import { PostgresCardMedia } from "./adapters/db/postgres-card-media.js";
import { createInboundMediaProcessor } from "./application/process-inbound-media.js";
import { decrypt } from "./crypto/aes-gcm.js";
import { ContactCardOwners } from "./adapters/hubspot/contact-card-owners.js";
import type { ContactWhatsAppCardDeps } from "./routes/contact-whatsapp-card.js";
import { FakeMetaClient } from "./adapters/meta/fake-meta-client.js";
import { MetaEmbeddedSignup } from "./adapters/meta/meta-embedded-signup.js";
import { MetaPhoneRegistration } from "./adapters/meta/meta-phone-registration.js";
import { createConnectWhatsApp } from "./application/connect-whatsapp.js";
import { RealMetaClient } from "./adapters/meta/real-meta-client.js";
import { FakeHubSpotClient } from "./adapters/hubspot/fake-hubspot-client.js";
import { RealHubSpotClient } from "./adapters/hubspot/real-hubspot-client.js";
import { createSiteInbox } from "./application/connect-channel-account.js";
import { HubSpotChannelAdmin } from "./adapters/hubspot/hubspot-channel-admin.js";
import { HubSpotOAuthClient } from "./adapters/hubspot/hubspot-oauth-client.js";
import { createMetaInboundWorker } from "./workers/meta-inbound-worker.js";
import { HubSpotOutboundMirror } from "./workers/hubspot-outbound-mirror.js";
import { createHubSpotChannelWorker } from "./workers/hubspot-channel-worker.js";
import { QUEUE_TOPICS } from "./queue/topics.js";
import type { HubSpotClient, HubSpotThreadTarget } from "./ports/hubspot-client.js";
import type { Env } from "./config/env.js";
import type { Pool } from "pg";

function suspendMetaConnection(pool: Pool, encryptedToken: string) {
  return async (phoneNumberId: string) => {
    await pool.query(
      `update meta_waba_connections set status = 'suspended', updated_at = now()
       where phone_number_id = $1 and access_token_enc = $2 and status = 'active'`, [phoneNumberId, encryptedToken],
    );
  };
}

function metaClientFromToken(env: Env, pool: Pool, encryptedToken: string, sendTimeoutMs?: number) {
  return new RealMetaClient({
    apiVersion: env.META_GRAPH_API_VERSION, accessToken: decrypt(encryptedToken, env.ENCRYPTION_KEY), sendTimeoutMs,
    onAuthorizationFailure: suspendMetaConnection(pool, encryptedToken),
  });
}

function buildHubSpotTokenStore(env: Env, pool: Pool): PostgresHubSpotTokenStore {
  const oauthClient = new HubSpotOAuthClient({
    clientId: env.HUBSPOT_CLIENT_ID,
    clientSecret: env.HUBSPOT_CLIENT_SECRET,
    redirectUri: env.HUBSPOT_OAUTH_REDIRECT_URI,
    apiVersion: env.HUBSPOT_OAUTH_API_VERSION,
  });
  return new PostgresHubSpotTokenStore({ pool, oauthClient, encryptionKey: env.ENCRYPTION_KEY });
}

function buildHubSpotClient(env: Env, tokenStore: PostgresHubSpotTokenStore): HubSpotClient {
  if (env.HUBSPOT_CLIENT_MODE === "fake") return new FakeHubSpotClient();
  return new RealHubSpotClient({
    customChannelsApiVersion: env.HUBSPOT_CUSTOM_CHANNELS_API_VERSION,
    conversationsApiVersion: env.HUBSPOT_CONVERSATIONS_API_VERSION,
    crmApiVersion: env.HUBSPOT_CRM_API_VERSION,
    tokenStore,
  });
}

function buildContactWhatsAppCard(
  env: Env, pool: Pool, tokens: PostgresHubSpotTokenStore, media?: PostgresCardMedia,
  billingAllowed?: (tenantId: string) => Promise<boolean>,
): ContactWhatsAppCardDeps | undefined {
  if (env.HUBSPOT_CONTACT_CARD_ENABLED === "false") return undefined;
  const appId = env.HUBSPOT_APP_ID;
  const origin = new URL(env.PUBLIC_BASE_URL);
  if (!appId || !/^[1-9]\d*$/.test(appId) || origin.protocol !== "https:" ||
      origin.origin !== env.PUBLIC_BASE_URL.replace(/\/$/, "") || env.HUBSPOT_CLIENT_MODE !== "real") {
    throw new Error("Contact card requires a HubSpot app ID, a public HTTPS origin and real HubSpot mode");
  }
  const history = new PostgresContactCardHistory(pool, env.WHATSAPP_MEDIA_ENABLED === "true");
  const owners = new ContactCardOwners(tokens, env.HUBSPOT_CRM_API_VERSION);
  const cardTemplates = env.META_CLIENT_MODE === "real"
    ? (encryptedToken: string) => new WhatsAppWorkflowTemplates(
      env.META_GRAPH_API_VERSION, decrypt(encryptedToken, env.ENCRYPTION_KEY), undefined,
      suspendMetaConnection(pool, encryptedToken),
    )
    : undefined;
  const replies = new PostgresContactCardReplies(pool, (encryptedToken) => env.META_CLIENT_MODE === "real"
    ? metaClientFromToken(env, pool, encryptedToken, 6000)
    : new FakeMetaClient(), cardTemplates);
  return {
    appId,
    origin: origin.origin,
    clientSecret: env.HUBSPOT_CLIENT_SECRET,
    managers: new Set(env.HUBSPOT_CONTACT_CARD_MANAGERS.split(",").filter(Boolean)),
    resolveContact: async (identity, contactId) => {
      const tenantId = await history.findTenant(identity.portalId, identity.appId);
      if (!tenantId || (billingAllowed && !await billingAllowed(tenantId))) return null;
      const contact = await owners.readContact(tenantId, contactId);
      return contact ? { tenantId, ...contact } : null;
    },
    readHistory: (input) => history.readHistory(input),
    readAttachment: env.WHATSAPP_MEDIA_ENABLED === "true" ? (input) => history.readAttachment(input) : undefined,
    readAuthorName: (tenantId, userId) => owners.readAuthorName(tenantId, userId),
    sendReply: (input) => media && input.uploadId
      ? media.enqueue({ ...input, uploadId: input.uploadId })
      : replies.sendReply(input),
    listTemplates: cardTemplates ? (scope, after) => replies.listTemplates(scope, after) : undefined,
    sendTemplate: cardTemplates ? (input) => replies.sendTemplate(input) : undefined,
    registerTemplateConsent: cardTemplates ? (input) => replies.registerTemplateConsent(input) : undefined,
    stageUpload: media ? (scope, bytes, name, recording) => media.stage(scope, bytes, name, recording) : undefined,
    stagedUpload: media ? (scope) => media.staged(scope) : undefined,
    stageUploadPart: media ? (scope, part, total, name, bytes) => media.stagePart(scope, part, total, name, bytes) : undefined,
    readRecordedSend: media ? (scope) => media.recordedSendStatus(scope) : undefined,
  };
}

async function main(): Promise<void> {
  const httpOnly = process.argv.includes("--http-only");
  const workerOnly = process.argv.includes("--worker-only");
  if (httpOnly && workerOnly) throw new Error("Select one runtime role");
  const env = loadEnv();
  const logger: FastifyBaseLogger = createLogger(env.LOG_LEVEL);

  const pool = createPool(env.DATABASE_URL);
  const healthPool = createPool(env.DATABASE_URL, {
    max: 2, connectionTimeoutMillis: 1000, statement_timeout: 1500, query_timeout: 2000,
  });
  healthPool.on("error", () => logger.warn("ZapSpot health database connection lost"));
  const runtimeHealth = new PostgresRuntimeHealth(healthPool);
  const healthChecks = {
    ready: () => runtimeHealth.ready(),
    synced: () => runtimeHealth.synced(),
  };
  const tokens = buildHubSpotTokenStore(env, pool);
  const boss = await createQueue(env.DATABASE_URL, httpOnly, () => logger.error("ZapSpot queue error"));
  const siteOnboarding = buildSiteOnboarding(env, pool, async (tenantId, db) => {
    await boss.send(QUEUE_TOPICS.TENANT_PROVISION, { tenantId }, {
      singletonKey: tenantId,
      db: { executeSql: (sql, values) => db.query(sql, values) },
    });
  });
  const origin = new URL(env.PUBLIC_BASE_URL).origin;
  const siteWhatsApp = siteOnboarding && env.HUBSPOT_APP_ID && env.META_CLIENT_MODE === "real" &&
    env.META_APP_ID && env.META_EMBEDDED_SIGNUP_CONFIG_ID && new URL(siteOnboarding.redirectUri).origin === origin
    ? {
      appId: env.META_APP_ID, configId: env.META_EMBEDDED_SIGNUP_CONFIG_ID, graphVersion: env.META_GRAPH_API_VERSION,
      connect: createConnectWhatsApp({
        pool, appId: env.HUBSPOT_APP_ID, encryptionKey: env.ENCRYPTION_KEY,
        signup: new MetaEmbeddedSignup({ appId: env.META_APP_ID, appSecret: env.META_APP_SECRET,
          apiVersion: env.META_GRAPH_API_VERSION }),
        register: (phoneId, pin, accessToken) =>
          new MetaPhoneRegistration({ apiVersion: env.META_GRAPH_API_VERSION, accessToken }).register(phoneId, pin),
      }),
    } : undefined;
  const billing = env.ZAPSPOT_BILLING_MODE === "stripe_test"
    ? new PostgresSiteBilling(pool, env.HUBSPOT_APP_ID!, new StripeBilling({
      key: env.STRIPE_SECRET_KEY, version: env.STRIPE_API_VERSION, origin, price: env.STRIPE_PRICE_ID,
    }))
    : undefined;
  if (billing && (!siteOnboarding || new URL(siteOnboarding.redirectUri).origin !== origin)) {
    throw new Error("Stripe test billing requires pilot OAuth on the same origin");
  }
  const billingAllowed = billing?.allowed.bind(billing);
  const hubSpotClient = buildHubSpotClient(env, tokens);
  const siteInbox = siteOnboarding && env.HUBSPOT_APP_ID && env.HUBSPOT_CONVERSATIONS_API_VERSION &&
    hubSpotClient instanceof RealHubSpotClient ? createSiteInbox({
      pool, appId: env.HUBSPOT_APP_ID, hubSpot: hubSpotClient, token: tenantId => tokens.getValidAccessToken(tenantId),
      admin: new HubSpotChannelAdmin({ appId: env.HUBSPOT_APP_ID,
        customChannelsApiVersion: env.HUBSPOT_CUSTOM_CHANNELS_API_VERSION, tokenStore: tokens }),
    }) : undefined;
  const tenantSetup = new PostgresTenantSetup(pool, env.HUBSPOT_APP_ID);
  const pilotFolderPortal = env.ZAPSPOT_INBOX_AUDIO_MIRROR_PORTAL || env.ZAPSPOT_INBOX_PORTAL ||
    (/^[1-9]\d*$/.test(env.HUBSPOT_SITE_ALLOWED_PORTALS) ? env.HUBSPOT_SITE_ALLOWED_PORTALS : "");
  const uploadForTenant = hubSpotClient instanceof RealHubSpotClient ? async (tenantId: string) => {
    const folderId = await tenantSetup.mirrorFolder(tenantId, pilotFolderPortal, env.ZAPSPOT_INBOX_AUDIO_MIRROR_FOLDER_ID);
    if (!folderId) return undefined;
    return (input: { tenantId: string; name: string; mimeType: string; bytes: Buffer }) =>
      hubSpotClient.uploadPrivateFile({ ...input, apiVersion: env.HUBSPOT_FILES_API_VERSION, folderId });
  } : undefined;
  const [reopenPortalId, reopenContactId] = env.HUBSPOT_REOPEN_THREAD_CONTACT.split(":");
  const reopenThread = hubSpotClient instanceof RealHubSpotClient && env.HUBSPOT_CONVERSATIONS_API_VERSION &&
    reopenPortalId && reopenContactId ? async (target: HubSpotThreadTarget) => {
      if (reopenContactId !== target.hubspotContactId) return;
      try {
        const allowed = await pool.query(
          `select 1 from tenants t join hubspot_oauth_tokens o on o.tenant_id = t.id
           where t.id = $1 and t.hubspot_portal_id = $2 and t.hubspot_app_id = $3
             and t.status = 'active' and 'conversations.write' = any(o.scopes)`,
          [target.tenantId, reopenPortalId, env.HUBSPOT_APP_ID],
        );
        if (allowed.rowCount && await hubSpotClient.reopenConversationThread(target)) {
          logger.info("ZapSpot reopened Inbox thread");
        }
      } catch {
        logger.warn("ZapSpot could not reopen Inbox thread");
      }
    } : undefined;
  const outboundMirror = hubSpotClient instanceof RealHubSpotClient
    ? new HubSpotOutboundMirror(pool, hubSpotClient, reopenThread, uploadForTenant) : undefined;
  const media = env.WHATSAPP_MEDIA_ENABLED === "true" && env.META_CLIENT_MODE === "real"
    ? new PostgresCardMedia(pool, boss, encryptedToken => metaClientFromToken(env, pool, encryptedToken), billingAllowed)
    : undefined;
  const workflow = env.HUBSPOT_WORKFLOW_TEMPLATE_PILOT_PORTAL && env.HUBSPOT_APP_ID &&
    env.HUBSPOT_CLIENT_MODE === "real" && env.META_CLIENT_MODE === "real"
    ? new WorkflowSendTemplate({
      portalId: env.HUBSPOT_WORKFLOW_TEMPLATE_PILOT_PORTAL, appId: env.HUBSPOT_APP_ID, pool, boss, tokens,
      automationVersion: env.HUBSPOT_AUTOMATION_API_VERSION, billingAllowed,
      clientFor: encrypted => new WhatsAppWorkflowTemplates(env.META_GRAPH_API_VERSION,
        decrypt(encrypted, env.ENCRYPTION_KEY), undefined, suspendMetaConnection(pool, encrypted)),
      textClientFor: encrypted => metaClientFromToken(env, pool, encrypted, 7000),
    }) : undefined;

  const card = buildContactWhatsAppCard(env, pool, tokens, media, billingAllowed);
  const webInbox = buildWebInbox(env, pool, tokens, card, billingAllowed);
  const app = workerOnly ? Fastify({ loggerInstance: logger }) : buildApp({
    logger,
    healthChecks,
    metaAppSecret: env.META_APP_SECRET,
    metaWebhookVerifyToken: env.META_WEBHOOK_VERIFY_TOKEN,
    hubspotClientSecret: env.HUBSPOT_CLIENT_SECRET,
    hubspotChannelSignatureValidationEnabled: env.HUBSPOT_CHANNEL_SIGNATURE_VALIDATION_ENABLED,
    appWebhookSecret: env.HUBSPOT_CHANNEL_WEBHOOK_SECRET,
    publicBaseUrl: env.PUBLIC_BASE_URL,
    unitOfWork: new PostgresUnitOfWork(pool, boss),
    tenantDirectory: new PostgresTenantDirectory(pool),
    metaWabaConnections: new PostgresMetaWabaConnectionDirectory(pool),
    contactWhatsAppCard: card,
    webInbox,
    siteOnboarding,
    siteWhatsApp,
    siteInbox,
    siteBilling: billing && {
      origin, adminPassword: env.ZAPSPOT_BILLING_ADMIN_PASSWORD, webhookSecret: env.STRIPE_WEBHOOK_SECRET,
      checkout: billing.checkout.bind(billing), customerPortal: billing.customerPortal.bind(billing),
      summary: billing.summary.bind(billing), dashboard: billing.dashboard.bind(billing), sync: billing.sync.bind(billing),
    },
    workflowTemplates: workflow && { origin: new URL(env.PUBLIC_BASE_URL).origin, secret: env.HUBSPOT_CLIENT_SECRET,
      options: workflow.options, enqueue: workflow.enqueue },
  });

  if (workerOnly) registerHealthRoute(app, healthChecks);
  let workerHeartbeat: ReturnType<typeof setInterval> | undefined;
  app.addHook("onClose", async () => {
    clearInterval(workerHeartbeat);
    await boss.stop({ timeout: 15000 });
    await Promise.all([pool.end(), healthPool.end()]);
  });
  let closing = false;
  function shutdown() {
    if (closing) return;
    closing = true;
    void app.close().catch(() => {
      logger.error("ZapSpot runtime shutdown failed");
      process.exitCode = 1;
    });
  }
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);

  if (!httpOnly && env.HUBSPOT_CLIENT_MODE === "real" && env.HUBSPOT_ZAPSPOT_PROPERTY_CONTACT) {
    const [portalId, contactId] = env.HUBSPOT_ZAPSPOT_PROPERTY_CONTACT.split(":");
    const history = new PostgresContactCardHistory(pool);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running: Promise<void> | undefined;
    let closed = false;
    function schedule() {
      if (!closed) timer = setTimeout(run, 15000);
    }
    function run() {
      running = (async () => {
        if (!portalId || !contactId || !env.HUBSPOT_APP_ID) return;
        const tenantId = await history.findTenant(portalId, env.HUBSPOT_APP_ID);
        if (!tenantId || (billingAllowed && !await billingAllowed(tenantId))) return;
        await syncZapspotContactProperties({
          pool, tenantId, contactId, token: await tokens.getValidAccessToken(tenantId),
          version: env.HUBSPOT_CRM_API_VERSION,
          includeText: env.HUBSPOT_ZAPSPOT_PROPERTY_INCLUDE_TEXT === "true",
        });
      })().catch(() => { logger.warn("ZapSpot contact property sync failed"); }).finally(schedule);
    }
    app.addHook("onClose", async () => {
      closed = true;
      clearTimeout(timer);
      await running;
    });
    run();
  }

  if (!httpOnly && outboundMirror && (env.HUBSPOT_OUTBOUND_MIRROR_CONTACT || webInbox) && env.HUBSPOT_APP_ID) {
    const [portalId, contactId] = env.HUBSPOT_OUTBOUND_MIRROR_CONTACT.split(":");
    const appId = env.HUBSPOT_APP_ID;
    const history = new PostgresContactCardHistory(pool);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running: Promise<void> | undefined;
    let closed = false;
    const publish = outboundMirror.publishNext.bind(outboundMirror);
    function run() {
      running = (async () => {
        const pendingScopes: { portal: string; contact?: string }[] = webInbox ? [{ portal: webInbox.portalId, contact: undefined }] : [];
        if (portalId && contactId && portalId !== webInbox?.portalId) pendingScopes.push({ portal: portalId, contact: contactId });
        for (const scope of pendingScopes) {
          const tenantId = await history.findTenant(scope.portal, appId);
          if (!tenantId || (billingAllowed && !await billingAllowed(tenantId))) continue;
          for (let count = 0; count < 10 && !closed; count++) {
            if (!await publish(tenantId, scope.contact)) break;
          }
        }
      })().catch(() => { logger.warn("ZapSpot Inbox mirror pending or unavailable"); }).finally(() => {
        if (!closed) timer = setTimeout(run, 5000);
      });
    }
    app.addHook("onClose", async () => {
      closed = true;
      clearTimeout(timer);
      await running;
    });
    run();
  }

  if (httpOnly) {
    await app.listen({ port: env.PORT, host: "0.0.0.0" });
    return;
  }

  const fakeMetaClient = new FakeMetaClient();
  const connectedMetaClient = async (tenantId: string, phoneNumberId: string) => {
    const result = await pool.query<{ access_token_enc: string }>(
      `select w.access_token_enc from meta_waba_connections w join tenants t on t.id = w.tenant_id
       where w.tenant_id = $1 and w.phone_number_id = $2 and w.status = 'active' and t.status = 'active'`,
      [tenantId, phoneNumberId],
    );
    const connection = result.rows[0];
    if (!connection) throw new Error("Active Meta connection unavailable");
    return metaClientFromToken(env, pool, connection.access_token_enc);
  };
  const metaClientFor = env.META_CLIENT_MODE === "real" ? connectedMetaClient : async () => fakeMetaClient;
  logger.info(
    { metaClientMode: env.META_CLIENT_MODE, hubspotClientMode: env.HUBSPOT_CLIENT_MODE },
    "worker adapters selected",
  );

  const sharedWorkerDeps = {
    channelRouting: new PostgresChannelRoutingDirectory(pool, billingAllowed),
    contacts: new PostgresContactRepository(pool),
    conversations: new PostgresConversationRepository(pool),
    messages: new PostgresMessageRepository(pool),
    eventStore: new PostgresWebhookEventStore(pool),
  };
  const processMedia = env.WHATSAPP_MEDIA_ENABLED === "true" && env.META_CLIENT_MODE === "real"
    ? createInboundMediaProcessor({ ...sharedWorkerDeps, hubSpotClient }, new PostgresInboundMediaStore(pool),
      async (tenantId, phoneNumberId, mediaId, maxBytes) =>
        (await connectedMetaClient(tenantId, phoneNumberId)).downloadMedia(phoneNumberId, mediaId, maxBytes),
      uploadForTenant)
    : undefined;

  // batchSize: 1 — see docs/architecture.md, "Fase 2 — correções", item 4: our idempotent
  // claims make retrying a whole batch safe regardless, but batchSize 1 gives pg-boss's own
  // per-job retry/backoff tracking instead of lumping unrelated messages together.
  await boss.work(
    QUEUE_TOPICS.META_INBOUND_EVENT,
    { batchSize: 1 },
    createMetaInboundWorker({
      ...sharedWorkerDeps, hubSpotClient, processMedia,
      reopenThread,
    }),
  );
  await boss.work(
    QUEUE_TOPICS.HUBSPOT_CHANNEL_EVENT,
    { batchSize: 1 },
    createHubSpotChannelWorker({ ...sharedWorkerDeps, hubSpotClient, metaClientFor,
      mirror: outboundMirror ? {
        disposition: outboundMirror.disposition.bind(outboundMirror),
        defer: async data => {
          const jobId = await boss.send(QUEUE_TOPICS.HUBSPOT_CHANNEL_EVENT, data, { startAfter: 30 });
          if (!jobId) throw new Error("HubSpot message retry was not queued");
        },
      } : undefined,
    }),
  );
  if (siteOnboarding && hubSpotClient instanceof RealHubSpotClient) {
    const provision = createTenantProvisioner({
      store: tenantSetup,
      provisionProperties: async (tenantId) => {
        const token = await tokens.getValidAccessToken(tenantId);
        for (const object of ["contacts", "companies", "deals"] as const) {
          await provisionZapspotProperties(token, env.HUBSPOT_CRM_API_VERSION, object);
        }
      },
      findOrCreateFolder: async (tenantId) =>
        await tenantSetup.mirrorFolder(tenantId, pilotFolderPortal, env.ZAPSPOT_INBOX_AUDIO_MIRROR_FOLDER_ID) ??
        hubSpotClient.findOrCreateFolder({ tenantId, apiVersion: env.HUBSPOT_FILES_API_VERSION, name: "ZapSpot" }),
    });
    await boss.work<{ tenantId: string }>(QUEUE_TOPICS.TENANT_PROVISION, { batchSize: 1 }, async jobs => {
      for (const job of jobs) await provision(job.data.tenantId);
    });
  }
  if (workflow) await boss.work<WorkflowSendExecution>(QUEUE_TOPICS.WORKFLOW_TEMPLATE_SEND, { batchSize: 1 }, async jobs => {
    for (const job of jobs) await workflow.run(job.data);
  });
  if (media) await boss.work<{ id: string }>(QUEUE_TOPICS.CARD_MEDIA_SEND, { batchSize: 1 }, async (jobs) => {
    for (const job of jobs) await media.send(job.data.id);
  });
  const recordHeartbeat = () => runtimeHealth.recordWorkerHeartbeat()
    .catch(() => logger.warn("ZapSpot worker heartbeat could not be recorded"));
  await recordHeartbeat();
  if (closing) return;
  workerHeartbeat = setInterval(() => { void recordHeartbeat(); }, 15000);
  await app.listen({ port: env.PORT, host: "0.0.0.0" });
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error("Failed to start ZapSpot server", error);
  process.exit(1);
});
