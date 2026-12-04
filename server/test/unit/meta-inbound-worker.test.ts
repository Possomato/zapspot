import { describe, expect, it } from "vitest";
import { createMetaInboundWorker } from "../../src/workers/meta-inbound-worker.js";
import { InMemoryChannelRoutingDirectory } from "../../src/adapters/db/in-memory-channel-routing-directory.js";
import { InMemoryContactRepository } from "../../src/adapters/db/in-memory-contact-repository.js";
import { InMemoryConversationRepository } from "../../src/adapters/db/in-memory-conversation-repository.js";
import { InMemoryMessageRepository } from "../../src/adapters/db/in-memory-message-repository.js";
import { InMemoryWebhookEventStore } from "../../src/adapters/db/in-memory-webhook-event-store.js";
import { FakeHubSpotClient } from "../../src/adapters/hubspot/fake-hubspot-client.js";
import type { ChannelRouting } from "../../src/ports/channel-routing-directory.js";
import { createInboundMediaProcessor } from "../../src/application/process-inbound-media.js";

const PHONE_NUMBER_ID = "106540352242922";

function buildWorker() {
  const routing: ChannelRouting = {
    tenantId: "tenant-1",
    channelAccountId: "channel-account-row-1",
    hubspotChannelId: "channel-abc",
    hubspotChannelAccountId: "account-001",
    phoneNumberId: PHONE_NUMBER_ID,
  };
  const deps = {
    channelRouting: new InMemoryChannelRoutingDirectory([routing]),
    contacts: new InMemoryContactRepository(),
    conversations: new InMemoryConversationRepository(),
    messages: new InMemoryMessageRepository(),
    eventStore: new InMemoryWebhookEventStore(),
    hubSpotClient: new FakeHubSpotClient(),
  };
  return { worker: createMetaInboundWorker(deps), deps };
}

async function seedPendingEvent(deps: ReturnType<typeof buildWorker>["deps"], wamid: string) {
  const { id } = await deps.eventStore.saveMetaEvent({
    itemType: "message",
    wamid,
    rawPayload: {},
    signatureValid: true,
  });
  return id as string;
}

