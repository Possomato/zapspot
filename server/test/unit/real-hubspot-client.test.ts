import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RealHubSpotClient } from "../../src/adapters/hubspot/real-hubspot-client.js";
import type { HubSpotTokenStore } from "../../src/ports/hubspot-token-store.js";

const CUSTOM_CHANNELS_API_VERSION = "2026-09";
const CRM_API_VERSION = "2026-09";
const ACCESS_TOKEN = "test-hubspot-access-token";

function fakeTokenStore(): HubSpotTokenStore {
  return { getValidAccessToken: async () => ACCESS_TOKEN };
}

describe("RealHubSpotClient (against a local fake HubSpot API server)", () => {
  let server: FastifyInstance;

  beforeEach(() => {
    server = Fastify();
  });

  afterEach(async () => {
    await server.close();
  });

  async function startAndBuildClient(): Promise<RealHubSpotClient> {
    const baseUrl = await server.listen({ port: 0, host: "127.0.0.1" });
    return new RealHubSpotClient({
      baseUrl,
      customChannelsApiVersion: CUSTOM_CHANNELS_API_VERSION,
      crmApiVersion: CRM_API_VERSION,
      conversationsApiVersion: CUSTOM_CHANNELS_API_VERSION,
      tokenStore: fakeTokenStore(),
    });
  }

  describe("publishInboundMessage", () => {
    it("sends senders[].deliveryIdentifier, the name the real API requires (the guide's 'deliverIdentifier' is rejected)", async () => {
      let capturedAuth: string | undefined;
      let capturedBody: unknown;
      server.post(`/conversations/custom-channels/${CUSTOM_CHANNELS_API_VERSION}/:channelId/messages`, async (request, reply) => {
        capturedAuth = request.headers.authorization;
        capturedBody = request.body;
        reply.send({ id: "hs-msg-001", conversationsThreadId: "321" });
      });
      const client = await startAndBuildClient();

      const result = await client.publishInboundMessage({
        tenantId: "tenant-1",
        channelId: "channel-abc",
        channelAccountId: "account-001",
        integrationIdempotencyId: "wamid.abc123",
        text: "Does it come in another color?",
        senderDeliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+16505551234" },
        recipientDeliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+15555550100" },
      });

      expect(result).toEqual({ hubspotMessageId: "hs-msg-001", hubspotThreadId: "321" });
      expect(capturedAuth).toBe(`Bearer ${ACCESS_TOKEN}`);
      expect(capturedBody).toEqual({
        text: "Does it come in another color?",
        channelAccountId: "account-001",
        integrationIdempotencyId: "wamid.abc123",
        messageDirection: "INCOMING",
        senders: [{ deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+16505551234" }, name: undefined }],
        recipients: [{ deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+15555550100" } }],
      });
    });

    it("returns an empty hubspotMessageId instead of throwing when the undocumented response has no 'id'", async () => {
      server.post(`/conversations/custom-channels/${CUSTOM_CHANNELS_API_VERSION}/:channelId/messages`, async (_req, reply) => {
        reply.send({});
      });
      const client = await startAndBuildClient();

      const result = await client.publishInboundMessage({
        tenantId: "tenant-1",
        channelId: "channel-abc",
        channelAccountId: "account-001",
        integrationIdempotencyId: "wamid.xyz",
        text: "Hi",
        senderDeliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+16505551234" },
      });

      expect(result).toEqual({ hubspotMessageId: "" });
    });
  });

  it("lists active inboxes across pages and locates existing channel accounts by phone", async () => {
    const root = `/conversations/conversations/${CUSTOM_CHANNELS_API_VERSION}`;
    server.get(`${root}/inboxes`, async (request) => {
      expect(request.headers.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
      return (request.query as { after?: string }).after === "more"
        ? { results: [{ id: "20", name: "Outra", archived: false }] }
        : { results: [{ id: "10", name: "Comercial", archived: false }, { id: "99", name: "Arquivo", archived: true }],
          paging: { next: { after: "more" } } };
    });
    server.get(`${root}/channel-accounts`, async (request) => {
      expect(request.query).toMatchObject({ channelId: "31", archived: "false" });
      return { results: [{ id: "40", inboxId: "10", archived: false, authorized: true,
        deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+16505551234" } }] };
    });
    const client = await startAndBuildClient();
    await expect(client.listInboxes("tenant")).resolves.toEqual([{ id: "10", name: "Comercial" }, { id: "20", name: "Outra" }]);
    await expect(client.findExistingChannelAccount("tenant", "31", "+16505551234")).resolves.toMatchObject({ id: "40", inboxId: "10" });
  });

  it("creates a root folder and reuses it on a later run", async () => {
    let created = 0;
    const root = `/files/${CUSTOM_CHANNELS_API_VERSION}/folders`;
    server.get(`${root}/search`, async (request) => {
      expect(request.headers.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
      expect(request.query).toMatchObject({ name: "ZapSpot" });
      const nested = { id: "11", path: "/Other/ZapSpot", archived: false };
      return { results: created ? [nested, { id: "22", path: "/ZapSpot", archived: false }] : [nested] };
    });
    server.post(root, async (request, reply) => {
      expect(request.headers.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
      expect(request.body).toEqual({ name: "ZapSpot" });
      created++;
      return reply.code(201).send({ id: "22" });
    });
    const client = await startAndBuildClient();
    const input = { tenantId: "tenant", apiVersion: CUSTOM_CHANNELS_API_VERSION, name: "ZapSpot" };
    await expect(client.findOrCreateFolder(input)).resolves.toBe("22");
    await expect(client.findOrCreateFolder(input)).resolves.toBe("22");
    expect(created).toBe(1);
  });

  it("uploads a recording privately and publishes it as a voice attachment", async () => {
    server.addContentTypeParser(/^multipart\/form-data/, { parseAs: "string" },
      (_request, body, done) => done(null, body));
    server.post(`/files/${CUSTOM_CHANNELS_API_VERSION}/files`, async (request) => {
      expect(request.headers.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
      expect(String(request.body)).toContain('{"access":"PRIVATE"}');
      expect(String(request.body)).toContain('name="folderId"');
      expect(String(request.body)).toContain("synthetic audio");
      return { id: "1234" };
    });
    server.post(`/conversations/custom-channels/${CUSTOM_CHANNELS_API_VERSION}/:channelId/messages`, async (request) => {
      expect(request.body).toMatchObject({ messageDirection: "OUTGOING", integrationIdempotencyId: "zapspot-recording",
        attachments: [{ type: "FILE", fileId: "1234", fileUsageType: "VOICE_RECORDING" }] });
      return { id: "hubspot-voice" };
    });
    const client = await startAndBuildClient();
    const fileId = await client.uploadPrivateFile({
      tenantId: "tenant", apiVersion: CUSTOM_CHANNELS_API_VERSION, folderId: "123",
      name: "fixture.ogg", mimeType: "audio/ogg", bytes: Buffer.from("synthetic audio"),
    });
    await expect(client.publishOutboundText({
      tenantId: "tenant", channelId: "channel", channelAccountId: "account", messageId: "recording",
      senderPhone: "+15555550100", recipientPhone: "+16505551234", text: "", timestamp: new Date(),
      attachment: { fileId, fileUsageType: "VOICE_RECORDING" },
    })).resolves.toEqual({ id: "hubspot-voice" });
  });

  it("publishes an incoming message with a file attachment", async () => {
    server.post(`/conversations/custom-channels/${CUSTOM_CHANNELS_API_VERSION}/:channelId/messages`, async (request) => {
      expect(request.body).toMatchObject({ messageDirection: "INCOMING", text: "",
        attachments: [{ type: "FILE", fileId: "777", fileUsageType: "OTHER" }] });
      return { id: "hubspot-file" };
    });
    const client = await startAndBuildClient();
    await expect(client.publishInboundMessage({
      tenantId: "tenant", channelId: "channel", channelAccountId: "account", integrationIdempotencyId: "wamid.file",
      text: "", senderDeliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+16505551234" },
      attachment: { fileId: "777", fileUsageType: "OTHER" },
    })).resolves.toMatchObject({ hubspotMessageId: "hubspot-file" });
  });

  it("reopens only the closed, unarchived thread for the same channel account and contact", async () => {
    const path = `/conversations/conversations/${CUSTOM_CHANNELS_API_VERSION}/threads/:id`;
    let archived = false;
    const changes: unknown[] = [];
    server.get(path, async () => ({
      id: "321", status: "CLOSED", archived, originalChannelAccountId: "account-1", associatedContactId: "42",
    }));
    server.patch(path, async (request) => {
      changes.push(request.body);
      return { id: "321", status: "OPEN" };
    });
    const client = await startAndBuildClient();
    const expected = { tenantId: "tenant-1", threadId: "321", channelAccountId: "account-1", hubspotContactId: "42" };
    await client.reopenConversationThread({ ...expected, channelAccountId: "other" });
    await client.reopenConversationThread({ ...expected, hubspotContactId: "43" });
    archived = true;
    await client.reopenConversationThread(expected);
    expect(changes).toEqual([]);
    archived = false;
    await client.reopenConversationThread(expected);
    expect(changes).toEqual([{ status: "OPEN" }]);
  });

  it("publishes outbound text with a stable idempotency key, both participants and the sender actor", async () => {
    server.post(`/conversations/custom-channels/${CUSTOM_CHANNELS_API_VERSION}/channel-abc/messages`, async (request, reply) => {
      expect(request.headers.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
      expect(request.body).toEqual({
        text: "Message sent from the card",
        channelAccountId: "account-001",
        integrationIdempotencyId: "zapspot-local-message",
        messageDirection: "OUTGOING",
        integrationThreadId: null,
        timestamp: "2026-11-29T15:30:00.000Z",
        senders: [{ deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+16505551234" } }],
        recipients: [{ deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+16505559999" } }],
        senderActorId: "A-42",
      });
      reply.send({ id: "outbound-001" });
    });
    const client = await startAndBuildClient();
    await expect(client.publishOutboundText({
      tenantId: "tenant-1", channelId: "channel-abc", channelAccountId: "account-001",
      messageId: "local-message", senderPhone: "+16505551234", recipientPhone: "+16505559999",
      text: "Message sent from the card", timestamp: new Date("2026-11-29T15:30:00Z"), senderActorId: "A-42",
    })).resolves.toEqual({ id: "outbound-001" });
  });

  describe("findOrCreateContactByPhone", () => {
    it("returns the existing contact when the search finds one, without calling create", async () => {
      let createCalled = false;
      server.post(`/crm/objects/${CRM_API_VERSION}/contacts/search`, async (request, reply) => {
        expect(request.body).toEqual({
          filterGroups: [{ filters: [{ propertyName: "phone", operator: "EQ", value: "+16505551234" }] }],
          properties: ["phone"],
        });
        reply.send({ results: [{ id: "contact-999" }], total: 1 });
      });
      server.post(`/crm/objects/${CRM_API_VERSION}/contacts`, async (_req, reply) => {
        createCalled = true;
        reply.send({ id: "should-not-be-used" });
      });
      const client = await startAndBuildClient();

      const result = await client.findOrCreateContactByPhone("tenant-1", "+16505551234");

      expect(result).toEqual({ hubspotContactId: "contact-999", isNew: false });
      expect(createCalled).toBe(false);
    });

    it("creates a contact with the phone property when the search finds nothing", async () => {
      let capturedCreateBody: unknown;
      server.post(`/crm/objects/${CRM_API_VERSION}/contacts/search`, async (_req, reply) => {
        reply.send({ results: [], total: 0 });
      });
      server.post(`/crm/objects/${CRM_API_VERSION}/contacts`, async (request, reply) => {
        capturedCreateBody = request.body;
        reply.send({ id: "contact-new-001" });
      });
      const client = await startAndBuildClient();

      const result = await client.findOrCreateContactByPhone("tenant-1", "+16505559999");

      expect(result).toEqual({ hubspotContactId: "contact-new-001", isNew: true });
      expect(capturedCreateBody).toEqual({ properties: { phone: "+16505559999" } });
    });
  });
});
