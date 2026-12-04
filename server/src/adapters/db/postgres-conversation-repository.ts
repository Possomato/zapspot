import type { Pool } from "pg";
import type { Conversation, ConversationRepository } from "../../ports/conversation-repository.js";

interface Row {
  id: string;
  tenant_id: string;
  channel_account_id: string;
  contact_id: string;
  window_open_until: Date | null;
  hubspot_conversation_thread_id: string | null;
}

function toConversation(row: Row): Conversation {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    channelAccountId: row.channel_account_id,
    contactId: row.contact_id,
    windowOpenUntil: row.window_open_until,
    ...(row.hubspot_conversation_thread_id ? { hubspotThreadId: row.hubspot_conversation_thread_id } : {}),
  };
}

export class PostgresConversationRepository implements ConversationRepository {
  constructor(private readonly pool: Pool) {}

  async getOrCreate(tenantId: string, channelAccountId: string, contactId: string): Promise<Conversation> {
    const result = await this.pool.query<Row>(
      `insert into conversations (tenant_id, channel_account_id, contact_id)
       values ($1, $2, $3)
       on conflict (channel_account_id, contact_id) do update set channel_account_id = excluded.channel_account_id
       returning id, tenant_id, channel_account_id, contact_id, window_open_until, hubspot_conversation_thread_id`,
      [tenantId, channelAccountId, contactId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error("Failed to upsert conversations row");
    }
    return toConversation(row);
  }

  async recordInboundOpensWindow(conversationId: string, at: Date, hubspotThreadId?: string): Promise<void> {
    const windowOpenUntil = new Date(at.getTime() + 24 * 60 * 60 * 1000);
    // GREATEST ignores NULLs (so a never-before-set column still gets the new value) and
    // never moves either column backward — a message processed out of order (an older
    // message handled after a newer one, or a retry replaying an already-delivered claim)
    // must not shorten or un-open the window (Fase 2 correção, 2026-10-12).
    await this.pool.query(
      `update conversations
       set last_inbound_at = greatest(last_inbound_at, $2),
           window_open_until = greatest(window_open_until, $3),
           hubspot_conversation_thread_id = case
             when $4::text is not null and (last_inbound_at is null or last_inbound_at <= $2) then $4
             else hubspot_conversation_thread_id end,
           updated_at = now()
       where id = $1`,
      [conversationId, at, windowOpenUntil, hubspotThreadId ?? null],
    );
  }
}
