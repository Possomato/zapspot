import type { Pool } from "pg";
import type PgBoss from "pg-boss";
import type { RealMetaClient } from "../meta/real-meta-client.js";
import { PgBossJobQueue } from "../queue/pgboss-job-queue.js";
import { detectWhatsAppMedia } from "../../domain/whatsapp-media.js";
import { transcodeRecording } from "../media/transcode-recording.js";
import { QUEUE_TOPICS } from "../../queue/topics.js";
import type { CardReplyInput, CardReplyStatus, CardUploadScope } from "../../routes/contact-whatsapp-card.js";

export class PostgresCardMedia {
  constructor(
    private readonly pool: Pool,
    private readonly boss: PgBoss,
    private readonly metaFor: (encryptedToken: string) => Pick<RealMetaClient, "uploadMedia" | "sendMediaMessage">,
    private readonly billingAllowed?: (tenantId: string) => Promise<boolean>,
  ) {}

  async stage(scope: CardUploadScope, bytes: Buffer, name: string, recording = false): Promise<boolean> {
    const original = detectWhatsAppMedia(bytes);
    const converted = recording && !original ? await transcodeRecording(bytes) : null;
    const contents = converted ?? bytes;
    const type = converted ? detectWhatsAppMedia(converted) : original;
    if (!type || (recording && type.mimeType !== "audio/ogg")) return false;
    const resolvedName = converted ? name.replace(/\.webm$/i, "") + ".ogg" : name;
    const filename = resolvedName.replace(/[\u0000-\u001f\u007f/\\]/g, "_").trim().slice(0, 160) || "anexo";
    await this.pool.query("delete from staged_whatsapp_uploads where expires_at <= now()");
    const result = await this.pool.query(
      `insert into staged_whatsapp_uploads
         (id, tenant_id, hubspot_contact_id, hubspot_user_id, kind, mime_type, filename, bytes, is_voice)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (id) do nothing`,
      [scope.uploadId, scope.tenantId, scope.contactId, scope.userId, type.kind, type.mimeType, filename, contents, recording],
    );
    return result.rowCount === 1;
  }

  async staged(scope: CardUploadScope): Promise<{ filename: string; kind: string } | null> {
    const result = await this.pool.query<{ filename: string; kind: string }>(
      `select filename, kind from staged_whatsapp_uploads where id=$1 and tenant_id=$2
       and hubspot_contact_id=$3 and hubspot_user_id=$4 and expires_at>now()`,
      [scope.uploadId, scope.tenantId, scope.contactId, scope.userId],
    );
    return result.rows[0] ?? null;
  }

  async recordedSendStatus(scope: CardUploadScope): Promise<"pending" | "sent" | "failed" | null> {
    const key = `card:${scope.userId}:${scope.contactId}:${scope.uploadId}`;
    const result = await this.pool.query<{ status: string }>(
      `select status from messages where tenant_id=$1 and integration_idempotency_id=$2
       and direction='outbound' and content_type='audio'`,
      [scope.tenantId, key],
    );
    const status = result.rows[0]?.status;
    if (!status) return null;
    return status === "failed" ? "failed" : status === "queued" ? "pending" : "sent";
  }

  async stagePart(scope: CardUploadScope, part: number, totalBytes: number, filename: string, bytes: Buffer) {
    const args = [scope.tenantId, scope.contactId, scope.userId, scope.uploadId];
    if (await this.staged(scope)) return "complete" as const;
    if (part === 0) await this.pool.query("delete from whatsapp_upload_parts where expires_at<=now()");
    await this.pool.query(
      `insert into whatsapp_upload_parts (tenant_id,contact_id,user_id,upload_id,part,total_bytes,bytes)
       values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing`,
      [...args, part, totalBytes, bytes],
    );
    if ((part + 1) * 524288 < totalBytes) return "stored" as const;
    const upload = await this.pool.query<{ bytes: Buffer }>(
      `select string_agg(bytes, ''::bytea order by part) as bytes from whatsapp_upload_parts
       where tenant_id=$1 and contact_id=$2 and user_id=$3 and upload_id=$4
         and total_bytes=$5 and expires_at>now()
       having count(*)=$6 and max(part)=$6-1 and sum(octet_length(bytes))=$5`,
      [...args, totalBytes, part + 1],
    );
    const assembled = upload.rows[0]?.bytes;
    if (!assembled) return (await this.staged(scope)) ? "complete" as const : "invalid" as const;
    const accepted = await this.stage(scope, assembled, filename);
    await this.pool.query(
      "delete from whatsapp_upload_parts where tenant_id=$1 and contact_id=$2 and user_id=$3 and upload_id=$4",
      args,
    );
    return accepted || await this.staged(scope) ? "complete" as const : "invalid" as const;
  }

