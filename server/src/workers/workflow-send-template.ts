import { createHash } from "node:crypto";
import type PgBoss from "pg-boss";
import type { Pool } from "pg";
import { WhatsAppWorkflowTemplates } from "../adapters/meta/whatsapp-workflow-templates.js";
import { QUEUE_TOPICS } from "../queue/topics.js";
import type { WorkflowSendExecution, WorkflowTemplateRoutes } from "../routes/workflow-send-template.js";
import type { MetaClient } from "../ports/meta-client.js";
import type { HubSpotTokenStore } from "../ports/hubspot-token-store.js";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
type Channel = {
  tenant_id: string; channel_id: string; waba_id: string; phone_number_id: string; access_token_enc: string;
};

type Outcome = { result: "accepted" | "ignored" | "failed"; reason: string };
const ignored = (reason: string): Outcome => ({ result: "ignored", reason });

export class WorkflowSendTemplate {
  constructor(private readonly config: {
    portalId: string; appId: string; pool: Pool; boss: PgBoss; tokens: HubSpotTokenStore;
    automationVersion: string; clientFor: (encryptedToken: string) => WhatsAppWorkflowTemplates;
    billingAllowed?: (tenantId: string) => Promise<boolean>;
    textClientFor: (encryptedToken: string) => Pick<MetaClient, "sendTextMessage">;
  }) {}

  private async channel(portalId: string) {
    if (portalId !== this.config.portalId) return undefined;
    const { rows } = await this.config.pool.query<Channel>(
      `select t.id as tenant_id, ca.id as channel_id, w.waba_id, w.phone_number_id, w.access_token_enc
       from tenants t join channel_accounts ca on ca.tenant_id = t.id
       join meta_waba_connections w on w.id = ca.meta_waba_connection_id and w.tenant_id = t.id
       where t.hubspot_portal_id = $1 and t.hubspot_app_id = $2 and t.status = 'active' and w.status = 'active' limit 2`,
      [portalId, this.config.appId],
    );
    return rows.length === 1 ? rows[0] : undefined;
  }

  options: WorkflowTemplateRoutes["options"] = async (portalId, query, after) => {
    const channel = await this.channel(portalId);
    if (!channel || (this.config.billingAllowed && !await this.config.billingAllowed(channel.tenant_id))) return { options: [], searchable: true };
    const page = await this.config.clientFor(channel.access_token_enc).page(channel.waba_id, query, after);
    return {
      options: page.templates.map(template => ({
        label: `${template.name} · ${template.language}`, value: `${template.id}:${template.name}:${template.language}`,
        description: template.text.replace(/\s+/g, " ").slice(0, 160),
      })),
      after: page.after, searchable: true,
    };
  };

  enqueue: WorkflowTemplateRoutes["enqueue"] = async (execution) => {
    if (execution.origin.portalId !== this.config.portalId) throw new Error("Portal unavailable");
    const key = digest(`${execution.origin.portalId}:${execution.callbackId}`);
    const jobId = `${key.slice(0, 8)}-${key.slice(8, 12)}-${key.slice(12, 16)}-${key.slice(16, 20)}-${key.slice(20, 32)}`;
    await this.config.boss.send(QUEUE_TOPICS.WORKFLOW_TEMPLATE_SEND, execution, {
      id: jobId, retryLimit: 5, retryDelay: 15, retryBackoff: true,
    });
  };

