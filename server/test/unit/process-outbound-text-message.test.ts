import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { processOutboundTextMessage } from "../../src/application/process-outbound-text-message.js";
import { InMemoryChannelRoutingDirectory } from "../../src/adapters/db/in-memory-channel-routing-directory.js";
import { InMemoryContactRepository } from "../../src/adapters/db/in-memory-contact-repository.js";
import { InMemoryConversationRepository } from "../../src/adapters/db/in-memory-conversation-repository.js";
import { InMemoryMessageRepository } from "../../src/adapters/db/in-memory-message-repository.js";
import { FakeHubSpotClient } from "../../src/adapters/hubspot/fake-hubspot-client.js";
import { FakeMetaClient } from "../../src/adapters/meta/fake-meta-client.js";
import type { ChannelRouting } from "../../src/ports/channel-routing-directory.js";

const HUBSPOT_CHANNEL_ACCOUNT_ID = "account-001";
const PHONE_NUMBER_ID = "106540352242922";
const RECIPIENT_PHONE = "+16505551234";

function routingFor(tenantId: string): ChannelRouting {
  return {
    tenantId,
    channelAccountId: randomUUID(),
    hubspotChannelId: "channel-abc",
    hubspotChannelAccountId: HUBSPOT_CHANNEL_ACCOUNT_ID,
    phoneNumberId: PHONE_NUMBER_ID,
  };
}

function buildDeps(routings: ChannelRouting[], now: Date) {
  const channelRouting = new InMemoryChannelRoutingDirectory(routings);
  const contacts = new InMemoryContactRepository();
  const conversations = new InMemoryConversationRepository();
  const messages = new InMemoryMessageRepository();
  const hubSpotClient = new FakeHubSpotClient();
  const metaClient = new FakeMetaClient();
  return { channelRouting, contacts, conversations, messages, hubSpotClient, metaClient, metaClientFor: async (_tenantId: string, _phoneNumberId: string) => metaClient, now: () => now };
}

