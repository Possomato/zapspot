import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { brazilianPhoneCandidates } from "../../domain/phone.js";
import type { MetaClient } from "../../ports/meta-client.js";
import type { CardReplyInput, CardReplyStatus, CardTemplate, CardTemplateInput, CardTemplatePage,
  CardTemplateConsentStatus, CardTemplateScope, CardTemplateStatus } from "../../routes/contact-whatsapp-card.js";
import type { WhatsAppWorkflowTemplates } from "../meta/whatsapp-workflow-templates.js";

type TemplateClient = Pick<WhatsAppWorkflowTemplates, "page" | "find" | "send">;
const previewHash = (text: string) => createHash("sha256").update(text).digest("hex");

function isValidPhone(phone: string | null): phone is string {
  return phone !== null && /^\+[1-9]\d{5,14}$/.test(phone);
}

export class PostgresContactCardReplies {
  constructor(
    private readonly pool: Pool,
    private readonly metaClientFor: (encryptedToken: string) => MetaClient,
    private readonly templatesFor?: (encryptedToken: string) => TemplateClient,
  ) {}

  private async target({ tenantId, contactId }: CardTemplateScope, db: Pick<Pool, "query"> = this.pool) {
    const { rows } = await db.query<{
      channel_id: string; contact_id: string | null; phone_e164: string | null; opt_in: boolean | null;
      opted_out: boolean | null;
      phone_number_id: string; waba_id: string; access_token_enc: string;
    }>(
      `select ca.id as channel_id, c.id as contact_id, c.phone_e164, c.opt_in,
         (not c.opt_in and c.opt_in_updated_at is not null) as opted_out,
         w.phone_number_id, w.waba_id, w.access_token_enc
       from channel_accounts ca
       join meta_waba_connections w on w.id = ca.meta_waba_connection_id and w.tenant_id = ca.tenant_id
       left join contacts_map c on c.tenant_id = ca.tenant_id and c.hubspot_contact_id = $2
       where ca.tenant_id = $1 and w.status = 'active'
       limit 2`,
      [tenantId, contactId],
    );
    const target = rows[0];
    if (rows.length !== 1 || !target || !/^\d+$/.test(target.phone_number_id)) return undefined;
    return target;
  }

  async listTemplates(scope: CardTemplateScope, after?: string): Promise<CardTemplatePage> {
    const target = await this.target(scope);
    if (!target || !this.templatesFor) return { templates: [], canSend: false, contactAvailable: false };
    const page = await this.templatesFor(target.access_token_enc).page(target.waba_id, undefined, after);
    const templates: CardTemplate[] = page.templates.map(template => ({ ...template, previewHash: previewHash(template.text) }));
    const contactAvailable = target.contact_id !== null && isValidPhone(target.phone_e164) &&
      (!scope.crmPhone || target.phone_e164 === scope.crmPhone);
    const consentPhone = !target.opt_in && !target.opted_out && scope.crmPhone &&
      (target.contact_id === null || contactAvailable) ? scope.crmPhone : undefined;
    return { templates, canSend: contactAvailable && target.opt_in === true, contactAvailable, after: page.after,
      ...(consentPhone ? { consentPhone } : {}), ...(target.opted_out ? { optedOut: true } : {}) };
  }

