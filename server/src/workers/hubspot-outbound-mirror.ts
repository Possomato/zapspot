import type { Pool } from "pg";
import type { HubSpotThreadTarget } from "../ports/hubspot-client.js";
import { brazilianPhoneCandidates, metaDigitsToE164 } from "../domain/phone.js";
import type { RealHubSpotClient } from "../adapters/hubspot/real-hubspot-client.js";
import { hubSpotFileName, hubSpotFileUsage } from "../domain/whatsapp-media.js";

type Mirror = {
  id: string; tenant_id: string; hubspot_channel_id: string; hubspot_channel_account_id: string;
  sender_phone: string; recipient_phone: string; text_body: string; sent_at: Date;
  integration_idempotency_id: string; was_uncertain: boolean; hubspot_thread_id: string | null;
  hubspot_contact_id: string; attachment_id: string | null; hubspot_file_id: string | null;
  kind: string | null; mime_type: string | null; filename: string | null; is_voice: boolean | null;
};

export type UploadMirrorFile = (input: { tenantId: string; name: string; mimeType: string; bytes: Buffer }) => Promise<string>;

export class HubSpotOutboundMirror {
  constructor(
    private readonly pool: Pool,
    private readonly client: Pick<RealHubSpotClient, "publishOutboundText">,
    private readonly reopenThread?: (target: HubSpotThreadTarget) => Promise<void>,
    private readonly uploadForTenant?: (tenantId: string) => Promise<UploadMirrorFile | undefined>,
  ) {}

