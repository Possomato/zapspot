import type {
  FindOrCreateContactByPhoneResult,
  HubSpotFileAttachment,
  HubSpotClient,
  HubSpotThreadTarget,
  PublishInboundMessageParams,
  PublishInboundMessageResult,
} from "../../ports/hubspot-client.js";
import type { HubSpotTokenStore } from "../../ports/hubspot-token-store.js";

export interface RealHubSpotClientOptions {
  /** Defaults to the real HubSpot API host; overridden in tests to point at a local fake server. */
  baseUrl?: string;
  customChannelsApiVersion: string;
  crmApiVersion: string;
  conversationsApiVersion?: string;
  tokenStore: HubSpotTokenStore;
}

export interface HubSpotInbox { id: string; name: string }

interface HubSpotChannelAccount {
  id: string; inboxId: string; authorized: boolean; archived: boolean;
  deliveryIdentifier?: { type: string; value: string };
}

interface HubSpotErrorBody {
  message?: string;
  category?: string;
}

/**
 * Real adapter for two HubSpot APIs. Per docs/architecture.md ("Fase 3") for the full
 * confirmed/assumed breakdown — summary here:
 *
 * - `publishInboundMessage`: endpoint, auth (OAuth Bearer) and most request fields are
 *   confirmed against the custom channels guide. The guide spells the sender field
 *   `senders[].deliverIdentifier`, but the real API rejects that ("required fields were not
 *   set: [deliveryIdentifier]", smoke test 2026-10-12) — `deliveryIdentifier` is correct.
 *   The RESPONSE body is undocumented anywhere in the guide; extracting
 *   `hubspotMessageId` from `data.id` is an assumption, to be confirmed by
 *   scripts/smoke/publish-inbound-message.ts.
 * - `findOrCreateContactByPhone`: endpoint paths and request shapes (search filterGroups,
 *   create's `properties` wrapper) are confirmed against the CRM search and contacts guides.
 *   That the `phone` property is the right property to filter/set on is the HubSpot-wide
 *   convention, not verified against a specific portal's property configuration (phone
 *   property internal names can be customized/overridden per account).
 */
export class RealHubSpotClient implements HubSpotClient {
  private readonly baseUrl: string;

  constructor(private readonly options: RealHubSpotClientOptions) {
    this.baseUrl = options.baseUrl ?? "https://api.hubapi.com";
  }

  async publishInboundMessage(params: PublishInboundMessageParams): Promise<PublishInboundMessageResult> {
    const token = await this.options.tokenStore.getValidAccessToken(params.tenantId);
    const url = `${this.baseUrl}/conversations/custom-channels/${this.options.customChannelsApiVersion}/${params.channelId}/messages`;

    const response = await fetch(url, {
      method: "POST",
      headers: this.bearerHeaders(token),
      body: JSON.stringify({
        text: params.text,
        channelAccountId: params.channelAccountId,
        integrationIdempotencyId: params.integrationIdempotencyId,
        messageDirection: "INCOMING",
        senders: [{ deliveryIdentifier: params.senderDeliveryIdentifier, name: params.senderName }],
        recipients: params.recipientDeliveryIdentifier
          ? [{ deliveryIdentifier: params.recipientDeliveryIdentifier }]
          : undefined,
        ...(params.attachment ? { attachments: [{ type: "FILE", ...params.attachment }] } : {}),
      }),
    });

    if (!response.ok) {
      throw new Error(`HubSpot publishInboundMessage failed: ${await this.describeError(response)}`);
    }

    // Response body is undocumented — see class doc comment. `id` is HubSpot's near-universal
    // convention for the created resource; falling back to empty string rather than throwing,
    // since we'd rather keep the message delivered (it IS in the inbox at this point) than
    // fail the whole operation over a bookkeeping field we can't confirm.
    const data = (await response.json().catch(() => ({}))) as { id?: string; conversationsThreadId?: unknown };
    const threadId = data.conversationsThreadId;
    return {
      hubspotMessageId: data.id ?? "",
      ...(typeof threadId === "string" && /^\d+$/.test(threadId) ? { hubspotThreadId: threadId } : {}),
    };
  }

