import { z } from "zod";
import type { WhatsAppCredentials } from "../../application/connect-whatsapp.js";

const whatsappScopes = ["whatsapp_business_management", "whatsapp_business_messaging"];
const requiredScopes = [...whatsappScopes, "business_management"];
const tokenInfo = z.object({
  data: z.object({
    app_id: z.string(), type: z.literal("SYSTEM_USER"), is_valid: z.literal(true),
    scopes: z.array(z.string()),
    granular_scopes: z.array(z.object({
      scope: z.string(), target_ids: z.array(z.union([z.string(), z.number().int().safe()])).optional(),
    })).optional(),
  }),
});
const asset = z.object({ id: z.string(), display_phone_number: z.string().optional() });
const subscription = z.object({ whatsapp_business_api_data: z.object({ id: z.string() }) });
const paging = z.object({
  next: z.string().optional(),
  cursors: z.object({ after: z.string().optional() }).optional(),
}).optional();

export class MetaDirectSetup {
  private readonly base: string;

  constructor(private readonly options: { appId: string; appSecret: string; apiVersion: string; fetch?: typeof fetch }) {
    this.base = `https://graph.facebook.com/${options.apiVersion}`;
  }

  async verify({ token, wabaId, businessId, phoneNumberId }: WhatsAppCredentials): Promise<string> {
    const debugUrl = new URL(`${this.base}/debug_token`);
    debugUrl.searchParams.set("input_token", token);
    const info = tokenInfo.safeParse(await this.request(debugUrl, `${this.options.appId}|${this.options.appSecret}`));
    if (!info.success || info.data.data.app_id !== this.options.appId ||
        !requiredScopes.every(scope => info.data.data.scopes.includes(scope)) ||
        info.data.data.granular_scopes?.some(({ scope, target_ids }) =>
          whatsappScopes.includes(scope) && target_ids && !target_ids.some(id => String(id) === wabaId))) {
      throw new Error("Meta system user token has the wrong app or insufficient permissions");
    }

    const waba = await this.findAsset(businessId, "owned_whatsapp_business_accounts", "id", wabaId, token);
    if (!waba) throw new Error("The Meta business does not own the requested WABA");

    const number = await this.findAsset(wabaId, "phone_numbers", "id,display_phone_number", phoneNumberId, token);
    if (!number?.display_phone_number) throw new Error("The WABA does not include the requested phone number");
    return number.display_phone_number;
  }

  async subscribeApp(wabaId: string, token: string): Promise<void> {
    const url = new URL(`${this.base}/${encodeURIComponent(wabaId)}/subscribed_apps`);
    // Re-subscribing without an override can reset a callback already configured in Meta.
    const existing = await this.findRecord(new URL(url), token, subscription,
      item => item.whatsapp_business_api_data.id === this.options.appId);
    if (existing) return;
    const body = z.object({ success: z.literal(true) }).safeParse(await this.request(url, token, "POST"));
    if (!body.success) throw new Error("Meta app subscription was not confirmed");
  }

  private findAsset(parentId: string, edge: string, fields: string, targetId: string, token: string) {
    const url = new URL(`${this.base}/${encodeURIComponent(parentId)}/${edge}`);
    url.searchParams.set("fields", fields);
    return this.findRecord(url, token, asset, item => item.id === targetId);
  }

  private async findRecord<T>(url: URL, token: string, item: z.ZodType<T>, matches: (record: T) => boolean) {
    const schema = z.object({ data: z.array(item), paging });
    const seen = new Set<string>();
    for (let page = 0; page < 100; page++) {
      const parsed = schema.safeParse(await this.request(url, token));
      if (!parsed.success) throw new Error("Invalid Meta asset response");
      const body = parsed.data;
      const match = body.data.find(matches);
      if (match || !body.paging?.next) return match;
      const cursor = body.paging.cursors?.after;
      if (!cursor || seen.has(cursor)) throw new Error("Invalid Meta asset pagination");
      seen.add(cursor);
      url.searchParams.set("after", cursor);
    }
    throw new Error("Meta asset pagination limit exceeded");
  }

  private async request(url: URL, authorization: string, method = "GET"): Promise<unknown> {
    try {
      const response = await (this.options.fetch ?? fetch)(url, {
        method, headers: { Authorization: `Bearer ${authorization}` },
        redirect: "error", signal: AbortSignal.timeout(10000),
      });
      if (response.ok) return await response.json();
      await response.body?.cancel().catch(() => {});
    } catch {
      // Fetch errors may include the credential-bearing URL or response body.
    }
    throw new Error("Meta setup request failed");
  }
}
