import type { FastifyInstance } from "fastify";
import {
  verifyHubSpotChannelSignatureV3,
  verifyAppWebhookSecret,
} from "../../security/verify-hubspot-channel-signature.js";
import type { UnitOfWork } from "../../ports/unit-of-work.js";
import type { TenantDirectory } from "../../ports/tenant-directory.js";
import { QUEUE_TOPICS } from "../../queue/topics.js";

export interface HubSpotChannelWebhookRouteDeps {
  tenantDirectory: TenantDirectory;
  unitOfWork: UnitOfWork;
  signatureValidationEnabled: boolean;
  hubspotClientSecret: string;
  /** Single app-level secret (env), not per-tenant — the custom channel is global
   * (see docs/architecture.md). Carried in the URL path, same as before, just not looked up
   * in the database anymore. */
  appWebhookSecret: string;
  /** Scheme + host ZapSpot is actually reachable at (e.g. "https://zapspot.example.com"),
   * from env (PUBLIC_BASE_URL) — never derived from request.protocol/request.hostname, which
   * are spoofable via X-Forwarded-Proto/X-Forwarded-Host on an untrusted connection and would
   * let an attacker steer the string we sign/compare against. */
  publicBaseUrl: string;
}

interface OutgoingChannelMessagePayload {
  type?: string;
  portalId?: number;
  eventId?: string;
  message?: { id?: string };
}

export function registerHubSpotChannelWebhookRoute(
  app: FastifyInstance,
  deps: HubSpotChannelWebhookRouteDeps,
): void {
  app.post(
    "/webhooks/hubspot-channel/:appWebhookSecret",
    // The secret lives in the URL path; never let Fastify's default access log emit req.url
    // (or anything else) for this route.
    { logLevel: "silent" },
    async (request, reply) => {
      const { appWebhookSecret } = request.params as { appWebhookSecret: string };

      if (!verifyAppWebhookSecret(appWebhookSecret, deps.appWebhookSecret)) {
        reply.code(401).send();
        return;
      }

      // null = not checked (flag off) — recorded as-is, never upgraded to true just because
      // the app secret matched.
      let signatureValid: boolean | null = null;
      if (deps.signatureValidationEnabled) {
        if (!request.rawBody) {
          reply.code(401).send();
          return;
        }
        const fullUrl = `${deps.publicBaseUrl}${request.url}`;
        signatureValid = verifyHubSpotChannelSignatureV3({
          method: request.method,
          fullUrl,
          rawBody: request.rawBody.toString("utf8"),
          timestampHeader: request.headers["x-hubspot-request-timestamp"] as string | undefined,
          signatureHeader: request.headers["x-hubspot-signature-v3"] as string | undefined,
          clientSecret: deps.hubspotClientSecret,
        });
        if (!signatureValid) {
          reply.code(401).send();
          return;
        }
      }

      const payload = request.body as OutgoingChannelMessagePayload;
      const tenant = payload.portalId ? await deps.tenantDirectory.findByPortalId(payload.portalId) : null;
      if (!tenant) {
        reply.code(404).send();
        return;
      }

      await deps.unitOfWork.run(async ({ eventStore, queue }) => {
        const saved = await eventStore.saveHubSpotEvent({
          tenantId: tenant.id,
          eventType: payload.type ?? "unknown",
          eventId: payload.eventId,
          messageId: payload.message?.id,
          rawPayload: payload,
          signatureValid,
        });
        // null => same message.id already recorded (HubSpot retry) — don't enqueue twice.
        if (saved) {
          await queue.publish(QUEUE_TOPICS.HUBSPOT_CHANNEL_EVENT, {
            eventId: saved.id,
            tenantId: tenant.id,
            payload,
          });
        }
      });

      reply.code(200).send();
    },
  );
}
