import { describe, expect, it } from "vitest";
import { loadEnv } from "../../src/config/env.js";

const VALID_ENV = {
  DATABASE_URL: "postgres://localhost/zapspot",
  ENCRYPTION_KEY: "dummy-key",
  PUBLIC_BASE_URL: "https://zapspot.example.com",
  META_GRAPH_API_VERSION: "v26.0",
  HUBSPOT_CUSTOM_CHANNELS_API_VERSION: "2026-09",
  HUBSPOT_AUTOMATION_API_VERSION: "2026-09",
  HUBSPOT_FILES_API_VERSION: "v3",
  HUBSPOT_CRM_API_VERSION: "2026-09",
  META_APP_SECRET: "secret",
  META_WEBHOOK_VERIFY_TOKEN: "verify-token",
  HUBSPOT_CLIENT_ID: "client-id",
  HUBSPOT_CLIENT_SECRET: "client-secret",
  HUBSPOT_OAUTH_REDIRECT_URI: "http://localhost:3000/oauth/callback",
  HUBSPOT_CHANNEL_WEBHOOK_SECRET: "app-webhook-secret",
};

describe("loadEnv", () => {
  it("parses a complete, valid environment", () => {
    const env = loadEnv(VALID_ENV);
    expect(env.META_GRAPH_API_VERSION).toBe("v26.0");
    expect(env.HUBSPOT_CHANNEL_SIGNATURE_VALIDATION_ENABLED).toBe(false);
    expect(env.PORT).toBe(3000);
  });

  it("throws when a required variable is missing", () => {
    const { DATABASE_URL, ...incomplete } = VALID_ENV;
    expect(() => loadEnv(incomplete)).toThrow(/DATABASE_URL/);
  });

  it("defaults both client modes to 'fake' when unset — never silently real", () => {
    const env = loadEnv(VALID_ENV);
    expect(env.META_CLIENT_MODE).toBe("fake");
    expect(env.HUBSPOT_CLIENT_MODE).toBe("fake");
  });

  it("accepts an explicit wildcard for site OAuth portals", () => {
    expect(loadEnv({ ...VALID_ENV, HUBSPOT_SITE_ALLOWED_PORTALS: "*" }).HUBSPOT_SITE_ALLOWED_PORTALS).toBe("*");
    expect(() => loadEnv({ ...VALID_ENV, HUBSPOT_SITE_ALLOWED_PORTALS: "*,123" })).toThrow(/HUBSPOT_SITE_ALLOWED_PORTALS/);
  });

  it("coerces the feature flag string to a boolean", () => {
    const env = loadEnv({
      ...VALID_ENV,
      HUBSPOT_CHANNEL_SIGNATURE_VALIDATION_ENABLED: "true",
    });
    expect(env.HUBSPOT_CHANNEL_SIGNATURE_VALIDATION_ENABLED).toBe(true);
  });
});
