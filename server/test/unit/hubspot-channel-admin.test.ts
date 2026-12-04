import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HubSpotChannelAdmin } from "../../src/adapters/hubspot/hubspot-channel-admin.js";
import type { HubSpotTokenStore } from "../../src/ports/hubspot-token-store.js";

const API_VERSION = "2026-09";
const DEVELOPER_API_KEY = "test-developer-api-key";
const APP_ID = "test-app-id";
const ACCESS_TOKEN = "test-oauth-access-token";

function fakeTokenStore(): HubSpotTokenStore {
  return { getValidAccessToken: async () => ACCESS_TOKEN };
}

describe("HubSpotChannelAdmin (against a local fake HubSpot API server)", () => {
  let server: FastifyInstance;

  beforeEach(() => {
    server = Fastify();
  });

  afterEach(async () => {
    await server.close();
  });

  async function startAndBuildAdmin(): Promise<HubSpotChannelAdmin> {
    const baseUrl = await server.listen({ port: 0, host: "127.0.0.1" });
    return new HubSpotChannelAdmin({
      baseUrl,
      customChannelsApiVersion: API_VERSION,
      developerApiKey: DEVELOPER_API_KEY,
      appId: APP_ID,
      tokenStore: fakeTokenStore(),
    });
  }

  it("registers a channel with hapikey+appId as query params and NO Authorization header", async () => {
    let capturedQuery: unknown;
    let capturedAuth: string | undefined;
    let capturedBody: unknown;
    server.post(`/conversations/custom-channels/${API_VERSION}`, async (request, reply) => {
      capturedQuery = request.query;
      capturedAuth = request.headers.authorization;
      capturedBody = request.body;
      reply.send({ id: "channel-abc" });
    });
    const admin = await startAndBuildAdmin();

    const result = await admin.registerChannel({
      name: "ZapSpot WhatsApp",
      webhookUrl: "https://zapspot.example.com/webhooks/hubspot-channel/secret",
      capabilities: { deliveryIdentifierTypes: ["HS_PHONE_NUMBER"], threadingModel: "DELIVERY_IDENTIFIER" },
    });

    expect(result).toEqual({ channelId: "channel-abc" });
    expect(capturedQuery).toEqual({ hapikey: DEVELOPER_API_KEY, appId: APP_ID });
    expect(capturedAuth).toBeUndefined();
    expect(capturedBody).toEqual({
      name: "ZapSpot WhatsApp",
      webhookUrl: "https://zapspot.example.com/webhooks/hubspot-channel/secret",
      capabilities: { deliveryIdentifierTypes: ["HS_PHONE_NUMBER"], threadingModel: "DELIVERY_IDENTIFIER" },
    });
  });

  it("throws clearly when the registration response has no 'id' (undocumented response shape)", async () => {
    server.post(`/conversations/custom-channels/${API_VERSION}`, async (_req, reply) => {
      reply.send({});
    });
    const admin = await startAndBuildAdmin();

    await expect(
      admin.registerChannel({
        name: "ZapSpot WhatsApp",
        webhookUrl: "https://zapspot.example.com/webhooks/hubspot-channel/secret",
        capabilities: { deliveryIdentifierTypes: ["HS_PHONE_NUMBER"], threadingModel: "DELIVERY_IDENTIFIER" },
      }),
    ).rejects.toThrow(/no 'id' field/);
  });

  it("connects a channel account using the OAuth Bearer token, not hapikey", async () => {
    let capturedAuth: string | undefined;
    let capturedQuery: unknown;
    let capturedBody: unknown;
    server.post(`/conversations/custom-channels/${API_VERSION}/:channelId/channel-accounts`, async (request, reply) => {
      capturedAuth = request.headers.authorization;
      capturedQuery = request.query;
      capturedBody = request.body;
      reply.send({ id: "channel-account-001" });
    });
    const admin = await startAndBuildAdmin();

    const result = await admin.connectChannelAccount("channel-abc", {
      tenantId: "tenant-1",
      inboxId: "inbox-1",
      name: "WhatsApp Test Number",
      deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+15550783881" },
    });

    expect(result).toEqual({ channelAccountId: "channel-account-001" });
    expect(capturedAuth).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(capturedQuery).toEqual({});
    expect(capturedBody).toEqual({
      inboxId: "inbox-1",
      name: "WhatsApp Test Number",
      deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+15550783881" },
    });
  });
});
