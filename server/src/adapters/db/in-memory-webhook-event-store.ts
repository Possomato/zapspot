import { randomUUID } from "node:crypto";
import type {
  HubSpotWebhookEventInput,
  MetaWebhookEventInput,
  SaveEventResult,
  StalePendingEvent,
  WebhookEventStore,
} from "../../ports/webhook-event-store.js";

interface StoredEvent {
  id: string;
  receivedAt: Date;
  status: "pending" | "processed" | "error";
  error?: string;
}

/** Mirrors the Postgres adapter's ON CONFLICT DO NOTHING dedup so routes/tests behave the
 * same with or without a real database. */
export class InMemoryWebhookEventStore implements WebhookEventStore {
  public readonly metaEvents: (MetaWebhookEventInput & StoredEvent)[] = [];
  public readonly hubspotEvents: (HubSpotWebhookEventInput & StoredEvent)[] = [];

  async saveMetaEvent(event: MetaWebhookEventInput): Promise<SaveEventResult> {
    const isDuplicate = this.metaEvents.some((existing) =>
      event.itemType === "message"
        ? existing.itemType === "message" && existing.wamid === event.wamid
        : existing.itemType === "status" &&
          existing.wamid === event.wamid &&
          existing.messageStatus === event.messageStatus,
    );
    if (isDuplicate) {
      return null;
    }
    const id = randomUUID();
    this.metaEvents.push({ ...event, id, receivedAt: new Date(), status: "pending" });
    return { id };
  }

  async saveHubSpotEvent(event: HubSpotWebhookEventInput): Promise<SaveEventResult> {
    const isDuplicate =
      event.messageId != null && this.hubspotEvents.some((existing) => existing.messageId === event.messageId);
    if (isDuplicate) {
      return null;
    }
    const id = randomUUID();
    this.hubspotEvents.push({ ...event, id, receivedAt: new Date(), status: "pending" });
    return { id };
  }

  async findStalePendingMetaEvents(olderThanMs: number): Promise<StalePendingEvent[]> {
    const cutoff = Date.now() - olderThanMs;
    return this.metaEvents
      .filter((e) => e.status === "pending" && e.receivedAt.getTime() < cutoff)
      .map((e) => ({ id: e.id, receivedAt: e.receivedAt }));
  }

  async findStalePendingHubSpotEvents(olderThanMs: number): Promise<StalePendingEvent[]> {
    const cutoff = Date.now() - olderThanMs;
    return this.hubspotEvents
      .filter((e) => e.status === "pending" && e.receivedAt.getTime() < cutoff)
      .map((e) => ({ id: e.id, receivedAt: e.receivedAt }));
  }

  async markMetaEventProcessed(id: string): Promise<void> {
    const event = this.metaEvents.find((e) => e.id === id);
    if (event) event.status = "processed";
  }

  async markMetaEventError(id: string, error: string): Promise<void> {
    const event = this.metaEvents.find((e) => e.id === id);
    if (event) {
      event.status = "error";
      event.error = error;
    }
  }

  async markHubSpotEventProcessed(id: string): Promise<void> {
    const event = this.hubspotEvents.find((e) => e.id === id);
    if (event) event.status = "processed";
  }

  async markHubSpotEventError(id: string, error: string): Promise<void> {
    const event = this.hubspotEvents.find((e) => e.id === id);
    if (event) {
      event.status = "error";
      event.error = error;
    }
  }
}
