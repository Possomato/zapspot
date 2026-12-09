import type { HubSpotTokenStore } from "../../ports/hubspot-token-store.js";

export interface HubSpotChannelAdminOptions {
  /** Defaults to the real HubSpot API host; overridden in tests to point at a local fake server. */
  baseUrl?: string;
  customChannelsApiVersion: string;
  /** Developer API key ("hapikey") — confirmed to be what channel REGISTRATION uses, as
   * query params alongside `appId`, NOT an OAuth Bearer token (see class doc comment). This
   * is a different credential from HUBSPOT_CLIENT_SECRET. */
  developerApiKey?: string;
  appId: string;
  tokenStore: HubSpotTokenStore;
}

export interface RegisterChannelInput {
  name: string;
  webhookUrl: string;
  capabilities: {
    deliveryIdentifierTypes: ("HS_PHONE_NUMBER" | "CHANNEL_SPECIFIC_OPAQUE_ID")[];
    threadingModel: "DELIVERY_IDENTIFIER" | "INTEGRATION_THREAD_ID";
    allowOutgoingMessages?: boolean;
  };
}

export interface ConnectChannelAccountInput {
  tenantId: string;
  inboxId: string;
  name: string;
  deliveryIdentifier: { type: "HS_PHONE_NUMBER" | "CHANNEL_SPECIFIC_OPAQUE_ID"; value: string };
}

interface HubSpotErrorBody {
  message?: string;
}

/**
 * Setup/provisioning calls for the custom channel — NOT part of the `HubSpotClient`
 * message-flow port. The smoke script registers the global channel once. The installation CLI connects
 * channel accounts using their own portal OAuth grants.
 *
 * Confirmed in developers.hubspot.com/docs/api-reference/latest/conversations/custom-channels/guide:
 * registering a channel authenticates with `?hapikey={key}&appId={appId}` query params, NOT
 * the OAuth Bearer token used everywhere else in this codebase — the guide gives that exact
 * query string and never mentions an Authorization header for this specific endpoint.
 * Connecting a channel account, by contrast, explicitly uses "this OAuth access token" (the
 * guide's words) — so it goes through the normal per-tenant token store like the message-flow
 * client does. Response bodies for both endpoints are undocumented; extracting an id from
 * `data.id` is an assumption flagged in docs/architecture.md, to be confirmed by the smoke
 * script.
 */
export class HubSpotChannelAdmin {
  private readonly baseUrl: string;

  constructor(private readonly options: HubSpotChannelAdminOptions) {
    this.baseUrl = options.baseUrl ?? "https://api.hubapi.com";
  }

  async registerChannel(input: RegisterChannelInput): Promise<{ channelId: string }> {
    const url = new URL(`${this.baseUrl}/conversations/custom-channels/${this.options.customChannelsApiVersion}`);
    if (!this.options.developerApiKey) throw new Error("HubSpot channel registration requires a developer key");
    url.searchParams.set("hapikey", this.options.developerApiKey);
    url.searchParams.set("appId", this.options.appId);

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: input.name,
        webhookUrl: input.webhookUrl,
        capabilities: input.capabilities,
      }),
    });

    if (!response.ok) {
      throw new Error(`HubSpot registerChannel failed: ${await this.describeError(response)}`);
    }

    const data = (await response.json().catch(() => ({}))) as { id?: string };
    if (!data.id) {
      throw new Error(
        "HubSpot registerChannel: response had no 'id' field — the guide doesn't document this " +
          "response body, so this extraction was a guess. Inspect the raw response and fix this.",
      );
    }
    return { channelId: data.id };
  }

  async connectChannelAccount(
    channelId: string,
    input: ConnectChannelAccountInput, accessToken?: string,
  ): Promise<{ channelAccountId: string }> {
    const token = accessToken ?? await this.options.tokenStore.getValidAccessToken(input.tenantId);
    const url = `${this.baseUrl}/conversations/custom-channels/${this.options.customChannelsApiVersion}/${encodeURIComponent(channelId)}/channel-accounts`;

    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      redirect: "error", signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        inboxId: input.inboxId,
        name: input.name,
        deliveryIdentifier: input.deliveryIdentifier,
      }),
    });

    if (!response.ok) {
      throw new Error(`HubSpot connectChannelAccount failed: ${await this.describeError(response)}`);
    }

    const data = (await response.json().catch(() => ({}))) as { id?: string };
    if (!data.id) {
      throw new Error(
        "HubSpot connectChannelAccount: response had no 'id' field — same undocumented-response " +
          "caveat as registerChannel. Inspect the raw response and fix this.",
      );
    }
    return { channelAccountId: data.id };
  }

  private async describeError(response: Response): Promise<string> {
    const body = (await response.json().catch(() => null)) as HubSpotErrorBody | null;
    return `HTTP ${response.status} — ${body?.message ?? "(no error message in response)"}`;
  }
}
