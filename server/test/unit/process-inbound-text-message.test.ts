import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { processInboundTextMessage } from "../../src/application/process-inbound-text-message.js";
import { InMemoryChannelRoutingDirectory } from "../../src/adapters/db/in-memory-channel-routing-directory.js";
import { InMemoryContactRepository } from "../../src/adapters/db/in-memory-contact-repository.js";
import { InMemoryConversationRepository } from "../../src/adapters/db/in-memory-conversation-repository.js";
import { InMemoryMessageRepository } from "../../src/adapters/db/in-memory-message-repository.js";
import { FakeHubSpotClient } from "../../src/adapters/hubspot/fake-hubspot-client.js";
import type { ChannelRouting } from "../../src/ports/channel-routing-directory.js";

const PHONE_NUMBER_ID = "106540352242922";

function buildDeps(routings: ChannelRouting[] = []) {
  const channelRouting = new InMemoryChannelRoutingDirectory(routings);
  const contacts = new InMemoryContactRepository();
  const conversations = new InMemoryConversationRepository();
  const messages = new InMemoryMessageRepository();
  const hubSpotClient = new FakeHubSpotClient();
  return { channelRouting, contacts, conversations, messages, hubSpotClient };
}

function routingFor(tenantId: string): ChannelRouting {
  return {
    tenantId,
    channelAccountId: randomUUID(),
    hubspotChannelId: "channel-abc",
    hubspotChannelAccountId: "account-001",
    phoneNumberId: PHONE_NUMBER_ID,
    hubspotDeliveryPhone: "+15555550100",
  };
}