describe("createMetaInboundWorker", () => {
  it.each([
    ["image", "image/png", Buffer.from("89504e470d0a1a0a", "hex")],
    ["audio", "audio/ogg; codecs=opus", Buffer.from("OggS fixture OpusHead")],
    ["document", "application/pdf", Buffer.from("%PDF-1.4 fixture")],
  ] as const)("receives %s, opens the window and skips an already persisted attachment", async (type, mime, bytes) => {
    const { deps } = buildWorker();
    const wamid = `wamid.media-${type}`;
    const eventId = await seedPendingEvent(deps, wamid);
    let saved = 0;
    let downloaded = 0;
    const processMedia = createInboundMediaProcessor(deps, {
      exists: async () => saved > 0,
      save: async (record) => {
        expect(record).toMatchObject({ id: wamid, type, bytes, mimeType: mime.split(";")[0] });
        saved++;
      },
    }, async (tenantId, phoneNumberId, mediaId) => {
      expect([tenantId, phoneNumberId, mediaId]).toEqual(["tenant-1", PHONE_NUMBER_ID, "fixture"]);
      downloaded++;
      return bytes;
    });
    const worker = createMetaInboundWorker({ ...deps, processMedia });
    const job = {
      data: {
        eventId, itemType: "message" as const, metadata: { phone_number_id: PHONE_NUMBER_ID },
        message: {
          id: wamid, from: "16505551234", type, timestamp: "1700000000",
          [type]: { id: "fixture", mime_type: mime },
        },
      },
    };
    await worker([job, job]);
    expect([saved, downloaded]).toEqual([1, 1]);
    expect(deps.conversations.conversations[0]?.windowOpenUntil?.toISOString()).toBe("2023-11-15T22:13:20.000Z");
    expect(deps.eventStore.metaEvents.find((event) => event.id === eventId)?.status).toBe("processed");
  });

  it("processes a text message job end to end and marks the event processed", async () => {
    const { worker, deps } = buildWorker();
    const eventId = await seedPendingEvent(deps, "wamid.abc");

    await worker([
      {
        data: {
          eventId,
          itemType: "message",
          metadata: { phone_number_id: PHONE_NUMBER_ID },
          message: { id: "wamid.abc", from: "16505551234", type: "text", text: { body: "Hello" }, timestamp: "1760284186" },
        },
      },
    ]);

    expect(deps.messages.messages).toHaveLength(1);
    expect(deps.hubSpotClient.publishedMessages).toHaveLength(1);
    expect(deps.eventStore.metaEvents.find((e) => e.id === eventId)?.status).toBe("processed");
  });

  it("opens the 24h window using Meta's own message timestamp, not wall-clock time", async () => {
    const { worker, deps } = buildWorker();
    const eventId = await seedPendingEvent(deps, "wamid.ts");

    await worker([
      {
        data: {
          eventId,
          itemType: "message",
          metadata: { phone_number_id: PHONE_NUMBER_ID },
          // 1700000000 -> 2023-11-14T22:13:20.000Z
          message: { id: "wamid.ts", from: "16505551234", type: "text", text: { body: "Hi" }, timestamp: "1700000000" },
        },
      },
    ]);

    const conversation = deps.conversations.conversations[0];
    expect(conversation?.windowOpenUntil?.toISOString()).toBe("2023-11-15T22:13:20.000Z");
  });

  it("ignores status jobs and marks them processed (deferred to a later phase)", async () => {
    const { worker, deps } = buildWorker();
    const eventId = await seedPendingEvent(deps, "wamid.status");

    await worker([{ data: { eventId, itemType: "status" } }]);

    expect(deps.messages.messages).toHaveLength(0);
    expect(deps.eventStore.metaEvents.find((e) => e.id === eventId)?.status).toBe("processed");
  });

  it("ignores non-text message jobs and marks them processed (media is a later phase)", async () => {
    const { worker, deps } = buildWorker();
    const eventId = await seedPendingEvent(deps, "wamid.img");

    await worker([
      {
        data: {
          eventId,
          itemType: "message",
          metadata: { phone_number_id: PHONE_NUMBER_ID },
          message: { id: "wamid.img", from: "16505551234", type: "image" },
        },
      },
    ]);

    expect(deps.messages.messages).toHaveLength(0);
    expect(deps.eventStore.metaEvents.find((e) => e.id === eventId)?.status).toBe("processed");
  });

  it("processes every job in the batch, not just the first", async () => {
    const { worker, deps } = buildWorker();
    const eventIdOne = await seedPendingEvent(deps, "wamid.one");
    const eventIdTwo = await seedPendingEvent(deps, "wamid.two");

    await worker([
      {
        data: {
          eventId: eventIdOne,
          itemType: "message",
          metadata: { phone_number_id: PHONE_NUMBER_ID },
          message: { id: "wamid.one", from: "16505551234", type: "text", text: { body: "One" } },
        },
      },
      {
        data: {
          eventId: eventIdTwo,
          itemType: "message",
          metadata: { phone_number_id: PHONE_NUMBER_ID },
          message: { id: "wamid.two", from: "16505551234", type: "text", text: { body: "Two" } },
        },
      },
    ]);

    expect(deps.messages.messages).toHaveLength(2);
  });

  it("isolates a failure to its own job: marks it error and still processes the other job in the same batch", async () => {
    const { worker, deps } = buildWorker();
    const eventIdBad = await seedPendingEvent(deps, "wamid.bad");
    const eventIdGood = await seedPendingEvent(deps, "wamid.good");
    let callCount = 0;
    const originalPublish = deps.hubSpotClient.publishInboundMessage.bind(deps.hubSpotClient);
    deps.hubSpotClient.publishInboundMessage = async (params) => {
      callCount += 1;
      if (callCount === 1) {
        throw new Error("hubspot is down");
      }
      return originalPublish(params);
    };

    await expect(
      worker([
        {
          data: {
            eventId: eventIdBad,
            itemType: "message",
            metadata: { phone_number_id: PHONE_NUMBER_ID },
            message: { id: "wamid.bad", from: "16505551234", type: "text", text: { body: "Bad" } },
          },
        },
        {
          data: {
            eventId: eventIdGood,
            itemType: "message",
            metadata: { phone_number_id: PHONE_NUMBER_ID },
            message: { id: "wamid.good", from: "16505551234", type: "text", text: { body: "Good" } },
          },
        },
      ]),
    ).rejects.toThrow();

    expect(deps.eventStore.metaEvents.find((e) => e.id === eventIdBad)?.status).toBe("error");
    expect(deps.eventStore.metaEvents.find((e) => e.id === eventIdGood)?.status).toBe("processed");
    // The "bad" job's message row was already claimed (status "queued") before the HubSpot
    // call threw — that's the claim-before-send design (item 1/2): a retry of that job later
    // would find its own claim rather than inserting a second row. "good" went all the way
    // through to "delivered".
    expect(deps.messages.messages.find((m) => m.wamid === "wamid.bad")?.status).toBe("queued");
    expect(deps.messages.messages.find((m) => m.wamid === "wamid.good")?.status).toBe("delivered");
  });
});
