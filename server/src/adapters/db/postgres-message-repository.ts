import type { Pool } from "pg";
import type {
  ClaimInboundInput,
  ClaimInboundResult,
  ClaimOutboundInput,
  ClaimOutboundResult,
  MessageRepository,
} from "../../ports/message-repository.js";

export class PostgresMessageRepository implements MessageRepository {
  constructor(private readonly pool: Pool) {}

  async claimInbound(input: ClaimInboundInput): Promise<ClaimInboundResult> {
    // No-op update on conflict, just to force RETURNING the existing row (same trick used
    // elsewhere in this codebase for upserts) — the conflict target must repeat the partial
    // index's WHERE clause (messages_tenant_wamid_uq is `where wamid is not null`).
    const result = await this.pool.query<{ id: string; status: string; hubspot_message_id: string | null }>(
      `insert into messages
         (tenant_id, channel_account_id, contact_id, direction, status, wamid,
          integration_idempotency_id, content_type, text_body)
       values ($1, $2, $3, 'inbound', 'queued', $4, $4, 'text', $5)
       on conflict (tenant_id, wamid) where wamid is not null
       do update set wamid = excluded.wamid
       returning id, status, hubspot_message_id`,
      [input.tenantId, input.channelAccountId, input.contactId, input.wamid, input.text],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error("Failed to claim inbound messages row");
    }
    return {
      id: row.id,
      status: row.status as ClaimInboundResult["status"],
      hubspotMessageId: row.hubspot_message_id,
    };
  }

  async markInboundDelivered(id: string, hubspotMessageId: string): Promise<void> {
    await this.pool.query(`update messages set status = 'delivered', hubspot_message_id = $2 where id = $1`, [
      id,
      hubspotMessageId,
    ]);
  }

  async claimOutbound(input: ClaimOutboundInput): Promise<ClaimOutboundResult> {
    const result = await this.pool.query<{ id: string; status: string; wamid: string | null }>(
      `insert into messages
         (tenant_id, channel_account_id, contact_id, direction, status,
          integration_idempotency_id, content_type, text_body)
       values ($1, $2, $3, 'outbound', 'queued', $4, 'text', $5)
       on conflict (channel_account_id, integration_idempotency_id)
       do update set integration_idempotency_id = excluded.integration_idempotency_id
       returning id, status, wamid`,
      [input.tenantId, input.channelAccountId, input.contactId, input.integrationIdempotencyId, input.text],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error("Failed to claim outbound messages row");
    }
    return { id: row.id, status: row.status as ClaimOutboundResult["status"], wamid: row.wamid };
  }

  async markOutboundSent(id: string, wamid: string): Promise<void> {
    await this.pool.query(`update messages set status = 'sent', wamid = $2, sent_at = now() where id = $1`, [
      id,
      wamid,
    ]);
  }

  async markOutboundFailed(id: string, reason: string): Promise<void> {
    await this.pool.query(
      `update messages set status = 'failed', error_json = $2, failed_at = now() where id = $1`,
      [id, JSON.stringify({ reason })],
    );
  }
}
