interface MetaEmbeddedSignupOptions {
  appId: string;
  appSecret: string;
  apiVersion: string;
  fetch?: typeof fetch;
}

export class MetaEmbeddedSignup {
  private readonly base: string;

  constructor(private readonly options: MetaEmbeddedSignupOptions) {
    this.base = `https://graph.facebook.com/${options.apiVersion}`;
  }

  async exchangeCode(code: string): Promise<string> {
    const url = new URL(`${this.base}/oauth/access_token`);
    url.search = new URLSearchParams({
      client_id: this.options.appId, client_secret: this.options.appSecret, code,
    }).toString();
    const body = await this.request<{ access_token?: unknown }>("Meta code exchange failed", url);
    if (typeof body.access_token !== "string" || !body.access_token) throw new Error("Meta code exchange returned no token");
    return body.access_token;
  }

  async subscribeApp(wabaId: string, token: string): Promise<void> {
    const body = await this.request<{ success?: boolean }>("Meta app subscription failed",
      new URL(`${this.base}/${encodeURIComponent(wabaId)}/subscribed_apps`),
      { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    if (body.success !== true) throw new Error("Meta app subscription was not confirmed");
  }

  async findPhone(wabaId: string, phoneNumberId: string, token: string): Promise<string | undefined> {
    const url = new URL(`${this.base}/${encodeURIComponent(wabaId)}/phone_numbers`);
    url.searchParams.set("fields", "id,display_phone_number");
    while (true) {
      const body = await this.request<{
        data: { id: string; display_phone_number?: string }[];
        paging?: { next?: string; cursors?: { after?: string } };
      }>("Meta phone lookup failed", url, { headers: { Authorization: `Bearer ${token}` } });
      const match = body.data.find(phone => phone.id === phoneNumberId);
      if (match) return match.display_phone_number;
      const after = body.paging?.next && body.paging.cursors?.after;
      if (!after) return undefined;
      if (url.searchParams.get("after") === after) throw new Error("Invalid Meta phone pagination");
      url.searchParams.set("after", after);
    }
  }

  private async request<T>(failure: string, url: URL, opts?: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await (this.options.fetch ?? fetch)(url.toString(), {
        ...opts, redirect: "error", signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new Error(failure);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`${failure}: HTTP ${response.status}`);
    }
    try {
      return await response.json() as T;
    } catch {
      throw new Error(`${failure}: invalid response`);
    }
  }
}
