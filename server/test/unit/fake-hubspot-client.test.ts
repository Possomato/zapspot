import { describe, expect, it } from "vitest";
import { FakeHubSpotClient } from "../../src/adapters/hubspot/fake-hubspot-client.js";

describe("FakeHubSpotClient", () => {
  it("records published messages and returns a fake message id", async () => {
    const client = new FakeHubSpotClient();

    const result = await client.publishInboundMessage({
      tenantId: "tenant-1",
      channelId: "channel-abc",
      channelAccountId: "account-001",
      integrationIdempotencyId: "wamid.abc123",
      text: "Does it come in another color?",
      senderDeliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+16505551234" },
    });

    expect(result.hubspotMessageId).toMatch(/^hs-fake-/);
    expect(client.publishedMessages).toHaveLength(1);
    expect(client.publishedMessages[0]?.text).toBe("Does it come in another color?");
  });
});