  async run(execution: WorkflowSendExecution) {
    const channel = await this.channel(execution.origin.portalId);
    if (!channel) throw new Error("Workflow channel unavailable");
    const outcome = this.config.billingAllowed && !await this.config.billingAllowed(channel.tenant_id)
      ? ignored("subscription_inactive") : await this.send(execution, channel);
    const token = await this.config.tokens.getValidAccessToken(channel.tenant_id);
    const callback = await fetch(
      `https://api.hubapi.com/automation/actions/callbacks/${this.config.automationVersion}/${encodeURIComponent(execution.callbackId)}/complete`,
      { method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ outputFields: { ...outcome,
          hs_execution_state: outcome.result === "failed" ? "FAIL_CONTINUE" : "SUCCESS" } }),
      },
    );
    if (!callback.ok) throw new Error(`Workflow callback HTTP ${callback.status}`);
  }

  private async send(execution: WorkflowSendExecution, channel: Channel): Promise<Outcome> {
    const { pool } = this.config;
    const { rows } = await pool.query<{ id: string; phone_e164: string | null; opt_in: boolean }>(
      `select id, phone_e164, opt_in from contacts_map
       where tenant_id = $1 and hubspot_contact_id = $2 limit 2`,
      [channel.tenant_id, execution.object.objectId],
    );
    const contact = rows.length === 1 ? rows[0] : undefined;
    if (!contact?.phone_e164 || !/^\+[1-9]\d{5,14}$/.test(contact.phone_e164)) return ignored("contact_unavailable");
    const scope = [channel.tenant_id, channel.channel_id, contact.id];
    const callbackKey = digest(execution.callbackId);
    const previous = await pool.query<{ status: string }>(
      `select status from messages where tenant_id = $1 and channel_account_id = $2 and contact_id = $3
       and integration_idempotency_id like 'workflow:%' and error_json ->> 'workflowCallback' = $4 limit 1`,
      [...scope, callbackKey],
    );
    if (previous.rows[0]) return ["sent", "delivered", "read", "played"].includes(previous.rows[0].status)
      ? { result: "accepted", reason: "accepted_by_meta" }
      : { result: "failed", reason: "unconfirmed_meta_send" };
    let message: { body: string; templateName?: string; language?: string; send: () => Promise<string> };
    const fields = execution.inputFields;
    const phoneNumber = contact.phone_e164;
    if ("text" in fields) {
      message = {
        body: fields.text,
        send: async () => (await this.config.textClientFor(channel.access_token_enc).sendTextMessage({
          phoneNumberId: channel.phone_number_id, to: phoneNumber, body: fields.text,
        })).wamid,
      };
    } else {
      if (!contact.opt_in) return ignored("consent_missing");
      const [templateId, name, language] = fields.template.split(":");
      if (!templateId || !name || !language) return ignored("template_unavailable");
      const client = this.config.clientFor(channel.access_token_enc);
      const template = await client.find(channel.waba_id, templateId, name, language);
      if (!template) return ignored("template_unavailable");
      message = {
        body: template.text, templateName: template.name, language: template.language,
        send: () => client.send(channel.phone_number_id, phoneNumber, template),
      };
    }

    const claim = await pool.query<{ id: string }>(
      `insert into messages (tenant_id, channel_account_id, contact_id, direction, status,
         integration_idempotency_id, content_type, text_body, template_name, template_language, error_json)
       select $1, $2, $3, 'outbound', 'queued', $4, $10, $5, $6, $7,
         jsonb_build_object('workflowCallback', $8::text)
       where exists (
         select 1 from contacts_map where tenant_id = $1 and id = $3 and phone_e164 = $9
           and (opt_in or ($10 = 'text' and opt_in_updated_at is null))
       )
       and ($10 <> 'text' or exists (
         select 1 from conversations where tenant_id = $1 and channel_account_id = $2
           and contact_id = $3 and window_open_until > now()
       ))
       on conflict (channel_account_id, integration_idempotency_id) do nothing returning id`,
      [...scope, `workflow:${callbackKey}`, message.body, message.templateName ?? null, message.language ?? null,
        callbackKey, contact.phone_e164, "text" in fields ? "text" : "template"],
    );
    const reserved = claim.rows[0];
    if (!reserved) {
      if ("text" in fields) {
        const { rows: state } = await pool.query<{ open: boolean; opted_out: boolean }>(
          `select coalesce(v.window_open_until > now(), false) as open,
             (not c.opt_in and c.opt_in_updated_at is not null) as opted_out
           from contacts_map c
           left join conversations v on v.tenant_id = c.tenant_id and v.contact_id = c.id and v.channel_account_id = $2
           where c.tenant_id = $1 and c.id = $3`, scope);
        if (state[0]?.opted_out) return ignored("opted_out");
        if (!state[0]?.open) return ignored("window_closed");
      }
      return ignored("already_reserved_or_contact_changed");
    }

    let wamid: string;
    try {
      wamid = await message.send();
    } catch {
      await pool.query(
        `update messages set status = 'failed', failed_at = now(),
           error_json = error_json || '{"reason":"unconfirmed_meta_send"}'::jsonb where id = $1`, [reserved.id]);
      return { result: "failed", reason: "unconfirmed_meta_send" };
    }
    await pool.query("update messages set status = 'sent', sent_at = now(), wamid = $2 where id = $1", [reserved.id, wamid]);
    return { result: "accepted", reason: "accepted_by_meta" };
  }
}
