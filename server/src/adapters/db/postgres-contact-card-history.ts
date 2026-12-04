import type { Pool } from "pg";
import type { CardHistory } from "../../routes/contact-whatsapp-card.js";

const PAGE_SIZE = 25;

export class PostgresContactCardHistory {
  constructor(private readonly pool: Pool, private readonly mediaEnabled = false) {}

  async readAttachment({ tenantId, contactId, attachmentId }: {
    tenantId: string; contactId: string; attachmentId: string;
  }): Promise<{ bytes: Buffer; mimeType: string; filename: string } | null> {
    const result = await this.pool.query<{ bytes: Buffer; mimeType: string; filename: string }>(
      `select a.private_bytes as bytes, a.mime_type as "mimeType",
              coalesce(a.filename, 'whatsapp-' || a.kind) as filename
       from message_attachments a
       join messages m on m.id = a.message_id
       join contacts_map c on c.id = m.contact_id and c.tenant_id = m.tenant_id
       where m.tenant_id = $1 and c.hubspot_contact_id = $2 and a.id = $3
         and a.private_bytes is not null`,
      [tenantId, contactId, attachmentId],
    );
    return result.rows[0] ?? null;
  }

  async findTenant(portalId: string, appId: string): Promise<string | null> {
    const result = await this.pool.query<{ id: string }>(
      `select id from tenants where hubspot_portal_id = $1 and hubspot_app_id = $2 and status = 'active'`,
      [portalId, appId],
    );
    return result.rows[0]?.id ?? null;
  }

  async readHistory({ tenantId, contactId, cursor }: {
    tenantId: string; contactId: string; cursor?: string;
  }): Promise<CardHistory> {
    const scope = await this.pool.query<{ channel_id: string; contact_id: string | null; window_until: Date | null }>(
      `select ca.id as channel_id, c.id as contact_id, v.window_open_until as window_until
       from channel_accounts ca
       join meta_waba_connections w on w.id = ca.meta_waba_connection_id and w.tenant_id = ca.tenant_id
       left join contacts_map c on c.tenant_id = ca.tenant_id and c.hubspot_contact_id = $2
       left join conversations v on v.tenant_id = ca.tenant_id and v.channel_account_id = ca.id and v.contact_id = c.id
       where ca.tenant_id = $1 and w.status = 'active'
       limit 2`,
      [tenantId, contactId],
    );
    if (scope.rows.length > 1) throw new Error("Ambiguous card routing");
    const target = scope.rows[0];
    if (!target?.contact_id) return { messages: [], nextCursor: null, windowOpenUntil: null };

    const result = await this.pool.query<{
      id: string; direction: string; status: string; text_body: string; created_at: Date;
      author_user_id: string | null; automated: boolean;
      attachment: CardHistory["messages"][number]["attachment"] | null;
    }>(
      `with history as (
         select id, direction, status, text_body, created_at, wamid, integration_idempotency_id
         from messages
         where tenant_id = $1 and channel_account_id = $2 and contact_id = $3
           and ((content_type = 'text' and text_body is not null)
             or (content_type = 'template' and (integration_idempotency_id like 'workflow:%' or integration_idempotency_id like 'card:%'))
             or (${this.mediaEnabled ? "content_type in ('image', 'audio', 'document')" : "false"}))
       ), page as (
         select * from history
         where $4::uuid is null or (created_at, id) < (select created_at, id from history where id = $4)
         order by created_at desc, id desc limit $5
       )
       select p.id, p.direction, coalesce(receipt.message_status, p.status) as status, p.text_body, p.created_at,
         p.integration_idempotency_id like 'workflow:%' as automated,
         case when p.direction = 'outbound' then coalesce(
           substring(p.integration_idempotency_id from '^card:([1-9][0-9]{0,18}):'),
           substring(e.raw_payload #>> '{message,createdBy}' from '^A-([1-9][0-9]{0,18})$')
         ) end as author_user_id,
         ${this.mediaEnabled ? `(select json_build_object('id', a.id, 'kind', a.kind, 'filename', a.filename)
           from message_attachments a where a.message_id = p.id and a.private_bytes is not null
           order by a.id limit 1)` : "null"} as attachment
       from page p
       left join webhook_events_hubspot e on e.tenant_id = $1
         and p.direction = 'outbound' and e.message_id = p.integration_idempotency_id
         and e.event_type = 'OUTGOING_CHANNEL_MESSAGE_CREATED' and e.signature_valid is not false
       left join lateral (
         select message_status from webhook_events_meta
         where p.direction = 'outbound' and tenant_id = $1 and wamid = p.wamid
           and signature_valid and item_type = 'status' and message_status in ('read', 'delivered', 'failed')
         order by case message_status when 'read' then 3 when 'delivered' then 2 else 1 end desc
         limit 1
       ) receipt on true
       order by p.created_at desc, p.id desc`,
      [tenantId, target.channel_id, target.contact_id, cursor ?? null, PAGE_SIZE + 1],
    );
    const page = result.rows.slice(0, PAGE_SIZE);
    return {
      messages: page.map((row) => ({
        id: row.id, direction: row.direction, status: row.status,
        text: row.text_body ?? "", createdAt: row.created_at.toISOString(),
        ...(row.automated ? { automated: true } : {}),
        ...(row.attachment ? { attachment: row.attachment } : {}),
        ...(row.author_user_id ? { authorUserId: row.author_user_id } : {}),
      })),
      nextCursor: result.rows.length > PAGE_SIZE ? page[PAGE_SIZE - 1]?.id ?? null : null,
      windowOpenUntil: target.window_until?.toISOString() ?? null,
    };
  }
}