  async registerTemplateConsent(scope: CardTemplateScope & { crmPhone: string; userId: string }): Promise<CardTemplateConsentStatus> {
    const { tenantId, contactId, crmPhone, userId } = scope;
    if (!isValidPhone(crmPhone)) return "no_conversation";
    const db = await this.pool.connect();
    try {
      await db.query("begin");
      await db.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`card-consent:${tenantId}:${contactId}`]);
      const target = await this.target(scope, db);
      let status: CardTemplateConsentStatus = "no_conversation";
      if (target?.opted_out) {
        status = "opted_out";
      } else if (target && (target.contact_id === null || target.phone_e164 === crmPhone)) {
        const { rowCount } = await db.query(
          `insert into contacts_map
             (tenant_id, hubspot_contact_id, phone_e164, opt_in, opt_in_updated_at, opt_in_by_user_id)
           select $1, $2, $3, true, now(), $4
           where not exists (
             select 1 from contacts_map where tenant_id = $1 and phone_e164 = any($5::text[])
               and (hubspot_contact_id <> $2 or phone_e164 <> $3)
           )
           on conflict (tenant_id, phone_e164) where phone_e164 is not null do update set
             opt_in = true,
             opt_in_updated_at = coalesce(contacts_map.opt_in_updated_at, excluded.opt_in_updated_at),
             opt_in_by_user_id = case when contacts_map.opt_in then contacts_map.opt_in_by_user_id
                                     else excluded.opt_in_by_user_id end,
             updated_at = case when contacts_map.opt_in then contacts_map.updated_at else now() end
           where contacts_map.hubspot_contact_id = excluded.hubspot_contact_id
             and (contacts_map.opt_in or contacts_map.opt_in_updated_at is null)`,
          [tenantId, contactId, crmPhone, userId, brazilianPhoneCandidates(crmPhone)],
        );
        status = rowCount ? "recorded" : "phone_conflict";
      }
      await db.query("commit");
      return status;
    } catch (error) {
      await db.query("rollback");
      throw error;
    } finally {
      db.release();
    }
  }

  async sendTemplate(input: CardTemplateInput): Promise<{ status: CardTemplateStatus }> {
    const target = await this.target(input);
    if (!target?.contact_id || !isValidPhone(target.phone_e164) ||
        (input.crmPhone && target.phone_e164 !== input.crmPhone) || !this.templatesFor) {
      return { status: "no_conversation" };
    }
    const { template } = input;
    const key = `card:${input.userId}:${input.contactId}:${input.requestId}`;
    const scope = [input.tenantId, target.channel_id, target.contact_id, key];
    const previous = async (): Promise<{ status: CardTemplateStatus } | undefined> => {
      const { rows: [saved] } = await this.pool.query<{
        status: string; text_body: string | null; template_name: string | null; template_language: string | null;
      }>(
        `select status, text_body, template_name, template_language from messages
         where tenant_id = $1 and channel_account_id = $2 and contact_id = $3 and integration_idempotency_id = $4`,
        scope,
      );
      if (!saved) return undefined;
      if (saved.template_name !== template.name || saved.template_language !== template.language ||
          saved.text_body === null || previewHash(saved.text_body) !== template.previewHash) return { status: "conflict" };
      if (saved.status === "failed") return { status: "failed" };
      return { status: saved.status === "queued" ? "pending" : "sent" };
    };
    const saved = await previous();
    if (saved) return saved;
    if (!target.opt_in) return { status: "consent_missing" };
    const client = this.templatesFor(target.access_token_enc);
    const approved = await client.find(target.waba_id, template.id, template.name, template.language);
    if (!approved) return { status: "template_unavailable" };
    if (previewHash(approved.text) !== template.previewHash) return { status: "template_changed" };

    const { rows: [claim] } = await this.pool.query<{ id: string }>(
      `insert into messages (tenant_id, channel_account_id, contact_id, direction, status,
          integration_idempotency_id, content_type, text_body, template_name, template_language)
       select $1, $2, $3, 'outbound', 'queued', $4, 'template', $5, $6, $7
       where exists (
         select 1 from contacts_map c join channel_accounts ca on ca.tenant_id = c.tenant_id
         join meta_waba_connections w on w.id = ca.meta_waba_connection_id and w.tenant_id = c.tenant_id
         where c.tenant_id = $1 and ca.id = $2 and c.id = $3 and c.opt_in and c.phone_e164 = $8
           and w.status = 'active' and w.waba_id = $9 and w.phone_number_id = $10
       )
       on conflict (channel_account_id, integration_idempotency_id) do nothing returning id`,
      [...scope, approved.text, approved.name, approved.language, target.phone_e164, target.waba_id, target.phone_number_id],
    );
    if (!claim) return await previous() ?? { status: "consent_missing" };
    let wamid: string;
    try {
      wamid = await client.send(target.phone_number_id, target.phone_e164, approved);
    } catch {
      await this.pool.query(
        `update messages set status = 'failed', failed_at = now(), error_json = '{"reason":"unconfirmed_meta_send"}'
         where id = $1`, [claim.id],
      );
      return { status: "failed" };
    }
    await this.pool.query("update messages set status = 'sent', wamid = $2, sent_at = now() where id = $1", [claim.id, wamid]);
    return { status: "sent" };
  }

  async sendReply(input: CardReplyInput): Promise<{ status: CardReplyStatus }> {
    const { tenantId, contactId, userId, requestId, text } = input;
    const target = await this.target(input);
    if (!target?.contact_id || !isValidPhone(target.phone_e164)) return { status: "no_conversation" };

    // The CRM user is recorded in the key. An existing reservation is observed, never retried.
    const key = `card:${userId}:${contactId}:${requestId}`;
    const params = [tenantId, target.channel_id, target.contact_id, key, text];
    const claim = await this.pool.query<{ id: string }>(
      `insert into messages (
         tenant_id, channel_account_id, contact_id, direction, status,
         integration_idempotency_id, content_type, text_body
       )
       select $1, $2, $3, 'outbound', 'queued', $4, 'text', $5
       where exists (
         select 1 from conversations
         where tenant_id = $1 and channel_account_id = $2 and contact_id = $3 and window_open_until > now()
       )
       on conflict (channel_account_id, integration_idempotency_id) do nothing
       returning id`,
      params,
    );
    const id = claim.rows[0]?.id;
    if (!id) {
      const result = await this.pool.query<{ status: string; text_body: string; content_type: string }>(
        `select status, text_body, content_type from messages
         where tenant_id = $1 and channel_account_id = $2 and contact_id = $3 and integration_idempotency_id = $4`,
        params.slice(0, 4),
      );
      const saved = result.rows[0];
      if (!saved) return { status: "window_closed" };
      if (saved.content_type !== "text" || saved.text_body !== text) return { status: "conflict" };
      if (saved.status === "failed") return { status: "failed" };
      return { status: saved.status === "queued" ? "pending" : "sent" };
    }

    let wamid: string;
    try {
      ({ wamid } = await this.metaClientFor(target.access_token_enc).sendTextMessage({
        phoneNumberId: target.phone_number_id, to: target.phone_e164, body: text,
      }));
    } catch {
      await this.pool.query(
        `update messages set status = 'failed', failed_at = now(), error_json = '{"reason":"unconfirmed_meta_send"}'
         where id = $1`,
        [id],
      );
      return { status: "failed" };
    }
    await this.pool.query(
      `update messages set status = 'sent', wamid = $2, sent_at = now() where id = $1`,
      [id, wamid],
    );
    return { status: "sent" };
  }
}
