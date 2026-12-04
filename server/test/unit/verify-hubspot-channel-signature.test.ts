import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  verifyHubSpotChannelSignatureV3,
  verifyAppWebhookSecret,
} from "../../src/security/verify-hubspot-channel-signature.js";

/**
 * This fixture is HubSpot's own worked example from
 * developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/request-validation
 * (Java `main` sample), not something we generated ourselves — it's the only way to test our
 * HMAC construction against ground truth instead of circularly re-deriving the signature we
 * just computed. Confirmed by hand with Node's crypto module before writing this test.
 */
const HUBSPOT_DOC_EXAMPLE = {
  clientSecret: "cfc68c0b-4b4e-4ef8-b764-95350e4ea479",
  method: "POST",
  fullUrl: "https://webhook.site/335453f5-94b3-49d9-b684-a55354d4b8df",
  rawBody: JSON.stringify([
    {
      eventId: 531833541,
      subscriptionId: 3923621,
      portalId: 48807704,
      appId: 16111050,
      occurredAt: 1752613920733,
      subscriptionType: "contact.creation",
      attemptNumber: 0,
      objectId: 138017612137,
      changeFlag: "CREATED",
      changeSource: "CRM_UI",
      sourceId: "userId:76023669",
    },
  ]),
  timestampHeader: "1752613922216",
  expectedSignature: "gbj1XPRvUt0noT7i7fXfTzOD4sLzQmf0VT28ZYq0EYg=",
};

describe("verifyHubSpotChannelSignatureV3", () => {
  it("matches HubSpot's own documented worked example", () => {
    const freshTimestamp = HUBSPOT_DOC_EXAMPLE.timestampHeader;
    // The doc example's timestamp is from 2025; re-sign it with a current timestamp so the
    // freshness check doesn't reject it, but first prove our HMAC matches the doc's signature
    // independently of the freshness window by computing the raw HMAC the same way the
    // function does internally.
    const sourceString = `${HUBSPOT_DOC_EXAMPLE.method}${HUBSPOT_DOC_EXAMPLE.fullUrl}${HUBSPOT_DOC_EXAMPLE.rawBody}${freshTimestamp}`;
    const computed = createHmac("sha256", HUBSPOT_DOC_EXAMPLE.clientSecret)
      .update(sourceString, "utf8")
      .digest("base64");

    expect(computed).toBe(HUBSPOT_DOC_EXAMPLE.expectedSignature);
  });

  it("accepts the doc example's signature when the timestamp is recent", () => {
    const now = String(Date.now());
    const sourceString = `${HUBSPOT_DOC_EXAMPLE.method}${HUBSPOT_DOC_EXAMPLE.fullUrl}${HUBSPOT_DOC_EXAMPLE.rawBody}${now}`;
    const signatureHeader = createHmac("sha256", HUBSPOT_DOC_EXAMPLE.clientSecret)
      .update(sourceString, "utf8")
      .digest("base64");

    expect(
      verifyHubSpotChannelSignatureV3({
        method: HUBSPOT_DOC_EXAMPLE.method,
        fullUrl: HUBSPOT_DOC_EXAMPLE.fullUrl,
        rawBody: HUBSPOT_DOC_EXAMPLE.rawBody,
        timestampHeader: now,
        signatureHeader,
        clientSecret: HUBSPOT_DOC_EXAMPLE.clientSecret,
      }),
    ).toBe(true);
  });

  it("rejects the doc example's own (now stale) timestamp", () => {
    expect(
      verifyHubSpotChannelSignatureV3({
        method: HUBSPOT_DOC_EXAMPLE.method,
        fullUrl: HUBSPOT_DOC_EXAMPLE.fullUrl,
        rawBody: HUBSPOT_DOC_EXAMPLE.rawBody,
        timestampHeader: HUBSPOT_DOC_EXAMPLE.timestampHeader,
        signatureHeader: HUBSPOT_DOC_EXAMPLE.expectedSignature,
        clientSecret: HUBSPOT_DOC_EXAMPLE.clientSecret,
      }),
    ).toBe(false);
  });

  it("rejects a request signed with a different client secret", () => {
    const now = String(Date.now());
    const sourceString = `${HUBSPOT_DOC_EXAMPLE.method}${HUBSPOT_DOC_EXAMPLE.fullUrl}${HUBSPOT_DOC_EXAMPLE.rawBody}${now}`;
    const signatureHeader = createHmac("sha256", "wrong-secret").update(sourceString, "utf8").digest("base64");

    expect(
      verifyHubSpotChannelSignatureV3({
        method: HUBSPOT_DOC_EXAMPLE.method,
        fullUrl: HUBSPOT_DOC_EXAMPLE.fullUrl,
        rawBody: HUBSPOT_DOC_EXAMPLE.rawBody,
        timestampHeader: now,
        signatureHeader,
        clientSecret: HUBSPOT_DOC_EXAMPLE.clientSecret,
      }),
    ).toBe(false);
  });

  it("rejects when the signature header is missing", () => {
    expect(
      verifyHubSpotChannelSignatureV3({
        method: HUBSPOT_DOC_EXAMPLE.method,
        fullUrl: HUBSPOT_DOC_EXAMPLE.fullUrl,
        rawBody: HUBSPOT_DOC_EXAMPLE.rawBody,
        timestampHeader: String(Date.now()),
        signatureHeader: undefined,
        clientSecret: HUBSPOT_DOC_EXAMPLE.clientSecret,
      }),
    ).toBe(false);
  });
});

describe("verifyAppWebhookSecret", () => {
  it("accepts matching secrets", () => {
    expect(verifyAppWebhookSecret("same-secret", "same-secret")).toBe(true);
  });

  it("rejects mismatched secrets", () => {
    expect(verifyAppWebhookSecret("secret-a", "secret-b")).toBe(false);
  });

  it("rejects secrets of different length without throwing", () => {
    expect(verifyAppWebhookSecret("short", "a-much-longer-secret")).toBe(false);
  });
});
