import { TenantRevokedError } from "../ports/hubspot-token-store.js";
import type { ProcessInboundTextMessageDeps } from "../application/process-inbound-text-message.js";
import { processInboundTextMessage } from "../application/process-inbound-text-message.js";
import type { WebhookEventStore } from "../ports/webhook-event-store.js";
import type { InboundMedia } from "../application/process-inbound-media.js";

type MetaAttachment = { id?: string; mime_type?: string; caption?: string; filename?: string };

interface MetaInboundJobData {
  eventId: string;
  itemType: "message" | "status";
  metadata?: { phone_number_id?: string };
  message?: {
    id: string; from: string; type: string; text?: { body: string }; timestamp?: string;
    image?: MetaAttachment; audio?: MetaAttachment; document?: MetaAttachment;
  };
}

export interface MetaInboundWorkerDeps extends ProcessInboundTextMessageDeps {
  eventStore: WebhookEventStore;
  processMedia?: (phoneNumberId: string, media: InboundMedia) => Promise<void>;
}

/**
 * pg-boss `work()` handler shape: `(jobs: { data: T }[]) => Promise<void>`. Only text
 * messages are processed in this phase — status updates and non-text messages (media,
 * interactive, etc.) are marked `processed` on the webhook_events_meta row without further
 * action (see docs/architecture.md, "Fase 2 — correções", item 5: an item we deliberately
 * decided not to act on yet is a completed outcome, not a stuck one — it must not keep
 * tripping the stale-pending sweep).
 *
 * Each job is isolated in its own try/catch (item 4): one job's failure doesn't stop the rest
 * of the batch from being processed. If `boss.work()` is ever wired with this handler, it
 * should be called with `{ batchSize: 1 }` — our idempotent claims (items 1-3) make retrying
 * a whole batch safe either way, but batchSize 1 gives pg-boss's own per-job retry/backoff
 * tracking instead of lumping unrelated messages together. This function still accepts an
 * array either way, since that's pg-boss's handler contract regardless of batchSize.
 */
export function createMetaInboundWorker(
  deps: MetaInboundWorkerDeps,
): (jobs: { data: MetaInboundJobData }[]) => Promise<void> {
  return async (jobs) => {
    const errors: unknown[] = [];

    for (const job of jobs) {
      const { data } = job;
      try {
        const message = data.itemType === "message" ? data.message : undefined;
        if (!message) {
          await deps.eventStore.markMetaEventProcessed(data.eventId);
          continue;
        }
        const receivedAt = message.timestamp
          ? new Date(Number(message.timestamp) * 1000)
          : new Date();
        const phoneNumberId = data.metadata?.phone_number_id ?? "";
        if (message.type === "text" && message.text) {
          await processInboundTextMessage(deps, {
            phoneNumberId, from: message.from, wamid: message.id, text: message.text.body, receivedAt,
          });
        } else if (deps.processMedia && ["image", "audio", "document"].some((type) => type === message.type)) {
          const type = message.type as InboundMedia["type"];
          const attachment = message[type];
          if (attachment?.id && attachment.mime_type && Number.isFinite(receivedAt.getTime())) {
            await deps.processMedia(phoneNumberId, {
              id: message.id, from: message.from, type, receivedAt, mediaId: attachment.id,
              mimeType: attachment.mime_type.split(";", 1)[0]?.trim().toLowerCase() ?? "",
              filename: attachment.filename, caption: attachment.caption,
            });
          }
        }
        await deps.eventStore.markMetaEventProcessed(data.eventId);
      } catch (error) {
        if (!(error instanceof TenantRevokedError)) errors.push(error);
        const message = error instanceof Error ? error.message : String(error);
        await deps.eventStore.markMetaEventError(data.eventId, message);
      }
    }

    if (errors.length > 0) {
      throw new AggregateError(errors, `${errors.length} job(s) failed in this meta-inbound batch`);
    }
  };
}
