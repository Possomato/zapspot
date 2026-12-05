import type { Pool } from "pg";
import type { InboundMediaStore, PendingInboxMedia } from "../../application/process-inbound-media.js";

export class PostgresInboundMediaStore implements InboundMediaStore {
  constructor(private readonly pool: Pool) {}

  async exists(tenantId: string, wamid: string): Promise<boolean> {
    const result = await this.pool.query(
      `select 1 from messages m join message_attachments a on a.message_id = m.id
       where m.tenant_id = $1 and m.wamid = $2 and a.private_bytes is not null`,
      [tenantId, wamid],
    );
    return result.rowCount === 1;
  }

  async pendingInbox(tenantId: string, wamid: string): Promise<PendingInboxMedia | null> {
    const result = await this.pool.query<PendingInboxMedia>(
      `select m.id as "messageId", a.id as "attachmentId", a.hubspot_file_id as "hubspotFileId",
              a.mime_type as "mimeType", a.filename, m.text_body as caption, a.private_bytes as bytes
       from messages m join message_attachments a on a.message_id = m.id
       where m.tenant_id = $1 and m.wamid = $2 and m.direction = 'inbound'
         and m.hubspot_message_id is null and a.private_bytes is not null
       order by a.id limit 1`,
      [tenantId, wamid],
    );
    return result.rows[0] ?? null;
  }

  async recordFileId(attachmentId: string, hubspotFileId: string): Promise<void> {
    await this.pool.query("update message_attachments set hubspot_file_id = $2 where id = $1", [attachmentId, hubspotFileId]);
  }

  async markPublished(messageId: string, hubspotMessageId: string): Promise<void> {
    await this.pool.query(
      "update messages set status = 'delivered', hubspot_message_id = $2 where id = $1 and hubspot_message_id is null",
      [messageId, hubspotMessageId],
    );
  }

  async save(input: Parameters<InboundMediaStore["save"]>[0]): Promise<void> {
    const db = await this.pool.connect();
    try {
      await db.query("begin");
      await db.query(
        `insert into messages (tenant_id, channel_account_id, contact_id, direction, wamid,
           integration_idempotency_id, content_type, text_body, created_at)
         values ($1, $2, $3, 'inbound', $4, $4, $5, $6, $7)
         on conflict do nothing`,
        [input.tenantId, input.channelAccountId, input.contactId, input.id, input.type,
          input.caption ?? null, input.receivedAt],
      );
      // A separate statement can see the winning insert after a concurrent conflict.
      await db.query(
        `insert into message_attachments (message_id, kind, mime_type, meta_media_id, size_bytes, filename, private_bytes)
         select id, $5, $6, $7, octet_length($8::bytea), $9, $8 from messages
         where tenant_id = $1 and channel_account_id = $2 and contact_id = $3 and wamid = $4
           and content_type = $5 and direction = 'inbound'
         on conflict (message_id, meta_media_id) do nothing`,
        [input.tenantId, input.channelAccountId, input.contactId, input.id, input.type,
          input.mimeType, input.mediaId, input.bytes,
          input.filename?.replace(/[\x00-\x1f\x7f/\\]/g, "_").slice(0, 160) ?? null],
      );
      await db.query("commit");
    } catch (error) {
      await db.query("rollback");
      throw error;
    } finally {
      db.release();
    }
  }
}