describe("processOutboundTextMessage", () => {
  it("uses the Meta connection of the tenant and phone from the Inbox routing", async () => {
    const first = routingFor("tenant-a");
    const second = { ...routingFor("tenant-b"), phoneNumberId: "789" };
    const now = new Date("2026-10-12T12:00:00Z");
    const deps = buildDeps([first, second], now);
    const secondClient = new FakeMetaClient();
    deps.metaClientFor = async (tenantId, phoneNumberId) => {
      expect([tenantId, phoneNumberId]).toEqual([second.tenantId, second.phoneNumberId]);
      return secondClient;
    };
    const contact = await deps.contacts.upsert(second.tenantId, RECIPIENT_PHONE, "contact-2");
    const conversation = await deps.conversations.getOrCreate(second.tenantId, second.channelAccountId, contact.id);
    await deps.conversations.recordInboundOpensWindow(conversation.id, now);
    await processOutboundTextMessage(deps, { tenantId: second.tenantId,
      hubspotChannelAccountId: second.hubspotChannelAccountId, integrationIdempotencyId: "msg-b",
      text: "Tenant B", recipientPhoneE164: RECIPIENT_PHONE });
    expect(deps.metaClient.sentMessages).toHaveLength(0);
    expect(secondClient.sentMessages[0]).toMatchObject({ phoneNumberId: "789" });
  });

  it("sends through Meta when the 24h window is open", async () => {
    const tenantId = "tenant-1";
    const routing = routingFor(tenantId);
    const now = new Date("2026-10-12T12:00:00Z");
    const deps = buildDeps([routing], now);

    const contact = await deps.contacts.upsert(tenantId, RECIPIENT_PHONE, "contact-1");
    const conversation = await deps.conversations.getOrCreate(tenantId, routing.channelAccountId, contact.id);
    await deps.conversations.recordInboundOpensWindow(conversation.id, new Date("2026-10-12T11:00:00Z"));

    const result = await processOutboundTextMessage(deps, {
      hubspotChannelAccountId: HUBSPOT_CHANNEL_ACCOUNT_ID,
      integrationIdempotencyId: "msg-001",
      text: "Here's the color chart!",
      recipientPhoneE164: RECIPIENT_PHONE,
    });

    expect(result).toEqual({ status: "sent", messageId: expect.any(String), alreadySent: false });
    expect(deps.metaClient.sentMessages).toHaveLength(1);
    expect(deps.metaClient.sentMessages[0]).toEqual({
      phoneNumberId: PHONE_NUMBER_ID,
      to: RECIPIENT_PHONE,
      body: "Here's the color chart!",
    });
    expect(deps.messages.messages[0]?.status).toBe("sent");
  });

  it("records a failed message and does not call Meta when the window is closed", async () => {
    const tenantId = "tenant-1";
    const routing = routingFor(tenantId);
    const now = new Date("2026-10-12T12:00:00Z");
    const deps = buildDeps([routing], now);

    const contact = await deps.contacts.upsert(tenantId, RECIPIENT_PHONE, "contact-1");
    const conversation = await deps.conversations.getOrCreate(tenantId, routing.channelAccountId, contact.id);
    // Opened 30 hours ago -> already expired.
    await deps.conversations.recordInboundOpensWindow(conversation.id, new Date("2026-10-11T06:00:00Z"));

    const result = await processOutboundTextMessage(deps, {
      hubspotChannelAccountId: HUBSPOT_CHANNEL_ACCOUNT_ID,
      integrationIdempotencyId: "msg-002",
      text: "Still around?",
      recipientPhoneE164: RECIPIENT_PHONE,
    });

    expect(result).toEqual({ status: "failed", messageId: expect.any(String), reason: "window_closed" });
    expect(deps.metaClient.sentMessages).toHaveLength(0);
    expect(deps.messages.messages[0]?.status).toBe("failed");
    expect(deps.messages.messages[0]?.reason).toBe("window_closed");
  });

  it("does not call Meta again when retried after a successful send (claim already 'sent')", async () => {
    const tenantId = "tenant-1";
    const routing = routingFor(tenantId);
    const now = new Date("2026-10-12T12:00:00Z");
    const deps = buildDeps([routing], now);

    const contact = await deps.contacts.upsert(tenantId, RECIPIENT_PHONE, "contact-1");
    const conversation = await deps.conversations.getOrCreate(tenantId, routing.channelAccountId, contact.id);
    await deps.conversations.recordInboundOpensWindow(conversation.id, new Date("2026-10-12T11:00:00Z"));

    const input = {
      hubspotChannelAccountId: HUBSPOT_CHANNEL_ACCOUNT_ID,
      integrationIdempotencyId: "msg-retry-001",
      text: "Here's the color chart!",
      recipientPhoneE164: RECIPIENT_PHONE,
    };

    const first = await processOutboundTextMessage(deps, input);
    // Simulates the job being redelivered after the first attempt already committed its
    // "sent" status (e.g. the worker crashed right after marking success, before pg-boss
    // recorded completion) — this is the case the claim is meant to protect against.
    const second = await processOutboundTextMessage(deps, input);

    if (first.status !== "sent" || second.status !== "sent") {
      throw new Error("expected both calls to report sent");
    }
    expect(first.alreadySent).toBe(false);
    expect(second.alreadySent).toBe(true);
    expect(second.messageId).toBe(first.messageId);
    expect(deps.metaClient.sentMessages).toHaveLength(1);
  });

  it("treats a contact never seen inbound as closed-window (no conversation yet)", async () => {
    const tenantId = "tenant-1";
    const routing = routingFor(tenantId);
    const deps = buildDeps([routing], new Date("2026-10-12T12:00:00Z"));

    const result = await processOutboundTextMessage(deps, {
      hubspotChannelAccountId: HUBSPOT_CHANNEL_ACCOUNT_ID,
      integrationIdempotencyId: "msg-003",
      text: "Welcome!",
      recipientPhoneE164: RECIPIENT_PHONE,
    });

    expect(result.status).toBe("failed");
    expect(deps.contacts.contacts).toHaveLength(1);
    expect(deps.hubSpotClient.publishedMessages).toHaveLength(0);
  });

  it("skips when the channel account has no known routing", async () => {
    const deps = buildDeps([], new Date());

    const result = await processOutboundTextMessage(deps, {
      hubspotChannelAccountId: "unknown-account",
      integrationIdempotencyId: "msg-004",
      text: "Hello",
      recipientPhoneE164: RECIPIENT_PHONE,
    });

    expect(result).toEqual({ status: "skipped", reason: "unknown_channel_account" });
  });
});