  async publishNext(tenantId: string, contactId?: string): Promise<boolean> {
    const uploadFile = contactId ? undefined : await this.uploadForTenant?.(tenantId);
    // A committed lease both reserves the work and protects an echo arriving before the POST returns.
    const { rows } = await this.pool.query<Mirror>(
      `with pending as (
         select m.id, m.tenant_id, cc.hubspot_channel_id, ca.hubspot_channel_account_id,
                ca.delivery_identifier_value as sender_phone, c.phone_e164 as recipient_phone,
                m.text_body, m.sent_at, m.integration_idempotency_id,
                m.hubspot_mirror_uncertain as was_uncertain, v.hubspot_conversation_thread_id as hubspot_thread_id,
                c.hubspot_contact_id, a.id as attachment_id, a.hubspot_file_id,
                a.kind, a.mime_type, a.filename, a.is_voice
         from messages m
         join contacts_map c on c.id = m.contact_id and c.tenant_id = m.tenant_id
         join channel_accounts ca on ca.id = m.channel_account_id and ca.tenant_id = m.tenant_id
         join custom_channels cc on cc.id = ca.custom_channel_id
         left join conversations v on v.tenant_id = m.tenant_id and v.channel_account_id = m.channel_account_id
           and v.contact_id = m.contact_id
         left join lateral (
           select id, hubspot_file_id, kind, mime_type, filename, is_voice from message_attachments
           where message_id = m.id and private_bytes is not null
           order by id limit 1
         ) a on $3::boolean
         where m.tenant_id = $1 and ($2::text is null or c.hubspot_contact_id = $2)
           and m.direction = 'outbound' and (
             (m.content_type in ('text', 'template') and m.text_body <> '') or
             ($3::boolean and m.content_type in ('audio', 'image', 'document') and a.id is not null)
           )
           and (m.status in ('sent', 'delivered', 'read', 'played') or m.hubspot_mirror_uncertain)
           and m.wamid is not null and m.sent_at is not null
           and m.hubspot_message_id is null and m.hubspot_mirror_due_at <= now()
           and (m.integration_idempotency_id like 'card:%' or m.integration_idempotency_id like 'workflow:%')
           and ca.delivery_identifier_type = 'HS_PHONE_NUMBER' and c.phone_e164 is not null
         order by m.hubspot_mirror_due_at, m.id limit 1 for update of m skip locked
       )
       update messages m
       set hubspot_mirror_uncertain = true, hubspot_mirror_due_at = now() + interval '2 minutes'
       from pending p where m.id = p.id returning p.*`, [tenantId, contactId ?? null, Boolean(uploadFile)],
    );
    const message = rows[0];
    if (!message) return false;

    const agent = /^card:([1-9]\d*):/.exec(message.integration_idempotency_id)?.[1];
    if (agent && message.hubspot_thread_id && Date.now() - +message.sent_at < 24 * 60 * 60 * 1000) {
      await this.reopenThread?.({
        tenantId,
        threadId: message.hubspot_thread_id,
        hubspotContactId: message.hubspot_contact_id,
        channelAccountId: message.hubspot_channel_account_id,
      });
    }
    let fileId = message.hubspot_file_id ?? undefined;
    if (message.attachment_id && !fileId && uploadFile) {
      try {
        const { rows: [file] } = await this.pool.query<{ private_bytes: Buffer }>(
          "select private_bytes from message_attachments where id = $1 and message_id = $2",
          [message.attachment_id, message.id],
        );
        if (!file) throw new Error("Attachment unavailable");
        const mimeType = message.mime_type ?? "application/octet-stream";
        fileId = await uploadFile({
          tenantId, name: hubSpotFileName(message.id, mimeType, message.filename), mimeType, bytes: file.private_bytes,
        });
        await this.pool.query("update message_attachments set hubspot_file_id = $2 where id = $1",
          [message.attachment_id, fileId]);
      } catch (error) {
        await this.pool.query("update messages set hubspot_mirror_uncertain = $2 where id = $1",
          [message.id, message.was_uncertain]);
        throw error;
      }
    }
    const result = await this.client.publishOutboundText({
      tenantId: message.tenant_id,
      channelId: message.hubspot_channel_id,
      channelAccountId: message.hubspot_channel_account_id,
      messageId: message.id,
      senderPhone: message.sender_phone,
      recipientPhone: message.recipient_phone,
      text: message.text_body,
      timestamp: message.sent_at,
      senderActorId: agent ? `A-${agent}` : undefined,
      attachment: fileId
        ? { fileId, fileUsageType: hubSpotFileUsage(message.kind ?? "", Boolean(message.is_voice)) }
        : undefined,
    });

    if ("id" in result) {
      await this.pool.query(
        `update messages set hubspot_message_id = $2, hubspot_mirror_due_at = null, hubspot_mirror_uncertain = false
         where id = $1`, [message.id, result.id],
      );
    } else {
      const rejected = [400, 401, 403, 404, 422, 429].includes(result.httpStatus);
      await this.pool.query(
        `update messages set hubspot_mirror_uncertain = $2 where id = $1 and hubspot_message_id is null`,
        [message.id, message.was_uncertain || !rejected],
      );
      throw new Error(`HubSpot mirror HTTP ${result.httpStatus}`);
    }
    return true;
  }

  async disposition(tenantId: string, channelAccountId: string, hubspotMessageId: string, phone: string) {
    const { rows } = await this.pool.query<{ known: boolean; uncertain: boolean }>(
      `select
          coalesce(bool_or(m.hubspot_message_id = $2), false) as known,
          coalesce(bool_or(m.hubspot_mirror_uncertain and c.phone_e164 = any($3::text[])), false) as uncertain
       from channel_accounts ca
       join messages m on m.channel_account_id = ca.id and m.tenant_id = ca.tenant_id
       join contacts_map c on c.id = m.contact_id and c.tenant_id = m.tenant_id
       where ca.hubspot_channel_account_id = $1 and ca.tenant_id = $4
         and m.direction = 'outbound' and m.content_type in ('text', 'template', 'audio', 'image', 'document')
         and (m.integration_idempotency_id like 'card:%' or m.integration_idempotency_id like 'workflow:%')
         and (m.hubspot_message_id = $2 or m.hubspot_mirror_uncertain)`,
      [channelAccountId, hubspotMessageId, brazilianPhoneCandidates(metaDigitsToE164(phone)), tenantId],
    );
    if (rows[0]?.known) return "mirrored";
    return rows[0]?.uncertain ? "pending" : "native";
  }
}
