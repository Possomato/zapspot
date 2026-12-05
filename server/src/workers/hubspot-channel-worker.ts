import { MetaConnectionRevokedError } from "../ports/meta-client.js";
import { TenantRevokedError } from "../ports/hubspot-token-store.js";
import type { ProcessOutboundTextMessageDeps } from "../application/process-outbound-text-message.js";
import { processOutboundTextMessage } from "../application/process-outbound-text-message.js";
import type { WebhookEventStore } from "../ports/webhook-event-store.js";

interface OutgoingChannelMessageJobPayload {
  type?: string;
  message?: {
    id: string;
    channelAccountId: string;
    text?: string;
    recipients?: { deliveryIdentifier?: { type?: string; value?: string } }[];
  };
}

interface HubSpotChannelJobData {
  eventId: string;
  tenantId?: string;
  payload: OutgoingChannelMessageJobPayload;
}

export interface HubSpotChannelWorkerDeps extends ProcessOutboundTextMessageDeps {
  eventStore: WebhookEventStore;
  mirror?: {
    disposition(tenantId: string, channelAccountId: string, messageId: string, phone: string):
      Promise<"mirrored" | "pending" | "native">;
    defer(data: HubSpotChannelJobData): Promise<void>;
  };
}

/**
 * pg-boss `work()` handler shape. Only `OUTGOING_CHANNEL_MESSAGE_CREATED` with a plain-text
 * body and a phone-based recipient is handled in this phase — CHANNEL_ACCOUNT_* lifecycle
 * events and non-text/non-phone messages are marked `processed` without action (see
 * meta-inbound-worker.ts and docs/architecture.md for the reasoning, which is the same here).
 *
 * Same per-job isolation as meta-inbound-worker.ts (docs/architecture.md, "Fase 2 —
 * correções", item 4): wrap each job, collect failures, throw once at the end so pg-boss (once
 * wired, ideally with `{ batchSize: 1 }`) knows to retry.
 */
export function createHubSpotChannelWorker(
  deps: HubSpotChannelWorkerDeps,
): (jobs: { data: HubSpotChannelJobData }[]) => Promise<void> {
  return async (jobs) => {
    const errors: unknown[] = [];

    for (const job of jobs) {
      const { data } = job;
      try {
        const { payload } = data;
        const recipient = payload.message?.recipients?.[0]?.deliveryIdentifier;
        const inScope =
          payload.type === "OUTGOING_CHANNEL_MESSAGE_CREATED" &&
          !!payload.message?.text &&
          recipient?.type === "HS_PHONE_NUMBER" &&
          !!recipient.value;

        if (!inScope || !payload.message || !recipient?.value) {
          await deps.eventStore.markHubSpotEventProcessed(data.eventId);
          continue;
        }

        if (deps.mirror && data.tenantId) {
          const disposition = await deps.mirror.disposition(
            data.tenantId, payload.message.channelAccountId, payload.message.id, recipient.value,
          );
          if (disposition === "pending") {
            await deps.mirror.defer(data);
            continue;
          }
          if (disposition === "mirrored") {
            await deps.eventStore.markHubSpotEventProcessed(data.eventId);
            continue;
          }
        }

        await processOutboundTextMessage(deps, {
          tenantId: data.tenantId,
          hubspotChannelAccountId: payload.message.channelAccountId,
          integrationIdempotencyId: payload.message.id,
          text: payload.message.text!,
          recipientPhoneE164: recipient.value,
        });
        await deps.eventStore.markHubSpotEventProcessed(data.eventId);
      } catch (error) {
        if (!(error instanceof TenantRevokedError || error instanceof MetaConnectionRevokedError)) errors.push(error);
        const message = error instanceof Error ? error.message : String(error);
        await deps.eventStore.markHubSpotEventError(data.eventId, message);
      }
    }

    if (errors.length > 0) {
      throw new AggregateError(errors, `${errors.length} job(s) failed in this hubspot-channel batch`);
    }
  };
}
