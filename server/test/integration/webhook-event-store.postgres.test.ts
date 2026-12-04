import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresWebhookEventStore } from "../../src/adapters/db/postgres-webhook-event-store.js";

/**
 * Runs against a REAL Postgres (the same schema Boni applies via `docker compose up` +
 * `npm run migrate:up`), to prove the `ON CONFLICT ... DO NOTHING` dedup actually behaves the
 * way the in-memory test double assumes it does — partial unique indexes are exactly the kind
 * of thing that's easy to get subtly wrong and have a mock paper over.
 *
 * Skipped (not failed) when TEST_DATABASE_URL isn't set, so `npm test` stays green on a
 * machine with no Postgres running. To run it: start the stack (`docker compose up -d` from
 * the repo root, or the throwaway instance this phase was verified against) and:
 *
 *   TEST_DATABASE_URL=postgres://zapspot:zapspot@localhost:5432/zapspot_test npm test -- webhook-event-store.postgres
 *
 * The target database must already have the migration applied (`npm run migrate:up`).
 */
const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("PostgresWebhookEventStore (real Postgres)", () => {
  const pool = new Pool({ connectionString: databaseUrl });
  const store = new PostgresWebhookEventStore(pool);
  const wamidPrefix = `wamid.event-store.${randomUUID()}.`;
  let tenantId: string;

  beforeAll(async () => {
    const result = await pool.query<{ id: string }>(
      `insert into tenants (hubspot_portal_id, hubspot_app_id) values ($1, $2) returning id`,
      [Math.floor(Math.random() * 1_000_000_000), 1],
    );
    tenantId = result.rows[0]!.id;
  });

  afterAll(async () => {
    await pool.query("delete from webhook_events_meta where wamid like $1", [wamidPrefix + "%"]);
    await pool.query(`delete from tenants where id = $1`, [tenantId]);
    await pool.end();
  });

  it("dedups a duplicate 'message' item by wamid via ON CONFLICT DO NOTHING", async () => {
    const wamid = wamidPrefix + randomUUID();
    const first = await store.saveMetaEvent({
      itemType: "message",
      wamid,
      rawPayload: { ok: true },
      signatureValid: true,
    });
    const second = await store.saveMetaEvent({
      itemType: "message",
      wamid,
      rawPayload: { ok: true, redelivered: true },
      signatureValid: true,
    });

    expect(first).not.toBeNull();
    expect(second).toBeNull();

    const { rows } = await pool.query(`select count(*)::int as count from webhook_events_meta where wamid = $1`, [
      wamid,
    ]);
    expect(rows[0]?.count).toBe(1);
  });

  it("treats the same wamid with two different message_status values as distinct rows", async () => {
    const wamid = wamidPrefix + randomUUID();
    const sent = await store.saveMetaEvent({
      itemType: "status",
      wamid,
      messageStatus: "sent",
      rawPayload: {},
      signatureValid: true,
    });
    const delivered = await store.saveMetaEvent({
      itemType: "status",
      wamid,
      messageStatus: "delivered",
      rawPayload: {},
      signatureValid: true,
    });
    const sentAgain = await store.saveMetaEvent({
      itemType: "status",
      wamid,
      messageStatus: "sent",
      rawPayload: {},
      signatureValid: true,
    });

    expect(sent).not.toBeNull();
    expect(delivered).not.toBeNull();
    expect(sentAgain).toBeNull();

    const { rows } = await pool.query(`select count(*)::int as count from webhook_events_meta where wamid = $1`, [
      wamid,
    ]);
    expect(rows[0]?.count).toBe(2);
  });

  it("dedups a duplicate HubSpot event by message_id via ON CONFLICT DO NOTHING", async () => {
    const messageId = `msg-${randomUUID()}`;
    const first = await store.saveHubSpotEvent({
      tenantId,
      eventType: "OUTGOING_CHANNEL_MESSAGE_CREATED",
      messageId,
      rawPayload: {},
      signatureValid: null,
    });
    const second = await store.saveHubSpotEvent({
      tenantId,
      eventType: "OUTGOING_CHANNEL_MESSAGE_CREATED",
      messageId,
      rawPayload: {},
      signatureValid: null,
    });

    expect(first).not.toBeNull();
    expect(second).toBeNull();

    const { rows } = await pool.query(
      `select count(*)::int as count from webhook_events_hubspot where message_id = $1`,
      [messageId],
    );
    expect(rows[0]?.count).toBe(1);
  });

  it("does not dedup CHANNEL_ACCOUNT_* events (no message_id to key on)", async () => {
    const first = await store.saveHubSpotEvent({
      tenantId,
      eventType: "CHANNEL_ACCOUNT_CREATED",
      rawPayload: {},
      signatureValid: null,
    });
    const second = await store.saveHubSpotEvent({
      tenantId,
      eventType: "CHANNEL_ACCOUNT_CREATED",
      rawPayload: {},
      signatureValid: null,
    });

    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
  });

  it("persists signature_valid as NULL, not false, when it was never checked", async () => {
    const messageId = `msg-${randomUUID()}`;
    await store.saveHubSpotEvent({
      tenantId,
      eventType: "OUTGOING_CHANNEL_MESSAGE_CREATED",
      messageId,
      rawPayload: {},
      signatureValid: null,
    });

    const { rows } = await pool.query<{ signature_valid: boolean | null }>(
      `select signature_valid from webhook_events_hubspot where message_id = $1`,
      [messageId],
    );
    expect(rows[0]?.signature_valid).toBeNull();
  });
});
