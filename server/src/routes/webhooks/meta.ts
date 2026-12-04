import type { FastifyInstance } from "fastify";
import { verifyMetaSignature } from "../../security/verify-meta-signature.js";
import type { UnitOfWork } from "../../ports/unit-of-work.js";
import type { MetaWabaConnectionDirectory } from "../../ports/meta-waba-connection-directory.js";
import type { MetaMessageStatus } from "../../ports/webhook-event-store.js";
import { QUEUE_TOPICS } from "../../queue/topics.js";

export interface MetaWebhookRouteDeps {
  metaAppSecret: string;
  metaWebhookVerifyToken: string;
  unitOfWork: UnitOfWork;
  metaWabaConnections: MetaWabaConnectionDirectory;
}

interface MetaMessage {
  id: string;
  from: string;
  type: string;
  text?: { body: string };
  /** Unix seconds, as a string — Meta's own send/receive time, used to open the 24h window
   * instead of whenever we get around to processing the queued job. */
  timestamp?: string;
}

interface MetaChangeValue {
  metadata?: { phone_number_id?: string; display_phone_number?: string };
  contacts?: unknown[];
  messages?: MetaMessage[];
  statuses?: { id: string; status: MetaMessageStatus }[];
}

interface MetaEntry {
  id?: string;
  changes?: { field?: string; value?: MetaChangeValue }[];
}

export function registerMetaWebhookRoute(app: FastifyInstance, deps: MetaWebhookRouteDeps): void {
  app.get("/webhooks/meta", async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    const mode = query["hub.mode"];
    const token = query["hub.verify_token"];
    const challenge = query["hub.challenge"];

    if (mode === "subscribe" && token === deps.metaWebhookVerifyToken && challenge) {
      reply.header("content-type", "text/plain").send(challenge);
      return;
    }
    reply.code(403).send();
  });

  app.post("/webhooks/meta", async (request, reply) => {
    const signatureHeader = request.headers["x-hub-signature-256"] as string | undefined;

    // No raw body => we cannot verify the signature against the exact bytes Meta sent, so
    // the request is rejected outright (no best-effort reconstruction from the parsed body).
    if (!request.rawBody) {
      reply.code(401).send();
      return;
    }

    const signatureValid = verifyMetaSignature(request.rawBody, signatureHeader, deps.metaAppSecret);
    if (!signatureValid) {
      reply.code(401).send();
      return;
    }

    const entries = ((request.body as { entry?: MetaEntry[] })?.entry ?? []);

    for (const entry of entries) {
      for (const change of entry.changes ?? []) {
        if (change.field !== "messages") {
          // message_template_status_update and other fields are out of scope for this route
          // in this phase (see docs/architecture.md).
          continue;
        }
        const value = change.value ?? {};
        const phoneNumberId = value.metadata?.phone_number_id;
        const tenantId = phoneNumberId
          ? await deps.metaWabaConnections.findTenantIdByPhoneNumberId(phoneNumberId)
          : null;

        for (const message of value.messages ?? []) {
          await deps.unitOfWork.run(async ({ eventStore, queue }) => {
            const saved = await eventStore.saveMetaEvent({
              tenantId: tenantId ?? undefined,
              itemType: "message",
              wamid: message.id,
              rawPayload: { metadata: value.metadata, contacts: value.contacts, message },
              signatureValid,
            });
            // null => Meta already delivered this wamid before (it retries non-200 responses
            // for up to 7 days); the row is already queued from the first delivery, so don't
            // enqueue a second job for the same event.
            if (saved) {
              await queue.publish(QUEUE_TOPICS.META_INBOUND_EVENT, {
                eventId: saved.id,
                tenantId,
                itemType: "message",
                metadata: value.metadata,
                message,
              });
            }
          });
        }

        for (const status of value.statuses ?? []) {
          await deps.unitOfWork.run(async ({ eventStore, queue }) => {
            const saved = await eventStore.saveMetaEvent({
              tenantId: tenantId ?? undefined,
              itemType: "status",
              wamid: status.id,
              messageStatus: status.status,
              rawPayload: { metadata: value.metadata, status },
              signatureValid,
            });
            if (saved) {
              // Reflecting status back onto `messages` rows is a later phase (see
              // docs/architecture.md plano de fases) — the job carries enough to process it
              // then, but no worker consumes `itemType: "status"` yet.
              await queue.publish(QUEUE_TOPICS.META_INBOUND_EVENT, {
                eventId: saved.id,
                tenantId,
                itemType: "status",
                wamid: status.id,
                messageStatus: status.status,
              });
            }
          });
        }
      }
    }

    reply.code(200).send();
  });
}
