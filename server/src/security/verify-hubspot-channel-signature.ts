import { createHmac, timingSafeEqual } from "node:crypto";

const MAX_TIMESTAMP_AGE_MS = 5 * 60 * 1000;

export interface HubSpotV3SignatureInput {
  method: string;
  /** Full request URL as HubSpot built it when signing: protocol + host + path + query.
   * Confirmed in developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/request-validation
   * (the Node/PHP examples both build `https://${host}${path+query}`, not just the path). */
  fullUrl: string;
  rawBody: string;
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  clientSecret: string;
}

/**
 * HubSpot's v3 webhook signature for developer-platform apps: HMAC-SHA256, base64-encoded,
 * of `method + fullUrl + rawBody + timestamp`, keyed with the app's client secret.
 *
 * Verified byte-for-byte against the worked example on
 * developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/request-validation
 * (see test/unit/verify-hubspot-channel-signature.test.ts).
 *
 * STILL UNCONFIRMED for the custom channel `webhookUrl` specifically — that page documents
 * the scheme for HubSpot's general outbound webhook requests, but never mentions
 * OUTGOING_CHANNEL_MESSAGE_CREATED or the custom channel delivery path (docs/architecture.md,
 * item d.1). Gated behind HUBSPOT_CHANNEL_SIGNATURE_VALIDATION_ENABLED; do not rely on it
 * alone until confirmed against a real delivery.
 */
export function verifyHubSpotChannelSignatureV3(input: HubSpotV3SignatureInput): boolean {
  const { method, fullUrl, rawBody, timestampHeader, signatureHeader, clientSecret } = input;

  if (!signatureHeader || !timestampHeader) {
    return false;
  }

  const timestampMs = Number(timestampHeader);
  if (!Number.isFinite(timestampMs)) {
    return false;
  }
  if (Math.abs(Date.now() - timestampMs) > MAX_TIMESTAMP_AGE_MS) {
    return false;
  }

  const sourceString = `${method}${fullUrl}${rawBody}${timestampHeader}`;
  const expected = createHmac("sha256", clientSecret).update(sourceString, "utf8").digest("base64");

  const provided = Buffer.from(signatureHeader, "base64");
  const expectedBuf = Buffer.from(expected, "base64");
  if (provided.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(provided, expectedBuf);
}

/**
 * Constant-time comparison of the single app-level webhook secret carried in the
 * `webhookUrl` path (one secret in env, not per tenant — the custom channel itself is global,
 * see docs/architecture.md). Never log either value.
 */
export function verifyAppWebhookSecret(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided);
  const expectedBuf = Buffer.from(expected);
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}