  async enqueue(input: CardReplyInput & { uploadId: string }): Promise<{ status: CardReplyStatus }> {
    const client = await this.pool.connect();
    const key = `card:${input.userId}:${input.contactId}:${input.uploadId}`;
    const args = [input.uploadId, input.tenantId, input.contactId, input.userId];
    try {
      await client.query("begin");
      const stage = await client.query<{ kind: string }>(
        `select kind from staged_whatsapp_uploads where id=$1 and tenant_id=$2
         and hubspot_contact_id=$3 and hubspot_user_id=$4 and expires_at>now() for update`, args,
      );
      const saved = await client.query<{ status: string; text_body: string }>(
        `select status, text_body from messages where tenant_id=$1 and integration_idempotency_id=$2`,
        [input.tenantId, key],
      );
      const previous = saved.rows[0];
      if (previous || !stage.rows[0]) {
        await client.query("commit");
        if (!previous || previous.text_body !== input.text) return { status: "conflict" };
        return { status: previous.status === "failed" ? "failed" : previous.status === "queued" ? "pending" : "sent" };
      }
      if (input.text && (stage.rows[0].kind === "audio" || [...input.text].length > 1024)) {
        await client.query("commit");
        return { status: "conflict" };
      }
      const inserted = await client.query<{ id: string }>(
        `with target as (
           select ca.id, c.id as contact_id
           from channel_accounts ca
           join meta_waba_connections w on w.id=ca.meta_waba_connection_id and w.tenant_id=ca.tenant_id
           join contacts_map c on c.tenant_id=ca.tenant_id and c.hubspot_contact_id=$3
           where ca.tenant_id=$2 and w.status='active'
         ), claimed as (
           insert into messages (tenant_id,channel_account_id,contact_id,direction,
             integration_idempotency_id,content_type,text_body)
           select $2,t.id,t.contact_id,'outbound',$4,s.kind,$5 from target t
           join staged_whatsapp_uploads s on s.id=$1
           where (select count(*) from target)=1 and exists (
             select 1 from conversations v where v.tenant_id=$2 and v.channel_account_id=t.id
               and v.contact_id=t.contact_id and v.window_open_until>now()
           )
           returning id
         )
         insert into message_attachments (message_id,kind,mime_type,filename,size_bytes,private_bytes,is_voice)
         select c.id,s.kind,s.mime_type,s.filename,octet_length(s.bytes),s.bytes,s.is_voice
         from claimed c join staged_whatsapp_uploads s on s.id=$1 returning message_id as id`,
        [input.uploadId, input.tenantId, input.contactId, key, input.text],
      );
      const id = inserted.rows[0]?.id;
      if (!id) {
        await client.query("commit");
        return { status: "window_closed" };
      }
      await client.query("delete from staged_whatsapp_uploads where id=$1", [input.uploadId]);
      await new PgBossJobQueue(this.boss, client).publish(QUEUE_TOPICS.CARD_MEDIA_SEND, { id });
      await client.query("commit");
      return { status: "pending" };
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }

  async send(id: string): Promise<void> {
    const claimed = await this.pool.query(
      `update messages set error_json='{"reason":"media_send_started"}'
       where id=$1 and direction='outbound' and status='queued'
         and content_type in ('audio','image','document') and error_json is null returning id`, [id],
    );
    if (!claimed.rowCount) return;
    let wamid: string;
    try {
      const result = await this.pool.query<{
        kind: "image" | "audio" | "document"; filename: string; mime_type: string; bytes: Buffer;
        is_voice: boolean; caption: string; tenant_id: string; phone_e164: string; phone_number_id: string; access_token_enc: string;
      }>(`select a.kind,a.filename,a.mime_type,a.private_bytes as bytes,a.is_voice,m.text_body as caption,
                m.tenant_id,c.phone_e164,w.phone_number_id,w.access_token_enc
         from messages m join message_attachments a on a.message_id=m.id
         join contacts_map c on c.id=m.contact_id and c.tenant_id=m.tenant_id
         join channel_accounts ca on ca.id=m.channel_account_id and ca.tenant_id=m.tenant_id
         join meta_waba_connections w on w.id=ca.meta_waba_connection_id and w.tenant_id=m.tenant_id
         join tenants t on t.id=m.tenant_id and t.status='active'
         join conversations v on v.channel_account_id=ca.id and v.contact_id=c.id and v.tenant_id=m.tenant_id
         where m.id=$1 and w.status='active' and v.window_open_until>now()`, [id]);
      const row = result.rows[0];
      if (!row || !/^\+[1-9]\d{5,14}$/.test(row.phone_e164)) throw new Error("Media destination unavailable");
      if (this.billingAllowed && !await this.billingAllowed(row.tenant_id)) throw new Error("Subscription inactive");
      const meta = this.metaFor(row.access_token_enc);
      const mediaId = await meta.uploadMedia({
        phoneNumberId: row.phone_number_id, filename: row.filename,
        file: new Blob([new Uint8Array(row.bytes)], { type: row.mime_type }),
      });
      const window = await this.pool.query(
        `select 1 from messages m join conversations v on v.tenant_id=m.tenant_id
         and v.channel_account_id=m.channel_account_id and v.contact_id=m.contact_id
         join tenants t on t.id=m.tenant_id and t.status='active'
         join channel_accounts ca on ca.id=m.channel_account_id and ca.tenant_id=m.tenant_id
         join meta_waba_connections w on w.id=ca.meta_waba_connection_id and w.tenant_id=m.tenant_id
         where m.id=$1 and v.window_open_until>now() and w.status='active' and w.access_token_enc=$2`, [id, row.access_token_enc],
      );
      if (!window.rowCount) throw new Error("Media reply is no longer available");
      if (this.billingAllowed && !await this.billingAllowed(row.tenant_id)) throw new Error("Subscription inactive");
      ({ wamid } = await meta.sendMediaMessage({
        phoneNumberId: row.phone_number_id, to: row.phone_e164, mediaId, type: row.kind,
        caption: row.caption || undefined, filename: row.filename,
        ...(row.kind === "audio" && row.is_voice ? { voice: true } : {}),
      }));
    } catch {
      await this.pool.query(
        `update messages set status='failed',failed_at=now(),error_json='{"reason":"unconfirmed_meta_send"}' where id=$1`, [id],
      );
      return;
    }
    await this.pool.query(
      "update messages set status='sent',wamid=$2,sent_at=now(),error_json=null where id=$1", [id, wamid],
    );
  }
}