  async reopenConversationThread(params: HubSpotThreadTarget): Promise<boolean> {
    const version = this.options.conversationsApiVersion;
    if (!version) return false;
    const token = await this.options.tokenStore.getValidAccessToken(params.tenantId);
    const url = `${this.baseUrl}/conversations/conversations/${version}/threads/${encodeURIComponent(params.threadId)}`;
    const headers = this.bearerHeaders(token);
    const current = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(5000) });
    if (current.status === 404) return false;
    if (!current.ok) throw new Error(`Reading HubSpot thread: HTTP ${current.status}`);
    const thread = await current.json() as {
      id?: string; status?: string; archived?: boolean; originalChannelAccountId?: string; associatedContactId?: string;
    };
    if (thread.id !== params.threadId || thread.status !== "CLOSED" || thread.archived !== false ||
        thread.originalChannelAccountId !== params.channelAccountId || thread.associatedContactId !== params.hubspotContactId) {
      return false;
    }
    const reopened = await fetch(url, {
      method: "PATCH", headers, redirect: "error", signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ status: "OPEN" }),
    });
    if (!reopened.ok && reopened.status !== 404) throw new Error(`Reopening HubSpot thread: HTTP ${reopened.status}`);
    return reopened.ok;
  }

  async findOrCreateContactByPhone(tenantId: string, phoneE164: string): Promise<FindOrCreateContactByPhoneResult> {
    const token = await this.options.tokenStore.getValidAccessToken(tenantId);

    const searchUrl = `${this.baseUrl}/crm/objects/${this.options.crmApiVersion}/contacts/search`;
    const searchResponse = await fetch(searchUrl, {
      method: "POST",
      headers: this.bearerHeaders(token),
      body: JSON.stringify({
        filterGroups: [{ filters: [{ propertyName: "phone", operator: "EQ", value: phoneE164 }] }],
        properties: ["phone"],
      }),
    });
    if (!searchResponse.ok) {
      throw new Error(`HubSpot contact search failed: ${await this.describeError(searchResponse)}`);
    }
    const searchData = (await searchResponse.json()) as { results?: { id: string }[] };
    const existing = searchData.results?.[0];
    if (existing) {
      return { hubspotContactId: existing.id, isNew: false };
    }

    const createUrl = `${this.baseUrl}/crm/objects/${this.options.crmApiVersion}/contacts`;
    const createResponse = await fetch(createUrl, {
      method: "POST",
      headers: this.bearerHeaders(token),
      body: JSON.stringify({ properties: { phone: phoneE164 } }),
    });
    if (!createResponse.ok) {
      throw new Error(`HubSpot contact create failed: ${await this.describeError(createResponse)}`);
    }
    const created = (await createResponse.json()) as { id: string };
    return { hubspotContactId: created.id, isNew: true };
  }

  async listInboxes(tenantId: string, token?: string): Promise<HubSpotInbox[]> {
    const rows = await this.listConversations<HubSpotInbox & { archived: boolean }>(tenantId, "inboxes", undefined, token);
    return rows.filter(row => !row.archived).map(({ id, name }) => ({ id, name }));
  }

  async findExistingChannelAccount(tenantId: string, channelId: string, phone: string, token?: string) {
    const rows = await this.listConversations<HubSpotChannelAccount>(tenantId, "channel-accounts", { channelId }, token);
    const matches = rows.filter(row => !row.archived && row.authorized &&
      row.deliveryIdentifier?.type === "HS_PHONE_NUMBER" && row.deliveryIdentifier.value === phone);
    if (matches.length > 1) throw new Error("More than one HubSpot channel account matches this number");
    return matches[0];
  }

  private async listConversations<T>(
    tenantId: string, resource: "inboxes" | "channel-accounts", filters?: Record<string, string>, accessToken?: string,
  ): Promise<T[]> {
    const version = this.options.conversationsApiVersion;
    if (!version) throw new Error("HubSpot Conversations API version is missing");
    const token = accessToken ?? await this.options.tokenStore.getValidAccessToken(tenantId);
    const url = new URL(`${this.baseUrl}/conversations/conversations/${version}/${resource}`);
    url.search = new URLSearchParams({ archived: "false", ...filters }).toString();
    const results: T[] = [];
    const signal = AbortSignal.timeout(10000);
    while (true) {
      const response = await fetch(url, { headers: this.bearerHeaders(token), redirect: "error", signal });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`HubSpot ${resource} lookup failed: HTTP ${response.status}`);
      }
      const page = await response.json() as { results: T[]; paging?: { next?: { after: string } } };
      results.push(...page.results);
      const after = page.paging?.next?.after;
      if (!after) return results;
      if (url.searchParams.get("after") === after) throw new Error("Invalid HubSpot pagination");
      url.searchParams.set("after", after);
    }
  }

  async findOrCreateFolder(params: { tenantId: string; apiVersion: string; name: string }): Promise<string> {
    const token = await this.options.tokenStore.getValidAccessToken(params.tenantId);
    const base = `${this.baseUrl}/files/${params.apiVersion}/folders`;
    const options = { headers: this.bearerHeaders(token), redirect: "error" as const,
      signal: AbortSignal.timeout(10000) };
    const search = new URL(`${base}/search`);
    search.searchParams.set("name", params.name);
    while (true) {
      const result = await fetch(search, options);
      if (!result.ok) {
        await result.body?.cancel();
        throw new Error(`HubSpot folder search HTTP ${result.status}`);
      }
      const page = await result.json() as {
        results: { id: string; path?: string; archived: boolean }[];
        paging?: { next?: { after: string } };
      };
      const existing = page.results.find(folder =>
        folder.path === `/${params.name}` && !folder.archived && /^\d+$/.test(folder.id));
      if (existing) return existing.id;
      const after = page.paging?.next?.after;
      if (!after) break;
      if (search.searchParams.get("after") === after) throw new Error("Invalid HubSpot folder pagination");
      search.searchParams.set("after", after);
    }
    const result = await fetch(base, { ...options, method: "POST", body: JSON.stringify({ name: params.name }) });
    if (!result.ok) {
      await result.body?.cancel();
      throw new Error(`HubSpot folder creation HTTP ${result.status}`);
    }
    const payload = await result.json() as { id?: unknown };
    if (typeof payload.id !== "string" || !/^\d+$/.test(payload.id)) throw new Error("Missing HubSpot folder ID");
    return payload.id;
  }

  async uploadPrivateFile(params: {
    tenantId: string; apiVersion: string; folderId: string; name: string; mimeType: string; bytes: Buffer;
  }): Promise<string> {
    const token = await this.options.tokenStore.getValidAccessToken(params.tenantId);
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(params.bytes)], { type: params.mimeType }), params.name);
    form.set("fileName", params.name);
    form.set("folderId", params.folderId);
    form.set("options", JSON.stringify({ access: "PRIVATE" }));
    const response = await fetch(`${this.baseUrl}/files/${params.apiVersion}/files`, {
      method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form,
      redirect: "error", signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`HubSpot private file upload HTTP ${response.status}`);
    }
    const payload = await response.json() as { id?: unknown };
    if (typeof payload.id !== "string" || !/^\d+$/.test(payload.id)) throw new Error("Missing HubSpot file ID");
    return payload.id;
  }

  async publishOutboundText(params: {
    tenantId: string; channelId: string; channelAccountId: string; messageId: string;
    senderPhone: string; recipientPhone: string; text: string; timestamp: Date; senderActorId?: string;
    attachment?: HubSpotFileAttachment;
  }): Promise<{ id: string } | { httpStatus: number }> {
    const token = await this.options.tokenStore.getValidAccessToken(params.tenantId);
    const url = `${this.baseUrl}/conversations/custom-channels/${this.options.customChannelsApiVersion}/${encodeURIComponent(params.channelId)}/messages`;
    const response = await fetch(url, {
      method: "POST",
      headers: this.bearerHeaders(token),
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        text: params.text,
        channelAccountId: params.channelAccountId,
        integrationIdempotencyId: `zapspot-${params.messageId}`,
        messageDirection: "OUTGOING",
        integrationThreadId: null,
        timestamp: params.timestamp.toISOString(),
        senders: [{ deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: params.senderPhone } }],
        recipients: [{ deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: params.recipientPhone } }],
        senderActorId: params.senderActorId,
        ...(params.attachment ? { attachments: [{ type: "FILE", ...params.attachment }] } : {}),
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { httpStatus: response.status };
    }
    const data = await response.json() as { id?: unknown };
    if (typeof data.id !== "string" || !data.id) throw new Error("HubSpot outbound publication has no message ID");
    return { id: data.id };
  }

  private bearerHeaders(accessToken: string): Record<string, string> {
    return { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" };
  }

  private async describeError(response: Response): Promise<string> {
    const body = (await response.json().catch(() => null)) as HubSpotErrorBody | null;
    return `HTTP ${response.status} — ${body?.message ?? "(no error message in response)"}`;
  }
}
