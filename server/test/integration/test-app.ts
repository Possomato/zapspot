import { pino } from "pino";
import { buildApp } from "../../src/app.js";
import { InMemoryWebhookEventStore } from "../../src/adapters/db/in-memory-webhook-event-store.js";
import { InMemoryJobQueue } from "../../src/adapters/queue/in-memory-job-queue.js";
import { InMemoryUnitOfWork } from "../../src/adapters/queue/in-memory-unit-of-work.js";
import { InMemoryTenantDirectory } from "../../src/adapters/db/in-memory-tenant-directory.js";
import { InMemoryMetaWabaConnectionDirectory } from "../../src/adapters/db/in-memory-meta-waba-connection-directory.js";
import type { Tenant } from "../../src/ports/tenant-directory.js";

export const TEST_META_APP_SECRET = "test-meta-app-secret";
export const TEST_META_VERIFY_TOKEN = "test-meta-verify-token";
export const TEST_HUBSPOT_CLIENT_SECRET = "test-hubspot-client-secret";
export const TEST_APP_WEBHOOK_SECRET = "test-app-webhook-secret";
export const TEST_PUBLIC_BASE_URL = "https://zapspot.test";

export function buildTestApp(
  options: {
    tenants?: Tenant[];
    metaWabaConnections?: { phoneNumberId: string; tenantId: string }[];
    signatureValidationEnabled?: boolean;
  } = {},
) {
  const eventStore = new InMemoryWebhookEventStore();
  const queue = new InMemoryJobQueue();
  const unitOfWork = new InMemoryUnitOfWork({ eventStore, queue });
  const tenantDirectory = new InMemoryTenantDirectory(options.tenants ?? []);
  const metaWabaConnections = new InMemoryMetaWabaConnectionDirectory(options.metaWabaConnections ?? []);

  const app = buildApp({
    logger: pino({ level: "silent" }),
    metaAppSecret: TEST_META_APP_SECRET,
    metaWebhookVerifyToken: TEST_META_VERIFY_TOKEN,
    hubspotClientSecret: TEST_HUBSPOT_CLIENT_SECRET,
    hubspotChannelSignatureValidationEnabled: options.signatureValidationEnabled ?? false,
    appWebhookSecret: TEST_APP_WEBHOOK_SECRET,
    publicBaseUrl: TEST_PUBLIC_BASE_URL,
    unitOfWork,
    tenantDirectory,
    metaWabaConnections,
  });

  return { app, eventStore, queue, tenantDirectory, metaWabaConnections };
}
