import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildTestApp,
  TEST_APP_WEBHOOK_SECRET,
  TEST_HUBSPOT_CLIENT_SECRET,
  TEST_PUBLIC_BASE_URL,
} from "./test-app.js";
import type { Tenant } from "../../src/ports/tenant-directory.js";

const fixturePath = fileURLToPath(
  new URL("../fixtures/hubspot-outgoing-channel-message-created.json", import.meta.url),
);
const outgoingMessageFixture = readFileSync(fixturePath, "utf8");
const outgoingMessagePayload = JSON.parse(outgoingMessageFixture) as { portalId: number; message: { id: string } };

const tenant: Tenant = { id: randomUUID(), hubspotPortalId: outgoingMessagePayload.portalId };

describe("POST /webhooks/hubspot-channel/:appWebhookSecret", () => {
  it("accepts an event for a known portal when signature validation is disabled, recording signature_valid as null", async () => {
    const { app, eventStore, queue } = buildTestApp({ tenants: [tenant], signatureValidationEnabled: false });

    const response = await app.inject({
      method: "POST",
      url: `/webhooks/hubspot-channel/${TEST_APP_WEBHOOK_SECRET}`,
      headers: { "content-type": "application/json" },
      payload: outgoingMessageFixture,
    });

    expect(response.statusCode).toBe(200);
    expect(eventStore.hubspotEvents).toHaveLength(1);
    expect(eventStore.hubspotEvents[0]?.tenantId).toBe(tenant.id);
    expect(eventStore.hubspotEvents[0]?.eventType).toBe("OUTGOING_CHANNEL_MESSAGE_CREATED");
    expect(eventStore.hubspotEvents[0]?.messageId).toBe(outgoingMessagePayload.message.id);
    // Not just "truthy" — this is the point of the fix: unchecked must be null, never true.
    expect(eventStore.hubspotEvents[0]?.signatureValid).toBeNull();
    expect(queue.published[0]?.topic).toBe("hubspot-channel-event");
  });

  it("does not enqueue a second job when the same message.id is delivered twice (HubSpot retry)", async () => {
    const { app, eventStore, queue } = buildTestApp({ tenants: [tenant] });

    const first = await app.inject({
      method: "POST",
      url: `/webhooks/hubspot-channel/${TEST_APP_WEBHOOK_SECRET}`,
      headers: { "content-type": "application/json" },
      payload: outgoingMessageFixture,
    });
    const second = await app.inject({
      method: "POST",
      url: `/webhooks/hubspot-channel/${TEST_APP_WEBHOOK_SECRET}`,
      headers: { "content-type": "application/json" },
      payload: outgoingMessageFixture,
    });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(eventStore.hubspotEvents).toHaveLength(1);
    expect(queue.published).toHaveLength(1);
  });

  it("rejects an unknown app webhook secret", async () => {
    const { app, eventStore } = buildTestApp({ tenants: [tenant] });

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/hubspot-channel/not-the-real-secret",
      headers: { "content-type": "application/json" },
      payload: outgoingMessageFixture,
    });

    expect(response.statusCode).toBe(401);
    expect(eventStore.hubspotEvents).toHaveLength(0);
  });

  it("rejects a payload for a portalId with no matching tenant", async () => {
    const { app, eventStore } = buildTestApp({ tenants: [] });

    const response = await app.inject({
      method: "POST",
      url: `/webhooks/hubspot-channel/${TEST_APP_WEBHOOK_SECRET}`,
      headers: { "content-type": "application/json" },
      payload: outgoingMessageFixture,
    });

    expect(response.statusCode).toBe(404);
    expect(eventStore.hubspotEvents).toHaveLength(0);
  });

  describe("when signature validation is enabled", () => {
    it("accepts a correctly signed request (full URL built from PUBLIC_BASE_URL)", async () => {
      const { app, eventStore } = buildTestApp({ tenants: [tenant], signatureValidationEnabled: true });
      const path = `/webhooks/hubspot-channel/${TEST_APP_WEBHOOK_SECRET}`;
      const timestamp = String(Date.now());
      // Must match exactly what the route computes: PUBLIC_BASE_URL + request.url — not
      // anything derived from a Host/X-Forwarded-* header.
      const fullUrl = `${TEST_PUBLIC_BASE_URL}${path}`;
      const sourceString = `POST${fullUrl}${outgoingMessageFixture}${timestamp}`;
      const signature = createHmac("sha256", TEST_HUBSPOT_CLIENT_SECRET)
        .update(sourceString, "utf8")
        .digest("base64");

      const response = await app.inject({
        method: "POST",
        url: path,
        headers: {
          // A spoofed Host header must have no effect on the signature check.
          host: "attacker-controlled.example",
          "content-type": "application/json",
          "x-hubspot-request-timestamp": timestamp,
          "x-hubspot-signature-v3": signature,
        },
        payload: outgoingMessageFixture,
      });

      expect(response.statusCode).toBe(200);
      expect(eventStore.hubspotEvents[0]?.signatureValid).toBe(true);
    });

    it("rejects a request with an invalid signature", async () => {
      const { app } = buildTestApp({ tenants: [tenant], signatureValidationEnabled: true });

      const response = await app.inject({
        method: "POST",
        url: `/webhooks/hubspot-channel/${TEST_APP_WEBHOOK_SECRET}`,
        headers: {
          "content-type": "application/json",
          "x-hubspot-request-timestamp": String(Date.now()),
          "x-hubspot-signature-v3": "invalid-signature",
        },
        payload: outgoingMessageFixture,
      });

      expect(response.statusCode).toBe(401);
    });
  });
});
