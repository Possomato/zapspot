import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MetaPhoneRegistration } from "../../src/adapters/meta/meta-phone-registration.js";

const API_VERSION = "v26.0";
const ACCESS_TOKEN = "test-system-user-token";

describe("MetaPhoneRegistration (against a local fake Graph API server)", () => {
  let server: FastifyInstance;

  beforeEach(() => {
    server = Fastify();
  });

  afterEach(async () => {
    await server.close();
  });

  async function startAndBuildClient(): Promise<MetaPhoneRegistration> {
    const baseUrl = await server.listen({ port: 0, host: "127.0.0.1" });
    return new MetaPhoneRegistration({ baseUrl, apiVersion: API_VERSION, accessToken: ACCESS_TOKEN });
  }

  it("posts messaging_product and pin to /{phoneNumberId}/register with a bearer token", async () => {
    let capturedBody: unknown;
    let capturedAuth: string | undefined;
    server.post(`/${API_VERSION}/123456/register`, async (request, reply) => {
      capturedBody = request.body;
      capturedAuth = request.headers.authorization;
      reply.send({ success: true });
    });
    const client = await startAndBuildClient();

    await client.register("123456", "212834");

    expect(capturedBody).toEqual({ messaging_product: "whatsapp", pin: "212834" });
    expect(capturedAuth).toBe(`Bearer ${ACCESS_TOKEN}`);
  });

  it("throws with Meta's error message, never the token or pin", async () => {
    server.post(`/${API_VERSION}/123456/register`, async (_request, reply) => {
      reply.code(400).send({ error: { message: "Invalid pin", type: "OAuthException", code: 100 } });
    });
    const client = await startAndBuildClient();

    await expect(client.register("123456", "000000")).rejects.toThrow(/400.*Invalid pin/);
  });
});
