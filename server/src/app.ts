import type { createSiteInbox } from "./application/connect-channel-account.js";
import { registerWebInbox, type WebInboxDeps } from "./routes/web-inbox.js";
import { registerZapSpotSite, type SiteOnboarding, type SiteWhatsApp } from "./routes/zapspot-site.js";
import { registerWorkflowSendTemplate, type WorkflowTemplateRoutes } from "./routes/workflow-send-template.js";
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from "fastify";
import { registerRawBodyCapture } from "./plugins/raw-body.js";
import { registerHealthRoute, type HealthChecks } from "./routes/health.js";
import { registerMetaWebhookRoute } from "./routes/webhooks/meta.js";
import { registerHubSpotChannelWebhookRoute } from "./routes/webhooks/hubspot-channel.js";
import type { UnitOfWork } from "./ports/unit-of-work.js";
import type { TenantDirectory } from "./ports/tenant-directory.js";
import type { MetaWabaConnectionDirectory } from "./ports/meta-waba-connection-directory.js";
import { registerContactWhatsAppCard, type ContactWhatsAppCardDeps } from "./routes/contact-whatsapp-card.js";

export interface BuildAppDeps {
  logger: FastifyBaseLogger;
  metaAppSecret: string;
  metaWebhookVerifyToken: string;
  hubspotClientSecret: string;
  hubspotChannelSignatureValidationEnabled: boolean;
  appWebhookSecret: string;
  publicBaseUrl: string;
  unitOfWork: UnitOfWork;
  tenantDirectory: TenantDirectory;
  metaWabaConnections: MetaWabaConnectionDirectory;
  siteOnboarding?: SiteOnboarding;
  siteWhatsApp?: SiteWhatsApp;
  siteInbox?: ReturnType<typeof createSiteInbox>;
  siteOperatorName?: string;
  webInbox?: WebInboxDeps;
  workflowTemplates?: WorkflowTemplateRoutes;
  contactWhatsAppCard?: ContactWhatsAppCardDeps;
  healthChecks?: HealthChecks;
}

export function buildApp(deps: BuildAppDeps): FastifyInstance {
  const app: FastifyInstance = Fastify({ loggerInstance: deps.logger });

  registerRawBodyCapture(app);
  registerHealthRoute(app, deps.healthChecks);
  registerZapSpotSite(app, deps.siteOnboarding, deps.siteWhatsApp, deps.siteInbox, {
    operatorName: deps.siteOperatorName, webInboxEnabled: Boolean(deps.webInbox),
  });
  if (deps.webInbox) registerWebInbox(app, deps.webInbox);
  if (deps.workflowTemplates) registerWorkflowSendTemplate(app, deps.workflowTemplates);
  if (deps.contactWhatsAppCard) registerContactWhatsAppCard(app, deps.contactWhatsAppCard);

  registerMetaWebhookRoute(app, {
    metaAppSecret: deps.metaAppSecret,
    metaWebhookVerifyToken: deps.metaWebhookVerifyToken,
    unitOfWork: deps.unitOfWork,
    metaWabaConnections: deps.metaWabaConnections,
  });

  registerHubSpotChannelWebhookRoute(app, {
    tenantDirectory: deps.tenantDirectory,
    unitOfWork: deps.unitOfWork,
    signatureValidationEnabled: deps.hubspotChannelSignatureValidationEnabled,
    hubspotClientSecret: deps.hubspotClientSecret,
    appWebhookSecret: deps.appWebhookSecret,
    publicBaseUrl: deps.publicBaseUrl,
  });

  return app;
}
