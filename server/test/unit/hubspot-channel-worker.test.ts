import { describe, expect, it, vi } from "vitest";
import { createHubSpotChannelWorker } from "../../src/workers/hubspot-channel-worker.js";
import { InMemoryChannelRoutingDirectory } from "../../src/adapters/db/in-memory-channel-routing-directory.js";
import { InMemoryContactRepository } from "../../src/adapters/db/in-memory-contact-repository.js";
import { InMemoryConversationRepository } from "../../src/adapters/db/in-memory-conversation-repository.js";
import { InMemoryMessageRepository } from "../../src/adapters/db/in-memory-message-repository.js";
import { InMemoryWebhookEventStore } from "../../src/adapters/db/in-memory-webhook-event-store.js";
import { FakeHubSpotClient } from "../../src/adapters/hubspot/fake-hubspot-client.js";
import { FakeMetaClient } from "../../src/adapters/meta/fake-meta-client.js";
import type { ChannelRouting } from "../../src/ports/channel-routing-directory.js";

const HUBSPOT_CHANNEL_ACCOUNT_ID = "account-001";

function buildWorker(now: Date) {
  const routing: ChannelRouting = {
    tenantId: "tenant-1",
    channelAccountId: "channel-account-row-1",
    hubspotChannelId: "channel-abc",
    hubspotChannelAccountId: HUBSPOT_CHANNEL_ACCOUNT_ID,
    phoneNumberId: "106540352242922",
  };
  const metaClient = new FakeMetaClient();
  const deps = {
    channelRouting: new InMemoryChannelRoutingDirectory([routing]),
    contacts: new InMemoryContactRepository(),
    conversations: new InMemoryConversationRepository(),
    messages: new InMemoryMessageRepository(),
    eventStore: new InMemoryWebhookEventStore(),
    hubSpotClient: new FakeHubSpotClient(),
    metaClient,
    metaClientFor: async () => metaClient,
    now: () => now,
  };
  return { worker: createHubSpotChannelWorker(deps), deps, routing };
}

async function seedPendingEvent(deps: ReturnType<typeof buildWorker>["deps"]) {
  const { id } = await deps.eventStore.saveHubSpotEvent({
    tenantId: "tenant-1",
    eventType: "OUTGOING_CHANNEL_MESSAGE_CREATED",
    rawPayload: {},
    signatureValid: null,
  });
  return id as string;
}

describe("createHubSpotChannelWorker", () => {
  it("sends a plain-text, phone-addressed outgoing message through Meta and marks the event processed", async () => {
    const now = new Date("2026-10-12T12:00:00Z");
    const { worker, deps, routing } = buildWorker(now);
    const contact = await deps.contacts.upsert("tenant-1", "+16505551234", "contact-1");
    const conversation = await deps.conversations.getOrCreate("tenant-1", routing.channelAccountId, contact.id);
    await deps.conversations.recordInboundOpensWindow(conversation.id, new Date("2026-10-12T11:00:00Z"));
    const eventId = await seedPendingEvent(deps);

    await worker([
      {
        data: {
          eventId,
          payload: {
            type: "OUTGOING_CHANNEL_MESSAGE_CREATED",
            message: {
              id: "msg-001",
              channelAccountId: HUBSPOT_CHANNEL_ACCOUNT_ID,
              text: "Hello from the inbox!",
              recipients: [{ deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+16505551234" } }],
            },
          },
        },
      },
    ]);

    expect(deps.metaClient.sentMessages).toHaveLength(1);
    expect(deps.messages.messages).toHaveLength(1);
    expect(deps.eventStore.hubspotEvents.find((e) => e.id === eventId)?.status).toBe("processed");
  });

  it("acknowledges a mirrored HubSpot ID without invoking Meta", async () => {
    const { deps } = buildWorker(new Date());
    const contact = await deps.contacts.upsert("tenant-1", "+16505551234", "contact-1");
    const conversation = await deps.conversations.getOrCreate("tenant-1", "channel-account-row-1", contact.id);
    await deps.conversations.recordInboundOpensWindow(conversation.id, new Date());
    const eventId = await seedPendingEvent(deps);
    const disposition = vi.fn().mockResolvedValueOnce("pending").mockResolvedValueOnce("mirrored");
    const defer = vi.fn();
    const worker = createHubSpotChannelWorker({ ...deps, mirror: { disposition, defer } });

    const data = {
      eventId, tenantId: "tenant-1",
      payload: { type: "OUTGOING_CHANNEL_MESSAGE_CREATED", message: {
        id: "mirrored", channelAccountId: HUBSPOT_CHANNEL_ACCOUNT_ID, text: "already sent",
        recipients: [{ deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+16505551234" } }],
      } },
    };
    await worker([{ data }]);
    expect(disposition).toHaveBeenCalledWith("tenant-1", HUBSPOT_CHANNEL_ACCOUNT_ID, "mirrored", "+16505551234");
    expect(defer).toHaveBeenCalledWith(data);
    expect(deps.eventStore.hubspotEvents.find(event => event.id === eventId)?.status).toBe("pending");

    await worker([{ data }]);
    expect(deps.metaClient.sentMessages).toHaveLength(0);
    expect(deps.messages.messages).toHaveLength(0);
    expect(deps.eventStore.hubspotEvents.find(event => event.id === eventId)?.status).toBe("processed");
  });

  it("marks CHANNEL_ACCOUNT_* lifecycle events as processed without acting on them", async () => {
    const { worker, deps } = buildWorker(new Date());
    const eventId = await seedPendingEvent(deps);

    await worker([{ data: { eventId, payload: { type: "CHANNEL_ACCOUNT_CREATED" } } }]);

    expect(deps.metaClient.sentMessages).toHaveLength(0);
    expect(deps.eventStore.hubspotEvents.find((e) => e.id === eventId)?.status).toBe("processed");
  });

  it("marks a message with no recipient delivery identifier as processed without acting on it", async () => {
    const { worker, deps } = buildWorker(new Date());
    const eventId = await seedPendingEvent(deps);

    await worker([
      {
        data: {
          eventId,
          payload: {
            type: "OUTGOING_CHANNEL_MESSAGE_CREATED",
            message: { id: "msg-002", channelAccountId: HUBSPOT_CHANNEL_ACCOUNT_ID, text: "Hi", recipients: [] },
          },
        },
      },
    ]);

    expect(deps.metaClient.sentMessages).toHaveLength(0);
    expect(deps.eventStore.hubspotEvents.find((e) => e.id === eventId)?.status).toBe("processed");
  });

  it("marks the event as error (and still throws) when processing the job fails", async () => {
    const { worker, deps } = buildWorker(new Date());
    const eventId = await seedPendingEvent(deps);
    // No routing registered for this channel account -> processOutboundTextMessage returns
    // "skipped" normally (not a throw), so to exercise the error path we point at a channel
    // account whose routing lookup itself throws.
    deps.channelRouting.findByHubSpotChannelAccountId = async () => {
      throw new Error("boom");
    };

    await expect(
      worker([
        {
          data: {
            eventId,
            payload: {
              type: "OUTGOING_CHANNEL_MESSAGE_CREATED",
              message: {
                id: "msg-003",
                channelAccountId: HUBSPOT_CHANNEL_ACCOUNT_ID,
                text: "Hi",
                recipients: [{ deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+16505551234" } }],
              },
            },
          },
        },
      ]),
    ).rejects.toThrow();

    const event = deps.eventStore.hubspotEvents.find((e) => e.id === eventId);
    expect(event?.status).toBe("error");
    expect(event?.error).toContain("boom");
  });
});
