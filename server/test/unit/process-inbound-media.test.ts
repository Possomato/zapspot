import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createInboundMediaProcessor } from "../../src/application/process-inbound-media.js";
import type { InboundMediaStore, PendingInboxMedia } from "../../src/application/process-inbound-media.js";
import { InMemoryChannelRoutingDirectory } from "../../src/adapters/db/in-memory-channel-routing-directory.js";
import { InMemoryContactRepository } from "../../src/adapters/db/in-memory-contact-repository.js";
import { InMemoryConversationRepository } from "../../src/adapters/db/in-memory-conversation-repository.js";
import { InMemoryMessageRepository } from "../../src/adapters/db/in-memory-message-repository.js";
import { FakeHubSpotClient } from "../../src/adapters/hubspot/fake-hubspot-client.js";

const PHONE_NUMBER_ID = "106540352242922";
const PDF = Buffer.from("%PDF-1.4 synthetic");

class MemoryMediaStore implements InboundMediaStore {
  rows = new Map<string, PendingInboxMedia & { published?: string }>();
  async exists(_tenantId: string, wamid: string) { return this.rows.has(wamid); }
  async save(input: Parameters<InboundMediaStore["save"]>[0]) {
    this.rows.set(input.id, {
      messageId: randomUUID(), attachmentId: randomUUID(), hubspotFileId: null, mimeType: input.mimeType,
      filename: input.filename ?? null, caption: input.caption ?? null, bytes: input.bytes,
    });
  }
  async pendingInbox(_tenantId: string, wamid: string) {
    const row = this.rows.get(wamid);
    return row && !row.published ? row : null;
  }
  async recordFileId(attachmentId: string, fileId: string) {
    for (const row of this.rows.values()) if (row.attachmentId === attachmentId) row.hubspotFileId = fileId;
  }
  async markPublished(messageId: string, hubspotMessageId: string) {
    for (const row of this.rows.values()) if (row.messageId === messageId) row.published = hubspotMessageId;
  }
}

function setup(upload?: ReturnType<typeof vi.fn>) {
  const deps = {
    channelRouting: new InMemoryChannelRoutingDirectory([{
      tenantId: "tenant-1", channelAccountId: randomUUID(), hubspotChannelId: "channel-abc",
      hubspotChannelAccountId: "account-001", phoneNumberId: PHONE_NUMBER_ID, hubspotDeliveryPhone: "+15555550100",
    }]),
    contacts: new InMemoryContactRepository(),
    conversations: new InMemoryConversationRepository(),
    messages: new InMemoryMessageRepository(),
    hubSpotClient: new FakeHubSpotClient(),
  };
  const store = new MemoryMediaStore();
  const download = vi.fn(async () => PDF);
  const process = createInboundMediaProcessor(deps, store, download, async () => upload);
  const media = {
    id: "wamid.pdf", from: "16505551234", type: "document" as const, mediaId: "media-1",
    mimeType: "application/pdf", filename: "proposta.pdf", receivedAt: new Date(),
  };
  return { deps, store, download, process, media };
}

describe("createInboundMediaProcessor", () => {
  it("publishes received media to the Inbox as a private HubSpot file", async () => {
    const upload = vi.fn(async () => "file-1");
    const { deps, process, media } = setup(upload);
    await process(PHONE_NUMBER_ID, media);
    expect(upload).toHaveBeenCalledWith({ tenantId: "tenant-1", name: "proposta.pdf", mimeType: "application/pdf", bytes: PDF });
    expect(deps.hubSpotClient.publishedMessages).toEqual([expect.objectContaining({
      integrationIdempotencyId: "wamid.pdf", text: "",
      senderDeliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+16505551234" },
      attachment: { fileId: "file-1", fileUsageType: "OTHER" },
    })]);
  });

  it("retries only the missing steps and never publishes twice", async () => {
    const upload = vi.fn(async () => "file-1");
    const { deps, download, process, media } = setup(upload);
    const publish = vi.spyOn(deps.hubSpotClient, "publishInboundMessage").mockRejectedValueOnce(new Error("HTTP 503"));
    await expect(process(PHONE_NUMBER_ID, media)).rejects.toThrow("HTTP 503");
    await process(PHONE_NUMBER_ID, media);
    await process(PHONE_NUMBER_ID, media);
    expect(download).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(deps.hubSpotClient.publishedMessages).toHaveLength(1);
  });

  it("keeps the media in ZapSpot only when HubSpot file uploads are not configured", async () => {
    const { deps, store, process, media } = setup();
    await process(PHONE_NUMBER_ID, media);
    expect(store.rows.size).toBe(1);
    expect(deps.hubSpotClient.publishedMessages).toHaveLength(0);
  });
});
