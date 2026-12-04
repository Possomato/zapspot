import { describe, expect, it } from "vitest";
import { InMemoryWebhookEventStore } from "../../src/adapters/db/in-memory-webhook-event-store.js";

describe("InMemoryWebhookEventStore stale-pending sweep", () => {
  it("finds meta events still pending after the cutoff and ignores recent ones", async () => {
    const store = new InMemoryWebhookEventStore();
    const { id: oldId } = await store.saveMetaEvent({
      itemType: "message",
      wamid: "wamid.old",
      rawPayload: {},
      signatureValid: true,
    });
    await store.saveMetaEvent({
      itemType: "message",
      wamid: "wamid.new",
      rawPayload: {},
      signatureValid: true,
    });

    // Force the first event to look old without needing to wait in real time.
    const oldEvent = store.metaEvents.find((e) => e.id === oldId);
    if (oldEvent) {
      oldEvent.receivedAt = new Date(Date.now() - 10_000);
    }

    const stale = await store.findStalePendingMetaEvents(5_000);

    expect(stale).toHaveLength(1);
    expect(stale[0]?.id).toBe(oldId);
  });

  it("excludes hubspot events once their processing status is no longer pending", async () => {
    const store = new InMemoryWebhookEventStore();
    const { id } = await store.saveHubSpotEvent({
      tenantId: "tenant-1",
      eventType: "OUTGOING_CHANNEL_MESSAGE_CREATED",
      rawPayload: {},
      signatureValid: true,
    });

    const event = store.hubspotEvents.find((e) => e.id === id);
    if (event) {
      event.receivedAt = new Date(Date.now() - 10_000);
      event.status = "processed";
    }

    const stale = await store.findStalePendingHubSpotEvents(5_000);

    expect(stale).toHaveLength(0);
  });
});
