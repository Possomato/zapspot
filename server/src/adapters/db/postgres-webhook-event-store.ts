import type { Pool, PoolClient } from "pg";
import type {
  HubSpotWebhookEventInput,
  MetaWebhookEventInput,
  SaveEventResult,
  StalePendingEvent,
  WebhookEventStore,
} from "../../ports/webhook-event-store.js";

type Queryable = Pool | PoolClient;

export class PostgresWebhookEventStore implements WebhookEventStore {
  constructor(private readonly db: Queryable) {}

  async saveMetaEvent(event: MetaWebhookEventInput): Promise<SaveEventResult> {
    // Two separate statements because each targets the matching partial unique index
    // (one per item_type) — a single ON CONFLICT clause can't target both at once.
    const conflictClause =
      event.itemType === "message"
        ? "on conflict (wamid) where item_type = 'message' do nothing"
        : "on conflict (wamid, message_status) where item_type = 'status' do nothing";

    const result = await this.db.query<{ id: string }>(
      `insert into webhook_events_meta
         (tenant_id, item_type, wamid, message_status, raw_payload, signature_valid)
       values ($1, $2, $3, $4, $5, $6)
       ${conflictClause}
       returning id`,
      [
        event.tenantId ?? null,
        event.itemType,
        event.wamid,
        event.messageStatus ?? null,
        event.rawPayload,
        event.signatureValid,
      ],
    );
    return result.rows[0] ? { id: result.rows[0].id } : null;
  }

  async saveHubSpotEvent(event: HubSpotWebhookEventInput): Promise<SaveEventResult> {
    const result = await this.db.query<{ id: string }>(
      `insert into webhook_events_hubspot
         (tenant_id, event_type, event_id, message_id, raw_payload, signature_valid)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (message_id) where message_id is not null do nothing
       returning id`,
      [
        event.tenantId,
        event.eventType,
        event.eventId ?? null,
        event.messageId ?? null,
        event.rawPayload,
        event.signatureValid,
      ],
    );
    return result.rows[0] ? { id: result.rows[0].id } : null;
  }

  async findStalePendingMetaEvents(olderThanMs: number): Promise<StalePendingEvent[]> {
    const result = await this.db.query<{ id: string; received_at: Date }>(
      `select id, received_at from webhook_events_meta
       where status = 'pending' and received_at < now() - ($1::text || ' milliseconds')::interval
       order by received_at asc`,
      [olderThanMs],
    );
    return result.rows.map((row) => ({ id: row.id, receivedAt: row.received_at }));
  }

  async findStalePendingHubSpotEvents(olderThanMs: number): Promise<StalePendingEvent[]> {
    const result = await this.db.query<{ id: string; received_at: Date }>(
      `select id, received_at from webhook_events_hubspot
       where status = 'pending' and received_at < now() - ($1::text || ' milliseconds')::interval
       order by received_at asc`,
      [olderThanMs],
    );
    return result.rows.map((row) => ({ id: row.id, receivedAt: row.received_at }));
  }

  async markMetaEventProcessed(id: string): Promise<void> {
    await this.db.query(`update webhook_events_meta set status = 'processed', processed_at = now() where id = $1`, [
      id,
    ]);
  }

  async markMetaEventError(id: string, error: string): Promise<void> {
    await this.db.query(
      `update webhook_events_meta set status = 'error', processed_at = now(), error = $2 where id = $1`,
      [id, error],
    );
  }

  async markHubSpotEventProcessed(id: string): Promise<void> {
    await this.db.query(
      `update webhook_events_hubspot set status = 'processed', processed_at = now() where id = $1`,
      [id],
    );
  }

  async markHubSpotEventError(id: string, error: string): Promise<void> {
    await this.db.query(
      `update webhook_events_hubspot set status = 'error', processed_at = now(), error = $2 where id = $1`,
      [id, error],
    );
  }
}
