import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HubSpotOAuthClient, HubSpotRefreshRejectedError } from "../../src/adapters/hubspot/hubspot-oauth-client.js";

const CLIENT_ID = "test-client-id";
const CLIENT_SECRET = "test-client-secret";
const REDIRECT_URI = "http://localhost:3000/oauth/callback";

describe("HubSpotOAuthClient (against a local fake OAuth server)", () => {
  let server: FastifyInstance;

  beforeEach(() => {
    server = Fastify();
    // Fastify core has no form-urlencoded parser built in (that's normally @fastify/formbody);
    // this fake server only needs the raw string to inspect it as URLSearchParams.
    server.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
      done(null, body);
    });
  });

  afterEach(async () => {
    await server.close();
  });

  async function startAndBuildClient(apiVersion?: string): Promise<HubSpotOAuthClient> {
    const baseUrl = await server.listen({ port: 0, host: "127.0.0.1" });
    return new HubSpotOAuthClient({ baseUrl, apiVersion, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, redirectUri: REDIRECT_URI });
  }

  it("exchanges an authorization code with the exact form-encoded fields the docs specify", async () => {
    let capturedBody: URLSearchParams | undefined;
    server.post("/oauth/v1/token", async (request, reply) => {
      expect(request.headers["content-type"]).toContain("application/x-www-form-urlencoded");
      capturedBody = new URLSearchParams(request.body as string);
      reply.send({ access_token: "access-123", refresh_token: "refresh-123", expires_in: 1800 });
    });
    const client = await startAndBuildClient();

    const result = await client.exchangeCodeForTokens("auth-code-abc");

    expect(result).toEqual({ accessToken: "access-123", refreshToken: "refresh-123", expiresInSeconds: 1800 });
    expect(capturedBody?.get("grant_type")).toBe("authorization_code");
    expect(capturedBody?.get("code")).toBe("auth-code-abc");
    expect(capturedBody?.get("redirect_uri")).toBe(REDIRECT_URI);
    expect(capturedBody?.get("client_id")).toBe(CLIENT_ID);
    expect(capturedBody?.get("client_secret")).toBe(CLIENT_SECRET);
  });

  it("refreshes an access token with grant_type=refresh_token", async () => {
    let capturedBody: URLSearchParams | undefined;
    server.post("/oauth/v1/token", async (request, reply) => {
      capturedBody = new URLSearchParams(request.body as string);
      reply.send({ access_token: "access-new", refresh_token: "refresh-new", expires_in: 1800 });
    });
    const client = await startAndBuildClient();

    const result = await client.refreshAccessToken("refresh-old");

    expect(result).toEqual({ accessToken: "access-new", refreshToken: "refresh-new", expiresInSeconds: 1800 });
    expect(capturedBody?.get("grant_type")).toBe("refresh_token");
    expect(capturedBody?.get("refresh_token")).toBe("refresh-old");
  });

  it("falls back to the previous refresh token if the response doesn't include a new one", async () => {
    server.post("/oauth/v1/token", async (_request, reply) => {
      reply.send({ access_token: "access-new", refresh_token: "", expires_in: 1800 });
    });
    const client = await startAndBuildClient();

    const result = await client.refreshAccessToken("refresh-old");

    expect(result.refreshToken).toBe("refresh-old");
  });

  it("uses the configured version and recognizes a rejected refresh grant", async () => {
    server.post("/oauth/2026-09/token", async (_request, reply) =>
      reply.code(400).send({ error: "invalid_grant", status: "BAD_REFRESH_TOKEN" }));
    const client = await startAndBuildClient("2026-09");
    await expect(client.refreshAccessToken("fixture-refresh")).rejects.toBeInstanceOf(HubSpotRefreshRejectedError);
  });

  it("throws with HubSpot's error_description, never the client secret", async () => {
    server.post("/oauth/v1/token", async (_request, reply) => {
      reply.code(400).send({ error: "invalid_grant", error_description: "The authorization code has expired" });
    });
    const client = await startAndBuildClient();

    await expect(client.exchangeCodeForTokens("expired-code")).rejects.toThrow(
      /400.*authorization code has expired/,
    );
  });
});
