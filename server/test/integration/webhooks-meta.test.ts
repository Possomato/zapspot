import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildTestApp, TEST_META_APP_SECRET, TEST_META_VERIFY_TOKEN } from "./test-app.js";

const fixturePath = (name: string) =>
  fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

const textMessageFixture = readFileSync(fixturePath("meta-webhook-text-message.json"), "utf8");
const statusUpdateFixture = readFileSync(fixturePath("meta-webhook-status-update.json"), "utf8");
const batchFixture = readFileSync(fixturePath("meta-webhook-batch.json"), "utf8");

const KNOWN_PHONE_NUMBER_ID = "106540352242922";

function signatureFor(body: string): string {
  return `sha256=${createHmac("sha256", TEST_META_APP_SECRET).update(body).digest("hex")}`;
}

describe("GET /webhooks/meta (verification handshake)", () => {
  it("echoes the challenge when mode and token are correct", async () => {
    const { app } = buildTestApp();
    const response = await app.inject({
      method: "GET",
      url: `/webhooks/meta?hub.mode=subscribe&hub.verify_token=${TEST_META_VERIFY_TOKEN}&hub.challenge=1234567`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("1234567");
  });

  it("rejects when the verify token is wrong", async () => {
    const { app } = buildTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1234567",
    });

    expect(response.statusCode).toBe(403);
  });
});

describe("POST /webhooks/meta (events)", () => {
  it("accepts a text message, resolves the tenant by phone_number_id and enqueues a job", async () => {
    const tenantId = "tenant-1";
    const { app, eventStore, queue } = buildTestApp({
      metaWabaConnections: [{ phoneNumberId: KNOWN_PHONE_NUMBER_ID, tenantId }],
    });

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/meta",
      headers: { "content-type": "application/json", "x-hub-signature-256": signatureFor(textMessageFixture) },
      payload: textMessageFixture,
    });

    expect(response.statusCode).toBe(200);
    expect(eventStore.metaEvents).toHaveLength(1);
    expect(eventStore.metaEvents[0]?.itemType).toBe("message");
    expect(eventStore.metaEvents[0]?.tenantId).toBe(tenantId);
    expect(eventStore.metaEvents[0]?.wamid).toMatch(/^wamid\./);
    expect(queue.published).toHaveLength(1);
    expect(queue.published[0]?.topic).toBe("meta-inbound-event");
  });

  it("stores the event with no tenant when the phone_number_id is unknown", async () => {
    const { app, eventStore } = buildTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/meta",
      headers: { "content-type": "application/json", "x-hub-signature-256": signatureFor(textMessageFixture) },
      payload: textMessageFixture,
    });

    expect(response.statusCode).toBe(200);
    expect(eventStore.metaEvents[0]?.tenantId).toBeUndefined();
  });

  it("accepts a status update and records the message_status field", async () => {
    const { app, eventStore } = buildTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/meta",
      headers: { "content-type": "application/json", "x-hub-signature-256": signatureFor(statusUpdateFixture) },
      payload: statusUpdateFixture,
    });

    expect(response.statusCode).toBe(200);
    expect(eventStore.metaEvents[0]?.itemType).toBe("status");
    expect(eventStore.metaEvents[0]?.messageStatus).toBe("delivered");
  });

  it("processes every entry/change/message/status in a batched payload", async () => {
    const { app, eventStore, queue } = buildTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/meta",
      headers: { "content-type": "application/json", "x-hub-signature-256": signatureFor(batchFixture) },
      payload: batchFixture,
    });

    expect(response.statusCode).toBe(200);
    // 2 messages + 2 statuses (sent as separate entries/changes in the fixture) = 4 rows.
    expect(eventStore.metaEvents).toHaveLength(4);
    expect(eventStore.metaEvents.filter((e) => e.itemType === "message")).toHaveLength(2);
    expect(eventStore.metaEvents.filter((e) => e.itemType === "status")).toHaveLength(2);
    expect(queue.published).toHaveLength(4);
  });

  it("does not enqueue a second job when the same wamid message is delivered twice", async () => {
    const { app, eventStore, queue } = buildTestApp();

    const first = await app.inject({
      method: "POST",
      url: "/webhooks/meta",
      headers: { "content-type": "application/json", "x-hub-signature-256": signatureFor(textMessageFixture) },
      payload: textMessageFixture,
    });
    const second = await app.inject({
      method: "POST",
      url: "/webhooks/meta",
      headers: { "content-type": "application/json", "x-hub-signature-256": signatureFor(textMessageFixture) },
      payload: textMessageFixture,
    });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(eventStore.metaEvents).toHaveLength(1);
    expect(queue.published).toHaveLength(1);
  });

  it("treats the same wamid with two different statuses as two distinct events (sent, then delivered)", async () => {
    const { app, eventStore, queue } = buildTestApp();
    const sentPayload = JSON.parse(statusUpdateFixture);
    sentPayload.entry[0].changes[0].value.statuses[0].status = "sent";
    const deliveredPayload = JSON.parse(statusUpdateFixture);
    deliveredPayload.entry[0].changes[0].value.statuses[0].status = "delivered";

    await app.inject({
      method: "POST",
      url: "/webhooks/meta",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": signatureFor(JSON.stringify(sentPayload)),
      },
      payload: JSON.stringify(sentPayload),
    });
    await app.inject({
      method: "POST",
      url: "/webhooks/meta",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": signatureFor(JSON.stringify(deliveredPayload)),
      },
      payload: JSON.stringify(deliveredPayload),
    });

    expect(eventStore.metaEvents).toHaveLength(2);
    expect(queue.published).toHaveLength(2);
  });

  it("rejects an invalid signature and stores nothing", async () => {
    const { app, eventStore, queue } = buildTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/meta",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": "sha256=0000000000000000000000000000000000000000000000000000000000000000",
      },
      payload: textMessageFixture,
    });

    expect(response.statusCode).toBe(401);
    expect(eventStore.metaEvents).toHaveLength(0);
    expect(queue.published).toHaveLength(0);
  });

  it("rejects a request with no signature header at all", async () => {
    const { app } = buildTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/meta",
      headers: { "content-type": "application/json" },
      payload: textMessageFixture,
    });

    expect(response.statusCode).toBe(401);
  });
});