describe("processInboundTextMessage", () => {
  it("creates a new contact, publishes to HubSpot and opens the 24h window", async () => {
    const tenantId = "tenant-1";
    const routing = routingFor(tenantId);
    const deps = buildDeps([routing]);
    const receivedAt = new Date("2026-10-12T10:00:00Z");

    const result = await processInboundTextMessage(deps, {
      phoneNumberId: PHONE_NUMBER_ID,
      from: "16505551234",
      wamid: "wamid.abc123",
      text: "Does it come in another color?",
      receivedAt,
    });

    expect(result).toEqual({ status: "processed", messageId: expect.any(String), alreadyProcessed: false });
    expect(deps.contacts.contacts).toHaveLength(1);
    expect(deps.contacts.contacts[0]?.phoneE164).toBe("+16505551234");
    expect(deps.hubSpotClient.publishedMessages).toHaveLength(1);
    expect(deps.hubSpotClient.publishedMessages[0]?.senderDeliveryIdentifier).toEqual({
      type: "HS_PHONE_NUMBER",
      value: "+16505551234",
    });
    expect(deps.hubSpotClient.publishedMessages[0]?.recipientDeliveryIdentifier).toEqual({
      type: "HS_PHONE_NUMBER",
      value: "+15555550100",
    });
    expect(deps.messages.messages).toHaveLength(1);
    expect(deps.messages.messages[0]?.direction).toBe("inbound");

    const conversation = deps.conversations.conversations[0];
    expect(conversation?.windowOpenUntil?.toISOString()).toBe("2026-10-13T10:00:00.000Z");
  });

  it("reuses an existing contact instead of creating a duplicate", async () => {
    const tenantId = "tenant-1";
    const routing = routingFor(tenantId);
    const deps = buildDeps([routing]);

    await processInboundTextMessage(deps, {
      phoneNumberId: PHONE_NUMBER_ID,
      from: "16505551234",
      wamid: "wamid.first",
      text: "Hi",
      receivedAt: new Date(),
    });
    await processInboundTextMessage(deps, {
      phoneNumberId: PHONE_NUMBER_ID,
      from: "16505551234",
      wamid: "wamid.second",
      text: "Still there?",
      receivedAt: new Date(),
    });

    expect(deps.contacts.contacts).toHaveLength(1);
    expect(deps.messages.messages).toHaveLength(2);
  });

  it("matches an existing Brazilian contact saved without the 9th digit", async () => {
    const tenantId = "tenant-1";
    const routing = routingFor(tenantId);
    const deps = buildDeps([routing]);
    // Pre-existing contact saved the old way, without the 9th digit.
    await deps.contacts.upsert(tenantId, "+551199998888", "contact-legacy");

    const result = await processInboundTextMessage(deps, {
      phoneNumberId: PHONE_NUMBER_ID,
      from: "5511999998888", // Meta sends the modern 9-digit form
      wamid: "wamid.br",
      text: "Oi",
      receivedAt: new Date(),
    });

    expect(result.status).toBe("processed");
    expect(deps.contacts.contacts).toHaveLength(1);
    expect(deps.hubSpotClient.publishedMessages[0]?.senderDeliveryIdentifier.value).toBe("+551199998888");
  });

  it("reopens the last confirmed thread before publishing fresh text and ignores stale replays", async () => {
    const routing = routingFor("tenant-1");
    const deps = buildDeps([routing]);
    const reopenThread = vi.fn(async () => {});
    const publish = vi.spyOn(deps.hubSpotClient, "publishInboundMessage").mockResolvedValue({
      hubspotMessageId: "hs-message", hubspotThreadId: "321",
    });
    const now = Date.now();
    const input = { phoneNumberId: PHONE_NUMBER_ID, from: "16505551234", text: "Olá" };

    await processInboundTextMessage({ ...deps, reopenThread }, {
      ...input, wamid: "wamid.initial", receivedAt: new Date(now - 2000),
    });
    expect(deps.conversations.conversations[0]?.hubspotThreadId).toBe("321");
    expect(reopenThread).not.toHaveBeenCalled();

    const fresh = { ...input, wamid: "wamid.fresh", receivedAt: new Date(now - 1000) };
    await processInboundTextMessage({ ...deps, reopenThread }, fresh);
    expect(reopenThread).toHaveBeenCalledWith({
      tenantId: routing.tenantId, threadId: "321",
      hubspotContactId: deps.contacts.contacts[0]?.hubspotContactId,
      channelAccountId: routing.hubspotChannelAccountId,
    });
    expect(reopenThread.mock.invocationCallOrder[0]).toBeLessThan(publish.mock.invocationCallOrder[1]!);

    await processInboundTextMessage({ ...deps, reopenThread }, fresh);
    publish.mockResolvedValueOnce({ hubspotMessageId: "hs-older", hubspotThreadId: "654" });
    await processInboundTextMessage({ ...deps, reopenThread }, {
      ...input, wamid: "wamid.delayed", receivedAt: new Date(now - 3000),
    });
    expect(reopenThread).toHaveBeenCalledTimes(1);
    expect(deps.conversations.conversations[0]?.hubspotThreadId).toBe("321");
  });

  it("does not publish to HubSpot twice for a redelivered wamid (claim already delivered)", async () => {
    const tenantId = "tenant-1";
    const routing = routingFor(tenantId);
    const deps = buildDeps([routing]);
    const input = {
      phoneNumberId: PHONE_NUMBER_ID,
      from: "16505551234",
      wamid: "wamid.redelivered",
      text: "Hello",
      receivedAt: new Date(),
    };

    const first = await processInboundTextMessage(deps, input);
    const second = await processInboundTextMessage(deps, input);

    if (first.status !== "processed" || second.status !== "processed") {
      throw new Error("expected both calls to be processed");
    }
    expect(first.alreadyProcessed).toBe(false);
    expect(second.alreadyProcessed).toBe(true);
    expect(second.messageId).toBe(first.messageId);
    expect(deps.hubSpotClient.publishedMessages).toHaveLength(1);
    expect(deps.messages.messages).toHaveLength(1);
  });

  it("still opens the window on retry when the message was already delivered (crash between deliver and window-open)", async () => {
    const tenantId = "tenant-1";
    const routing = routingFor(tenantId);
    const deps = buildDeps([routing]);
    const wamid = "wamid.crash-before-window";
    const receivedAt = new Date("2026-10-12T10:00:00Z");

    // Simulates a prior attempt that published to HubSpot and marked the claim "delivered",
    // then crashed before the conversation window was ever opened — contacts_map and messages
    // reflect success, but conversations.windowOpenUntil is still null.
    const contact = await deps.contacts.upsert(tenantId, "+16505551234", "contact-1");
    const priorClaim = await deps.messages.claimInbound({
      tenantId,
      channelAccountId: routing.channelAccountId,
      contactId: contact.id,
      wamid,
      text: "Hello",
    });
    await deps.messages.markInboundDelivered(priorClaim.id, "hs-msg-prior");

    const result = await processInboundTextMessage(deps, {
      phoneNumberId: PHONE_NUMBER_ID,
      from: "16505551234",
      wamid,
      text: "Hello",
      receivedAt,
    });

    expect(result).toEqual({ status: "processed", messageId: priorClaim.id, alreadyProcessed: true });
    // Must not republish — the claim was already "delivered".
    expect(deps.hubSpotClient.publishedMessages).toHaveLength(0);
    const conversation = deps.conversations.conversations.find((c) => c.contactId === contact.id);
    expect(conversation?.windowOpenUntil?.toISOString()).toBe("2026-10-13T10:00:00.000Z");
  });

  it("does not move the window backward when an older message is processed after a newer one (out of order)", async () => {
    const tenantId = "tenant-1";
    const routing = routingFor(tenantId);
    const deps = buildDeps([routing]);
    const newerAt = new Date("2026-10-12T20:00:00Z");
    const olderAt = new Date("2026-10-12T08:00:00Z");

    await processInboundTextMessage(deps, {
      phoneNumberId: PHONE_NUMBER_ID,
      from: "16505551234",
      wamid: "wamid.newer",
      text: "This one arrived first",
      receivedAt: newerAt,
    });
    await processInboundTextMessage(deps, {
      phoneNumberId: PHONE_NUMBER_ID,
      from: "16505551234",
      wamid: "wamid.older",
      text: "This one was sent earlier but processed late",
      receivedAt: olderAt,
    });

    const conversation = deps.conversations.conversations[0];
    expect(conversation?.windowOpenUntil?.toISOString()).toBe(
      new Date(newerAt.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    );
  });

  it("creates a single contact when two messages from the same number are processed concurrently", async () => {
    const tenantId = "tenant-1";
    const routing = routingFor(tenantId);
    const deps = buildDeps([routing]);

    await Promise.all([
      processInboundTextMessage(deps, {
        phoneNumberId: PHONE_NUMBER_ID,
        from: "16505551234",
        wamid: "wamid.concurrent.a",
        text: "First",
        receivedAt: new Date(),
      }),
      processInboundTextMessage(deps, {
        phoneNumberId: PHONE_NUMBER_ID,
        from: "16505551234",
        wamid: "wamid.concurrent.b",
        text: "Second",
        receivedAt: new Date(),
      }),
    ]);

    expect(deps.contacts.contacts).toHaveLength(1);
    expect(deps.messages.messages).toHaveLength(2);
  });

  it("skips processing when the phone_number_id has no known routing", async () => {
    const deps = buildDeps([]);

    const result = await processInboundTextMessage(deps, {
      phoneNumberId: "unknown-phone-number-id",
      from: "16505551234",
      wamid: "wamid.abc123",
      text: "Hello?",
      receivedAt: new Date(),
    });

    expect(result).toEqual({ status: "skipped", reason: "unknown_phone_number_id" });
    expect(deps.messages.messages).toHaveLength(0);
  });
});
