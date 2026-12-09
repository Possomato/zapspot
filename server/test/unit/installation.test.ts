import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { buildInstallation } from "../../src/adapters/hubspot/installation.js";
import type { Env } from "../../src/config/env.js";

const config = {
  NODE_ENV: "development", HUBSPOT_CLIENT_MODE: "real", HUBSPOT_APP_ID: "1234",
  HUBSPOT_PORTAL_ID: "5678", PUBLIC_BASE_URL: "https://zapspot.example.com",
  HUBSPOT_OAUTH_REDIRECT_URI: "http://localhost:3104/oauth/callback",
  HUBSPOT_CLIENT_ID: "fixture-id", HUBSPOT_CLIENT_SECRET: "fixture-secret",
} as Env;
const unusedPool = {} as Pool;

describe("installation callback configuration", () => {
  it("allows loopback HTTP for tests and public HTTPS for production", () => {
    expect(buildInstallation(config, unusedPool).portalId).toBe("5678");
    expect(buildInstallation({ ...config, NODE_ENV: "production",
      HUBSPOT_OAUTH_REDIRECT_URI: "https://zapspot.example.com/oauth/callback" }, unusedPool).portalId).toBe("5678");
  });

  it("rejects loopback HTTP in production", () => {
    expect(() => buildInstallation({ ...config, NODE_ENV: "production" }, unusedPool)).toThrow();
  });

  it.each([
    "https://other.example.com/oauth/callback", "http://example.com:3104/oauth/callback",
    "http://localhost:3104/wrong", "http://localhost:3104/oauth/callback?code=x",
    "https://user:secret@zapspot.example.com/oauth/callback",
  ])("rejects a callback outside the configured installation: %s", redirect => {
    expect(() => buildInstallation({ ...config, HUBSPOT_OAUTH_REDIRECT_URI: redirect }, unusedPool)).toThrow();
  });
});
