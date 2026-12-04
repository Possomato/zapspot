import { createHash } from "node:crypto";
import Fastify from "fastify";
import type { Pool } from "pg";
import type PgBoss from "pg-boss";
import type { WhatsAppWorkflowTemplates } from "../../src/adapters/meta/whatsapp-workflow-templates.js";
import { describe, expect, it, vi } from "vitest";
import { supportedWorkflowTemplate } from "../../src/adapters/meta/whatsapp-workflow-templates.js";
import { registerRawBodyCapture } from "../../src/plugins/raw-body.js";
import { registerWorkflowSendTemplate, type WorkflowSendExecution } from "../../src/routes/workflow-send-template.js";
import { WorkflowSendTemplate } from "../../src/workers/workflow-send-template.js";
import { contactPropertyValues } from "../../src/adapters/hubspot/zapspot-contact-properties.js";

describe("workflow WhatsApp templates", () => {
  it("offers approved plain utility templates and excludes unsupported components", () => {
    const template = { id: "1", name: "service", language: "pt_BR", status: "APPROVED", category: "UTILITY",
      components: [{ type: "BODY", text: "Seu atendimento foi atualizado." }] };
    expect(supportedWorkflowTemplate(template)).toHaveLength(1);
    expect(supportedWorkflowTemplate({ ...template, status: "PAUSED" })).toEqual([]);
    expect(supportedWorkflowTemplate({ ...template, components: [{ type: "BODY", text: "Olá {{1}}" }] })).toEqual([]);
    expect(supportedWorkflowTemplate({ ...template, category: "MARKETING" })).toEqual([]);
  });

  it("ignores automated messages for the team SLA", () => {
    const start = new Date("2026-11-25T12:00:00Z");
    const now = start.getTime() + 48 * 3600000;
    const values = contactPropertyValues([
      { direction: "inbound", content_type: "text", text_body: "Olá", happened_at: start },
      { direction: "outbound", content_type: "template", text_body: "Aviso", happened_at: new Date(now), automated: true },
    ], null, true);
    expect(values.zapspot_conversation_status).toBe("waiting_for_team");
    expect(values.zapspot_waiting_since).toBe(start.toISOString());
    expect(values.zapspot_first_reply_minutes).toBe("");
    expect(values.zapspot_recent_messages).toContain("Automação");
  });

  it("queues only a signed contact execution and blocks it for callback completion", async () => {
    const app = Fastify();
    registerRawBodyCapture(app);
    const enqueue = vi.fn(async () => {});
    registerWorkflowSendTemplate(app, { origin: "https://zapspot.example", secret: "fake-secret",
      options: async () => ({ options: [], searchable: true }), enqueue });
    try {
      const url = "/workflow-actions/send-template";
      const payload = JSON.stringify({ callbackId: "ap-1", origin: { portalId: 1 },
        context: { source: "WORKFLOWS", workflowId: 2 }, object: { objectId: 3, objectType: "CONTACT" },
        inputFields: { template: "1:service:pt_BR" } });
      const headers = { "content-type": "application/json" };
      expect((await app.inject({ method: "POST", url, payload, headers })).statusCode).toBe(401);
      const signature = createHash("sha256").update("fake-secretPOSThttps://zapspot.example" + url + payload).digest("hex");
      const accepted = await app.inject({ method: "POST", url, payload, headers: {
        ...headers, "x-hubspot-signature-version": "v2", "x-hubspot-signature": signature,
      } });
      expect(accepted.statusCode).toBe(200);
      expect(accepted.json().outputFields.hs_execution_state).toBe("BLOCK");
      expect(enqueue).toHaveBeenCalledTimes(1);
      const freeTextUrl = "/workflow-actions/send-free-text";
      for (const [text, status] of [["Olá\nTudo certo?", 200], [" ", 400], ["a".repeat(4097), 400]] as const) {
        const textPayload = JSON.stringify({ ...JSON.parse(payload), inputFields: { text } });
        const signature = createHash("sha256").update("fake-secretPOSThttps://zapspot.example" + freeTextUrl + textPayload).digest("hex");
        const response = await app.inject({ method: "POST", url: freeTextUrl, payload: textPayload, headers: {
          ...headers, "x-hubspot-signature-version": "v2", "x-hubspot-signature": signature,
        } });
        expect(response.statusCode).toBe(status);
      }
      expect(enqueue).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });
  it("checks consent and the free-text window and deduplicates each execution", async () => {
    let consent = false;
    let windowOpen = false;
    let optedOut = false;
    const reservations = new Map<string, { id: string; status: string }>();
    const query = vi.fn(async (sql: string, params: unknown[]) => {
      if (sql.includes("from tenants")) return { rows: [{
        tenant_id: "tenant", channel_id: "channel", waba_id: "11", phone_number_id: "12", access_token_enc: "fake",
      }] };
      if (sql.includes("from contacts_map") && sql.includes("limit 2")) {
        return { rows: [{ id: "contact", phone_e164: "+15551234567", opt_in: consent }] };
      }
      if (sql.includes("workflowCallback") && sql.startsWith("select")) {
        const reservation = reservations.get(String(params[3]));
        return { rows: reservation ? [{ status: reservation.status }] : [] };
      }
      if (sql.startsWith("insert into messages")) {
        if (params[9] === "text") {
          expect(sql).toContain("window_open_until > now()");
          if (!windowOpen || optedOut) return { rows: [] };
        }
        const key = String(params[7]);
        if (reservations.has(key)) return { rows: [] };
        const reservation = { id: `message-${reservations.size + 1}`, status: "queued" };
        reservations.set(key, reservation);
        return { rows: [{ id: reservation.id }] };
      }
      if (sql.includes("as opted_out")) return { rows: [{ open: windowOpen, opted_out: optedOut }] };
      if (sql.startsWith("update messages")) {
        const reservation = [...reservations.values()].find(row => row.id === params[0]);
        if (reservation) reservation.status = "sent";
      }
      return { rows: [] };
    });
    const send = vi.fn(async () => "wamid.test");
    const sendTextMessage = vi.fn(async () => ({ wamid: "wamid.text" }));
    const find = vi.fn(async () => ({ name: "service", language: "pt_BR", text: "Aviso" }));
    const callbacks: { result: string; reason: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url, options) => {
      callbacks.push(JSON.parse(options.body).outputFields);
      return new Response(null, { status: 204 });
    }));
    const workflow = new WorkflowSendTemplate({
      pool: { query } as unknown as Pool, boss: {} as PgBoss, portalId: "1", appId: "app",
      automationVersion: "2026-09", tokens: { getValidAccessToken: async () => "fake" },
      clientFor: () => ({ find, send }) as unknown as WhatsAppWorkflowTemplates,
      textClientFor: () => ({ sendTextMessage }),
    });
    const execution: WorkflowSendExecution = {
      callbackId: "ap-123", origin: { portalId: "1" }, context: { source: "WORKFLOWS" },
      object: { objectId: "3", objectType: "CONTACT" },
      inputFields: { template: "1:service:pt_BR" },
    };
    try {
      await workflow.run({ ...execution, callbackId: "ap-no-consent" });
      expect(callbacks[0]?.reason).toBe("consent_missing");
      expect(send).not.toHaveBeenCalled();
      consent = true;
      await workflow.run(execution);
      await workflow.run(execution);
      await workflow.run({ ...execution, callbackId: "ap-other-enrollment" });
      expect(callbacks.map(({ result }) => result)).toEqual(["ignored", "accepted", "accepted", "accepted"]);
      expect(send).toHaveBeenCalledTimes(2);

      const text = { ...execution, callbackId: "ap-text", inputFields: { text: "Olá! Como posso ajudar?" } };
      consent = false;
      await workflow.run(text);
      expect(callbacks.at(-1)?.reason).toBe("window_closed");
      expect(sendTextMessage).not.toHaveBeenCalled();
      windowOpen = true;
      optedOut = true;
      await workflow.run({ ...text, callbackId: "ap-opted-out" });
      expect(callbacks.at(-1)?.reason).toBe("opted_out");
      expect(sendTextMessage).not.toHaveBeenCalled();
      optedOut = false;
      const openExecution = { ...text, callbackId: "ap-open" };
      await workflow.run(openExecution);
      await workflow.run(openExecution);
      expect(callbacks.at(-1)?.result).toBe("accepted");
      expect(sendTextMessage).toHaveBeenCalledTimes(1);
      expect(sendTextMessage).toHaveBeenCalledWith({ phoneNumberId: "12", to: "+15551234567", body: text.inputFields.text });
    } finally {
      vi.unstubAllGlobals();
    }
  });

});
