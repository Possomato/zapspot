import { MetaConnectionRevokedError } from "../../ports/meta-client.js";
import { z } from "zod";

const templatePage = z.object({
  data: z.array(z.object({
    id: z.string(), name: z.string(), language: z.string(), category: z.string(),
    status: z.string(), components: z.array(z.object({ type: z.string(), text: z.string().optional() })),
  })),
  paging: z.object({ next: z.string().optional(), cursors: z.object({ after: z.string().optional() }).optional() }).optional(),
});

export function supportedWorkflowTemplate(template: z.infer<typeof templatePage>["data"][number]) {
  if (template.status !== "APPROVED" || template.category !== "UTILITY") return [];
  if (template.components.some(({ type, text }) =>
    !["BODY", "FOOTER"].includes(type) || !text || /\{\{/.test(text))) return [];
  const body = template.components.find(component => component.type === "BODY")?.text;
  if (!body) return [];
  return [{ id: template.id, name: template.name, language: template.language,
    text: template.components.map(component => component.text).join("\n") }];
}

export class WhatsAppWorkflowTemplates {
  constructor(private readonly version: string, private readonly token: string,
    private readonly origin = "https://graph.facebook.com",
    private readonly onAuthorizationFailure?: (phoneNumberId: string) => Promise<void>) {}

  private async request(path: string, body?: unknown, phoneNumberId?: string) {
    const response = await fetch(new URL(path, this.origin), {
      method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(7000),
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401 && phoneNumberId && this.onAuthorizationFailure) {
      await response.body?.cancel().catch(() => {});
      await this.onAuthorizationFailure(phoneNumberId);
      throw new MetaConnectionRevokedError();
    }
    if (!response.ok) throw new Error(`Meta template operation HTTP ${response.status}`);
    return response.json() as Promise<unknown>;
  }

  async page(wabaId: string, query?: string, after?: string) {
    const params = new URLSearchParams({
      fields: "id,name,language,category,status,components", status: "APPROVED",
      category: "UTILITY", limit: "25",
    });
    if (query) params.set("name_or_content", query);
    if (after) params.set("after", after);
    const page = templatePage.parse(await this.request(
      `/${this.version}/${encodeURIComponent(wabaId)}/message_templates?${params}`));
    return { templates: page.data.flatMap(supportedWorkflowTemplate),
      after: page.paging?.next ? page.paging.cursors?.after : undefined };
  }

  async find(wabaId: string, id: string, name: string, language: string) {
    const params = new URLSearchParams({
      fields: "id,name,language,category,status,components", name, language, limit: "25",
    });
    const page = templatePage.parse(await this.request(
      `/${this.version}/${encodeURIComponent(wabaId)}/message_templates?${params}`));
    return page.data.flatMap(supportedWorkflowTemplate)
      .find(template => template.id === id && template.name === name && template.language === language);
  }

  async send(phoneNumberId: string, to: string, template: { name: string; language: string }) {
    const data = await this.request(`/${this.version}/${encodeURIComponent(phoneNumberId)}/messages`, {
      messaging_product: "whatsapp", to, type: "template",
      template: { name: template.name, language: { code: template.language } },
    }, phoneNumberId);
    const message = z.object({ id: z.string().min(1) });
    return z.object({ messages: z.tuple([message]).rest(message) }).parse(data).messages[0].id;
  }
}
