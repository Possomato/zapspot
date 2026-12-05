import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MetaConnectionRevokedError } from "../../src/ports/meta-client.js";
import { RealMetaClient } from "../../src/adapters/meta/real-meta-client.js";

const API_VERSION = "v26.0";
const ACCESS_TOKEN = "test-meta-access-token";

describe("RealMetaClient (against a local fake Graph API server)", () => {
  let server: FastifyInstance;

  beforeEach(() => {
    // Routes must be registered before `listen()` (Fastify refuses `.get`/`.post` on an
    // already-started instance) — each test registers its own routes, then calls
    // `startAndBuildClient()` once it's done.
    server = Fastify();
  });

  afterEach(async () => {
    await server.close();
  });

  async function startAndBuildClient(onAuthorizationFailure?: (phone: string) => Promise<void>): Promise<RealMetaClient> {
    const baseUrl = await server.listen({ port: 0, host: "127.0.0.1" });
    return new RealMetaClient({ baseUrl, apiVersion: API_VERSION, accessToken: ACCESS_TOKEN, onAuthorizationFailure });
  }

  it("sends the exact request shape the Cloud API documents and parses the wamid from the response", async () => {
    let capturedAuth: string | undefined;
    let capturedBody: unknown;

    server.post(`/${API_VERSION}/:phoneNumberId/messages`, async (request, reply) => {
      capturedAuth = request.headers.authorization;
      capturedBody = request.body;
      reply.send({
        messaging_product: "whatsapp",
        contacts: [{ input: "+16505551234", wa_id: "16505551234" }],
        messages: [{ id: "wamid.HBgLMTY1MDU1NTEyMzQ" }],
      });
    });

    const client = await startAndBuildClient();
    const result = await client.sendTextMessage({
      phoneNumberId: "106540352242922",
      to: "+16505551234",
      body: "Does it come in another color?",
    });

    expect(result).toEqual({ wamid: "wamid.HBgLMTY1MDU1NTEyMzQ" });
    expect(capturedAuth).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(capturedBody).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "+16505551234",
      type: "text",
      text: { body: "Does it come in another color?" },
    });
  });

  it("throws with the status and Meta's error message when the send fails, never the token", async () => {
    server.post(`/${API_VERSION}/:phoneNumberId/messages`, async (_request, reply) => {
      reply.code(401).send({ error: { message: "Invalid OAuth access token", type: "OAuthException", code: 190 } });
    });

    const client = await startAndBuildClient();
    await expect(
      client.sendTextMessage({ phoneNumberId: "106540352242922", to: "+16505551234", body: "Hi" }),
    ).rejects.toThrow(/401.*Invalid OAuth access token/);
  });

  it("invalidates the specific sending connection on 401", async () => {
    server.post(`/${API_VERSION}/123/messages`, async (_request, reply) =>
      reply.code(401).send({ error: { message: "upstream response" } }));
    const invalidate = vi.fn(async () => {});
    const client = await startAndBuildClient(invalidate);
    await expect(client.sendTextMessage({ phoneNumberId: "123", to: "+16505551234", body: "fixture" }))
      .rejects.toBeInstanceOf(MetaConnectionRevokedError);
    expect(invalidate).toHaveBeenCalledWith("123");
  });

  it("uploads a multipart file and sends all three media kinds by ID", async () => {
    server.addContentTypeParser(/^multipart\/form-data/, { parseAs: "buffer" }, (_request, body, done) => done(null, body));
    server.post(`/${API_VERSION}/123/media`, async (request) => {
      expect(request.headers.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
      expect(String(request.body)).toContain('filename="fixture.pdf"');
      expect(String(request.body)).toContain("application/pdf");
      expect(String(request.body)).toContain("fixture bytes");
      expect(String(request.body)).toContain('name="messaging_product"');
      return { id: "media-123" };
    });
    const sent: unknown[] = [];
    server.post(`/${API_VERSION}/123/messages`, async (request) => {
      sent.push(request.body);
      return { messages: [{ id: "wamid.synthetic" }] };
    });
    const client = await startAndBuildClient();
    const mediaId = await client.uploadMedia({
      phoneNumberId: "123",
      file: new Blob(["fixture bytes"], { type: "application/pdf" }),
      filename: "fixture.pdf",
    });
    expect(mediaId).toBe("media-123");
    const common = { phoneNumberId: "123", to: "+16505551234", mediaId };
    expect(await client.sendMediaMessage({ ...common, type: "audio" })).toEqual({ wamid: "wamid.synthetic" });
    await client.sendMediaMessage({ ...common, type: "audio", voice: true });
    await client.sendMediaMessage({ ...common, type: "image", caption: "Foto" });
    await client.sendMediaMessage({ ...common, type: "document", filename: "fixture.pdf", caption: "Arquivo" });
    expect(sent).toEqual([
      expect.objectContaining({ type: "audio", audio: { id: mediaId } }),
      expect.objectContaining({ type: "audio", audio: { id: mediaId, voice: true } }),
      expect.objectContaining({ type: "image", image: { id: mediaId, caption: "Foto" } }),
      expect.objectContaining({ type: "document", document: { id: mediaId, filename: "fixture.pdf", caption: "Arquivo" } }),
    ]);
  });

  it("treats an accepted media send without a message ID as unconfirmed", async () => {
    server.post(`/${API_VERSION}/123/messages`, async () => ({ messages: [] }));
    const client = await startAndBuildClient();
    await expect(client.sendMediaMessage({
      phoneNumberId: "123", to: "+16505551234", type: "audio", mediaId: "media-123",
    })).rejects.toThrow("missing message ID");
  });

  it("downloads only from the allowed origin and enforces the limit while reading", async () => {
    server.get(`/${API_VERSION}/media-123`, async (request) => {
      expect(request.query).toEqual({ phone_number_id: "123" });
      return { url: `${server.listeningOrigin}/media-bytes` };
    });
    server.get(`/${API_VERSION}/other-media`, async () => ({ url: "https://example.invalid/file" }));
    server.get("/media-bytes", async (request, reply) => {
      expect(request.headers.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
      return reply.send(Buffer.from("fixture"));
    });
    const client = await startAndBuildClient();
    await expect(client.downloadMedia("123", "media-123", 7)).resolves.toEqual(Buffer.from("fixture"));
    await expect(client.downloadMedia("123", "media-123", 6)).rejects.toThrow("download limit");
    await expect(client.downloadMedia("123", "other-media", 7)).rejects.toThrow("not allowed");
  });

  it("fetches a phone number's details and maps snake_case fields to camelCase", async () => {
    server.get(`/${API_VERSION}/:phoneNumberId`, async (request, reply) => {
      expect(request.headers.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
      reply.send({
        id: "106540352242922",
        display_phone_number: "+1 650-555-1234",
        verified_name: "ZapSpot Test",
        quality_rating: "GREEN",
      });
    });

    const client = await startAndBuildClient();
    const result = await client.getPhoneNumber("106540352242922");

    expect(result).toEqual({
      id: "106540352242922",
      displayPhoneNumber: "+1 650-555-1234",
      verifiedName: "ZapSpot Test",
      qualityRating: "GREEN",
    });
  });
});
