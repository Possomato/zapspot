export interface HubSpotOAuthClientOptions {
  /** Defaults to the real HubSpot API host; overridden in tests to point at a local fake server. */
  baseUrl?: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  apiVersion?: string;
}

export interface HubSpotTokens {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  portalId?: string;
  scopes?: string[];
}

interface TokenResponseBody {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  hub_id?: number;
  scopes?: string[];
}

interface OAuthErrorBody {
  error?: string;
  error_description?: string;
  message?: string;
  status?: string;
}

export class HubSpotRefreshRejectedError extends Error {
  constructor() { super("HubSpot rejected the saved refresh grant"); }
}

/**
 * Real adapter for HubSpot's OAuth token endpoint. Confirmed at
 * developers.hubspot.com/docs/api/oauth/tokens: both grants POST
 * application/x-www-form-urlencoded to the configured token endpoint; the response uses snake_case
 * (access_token/refresh_token/expires_in). NOT confirmed: whether a refresh call returns a
 * new refresh_token or echoes the same one back (the docs only show a sample response for the
 * authorization_code exchange) — handled defensively below (see `refreshAccessToken`).
 *
 * Never logs the client secret, the authorization code, or any token — on failure the thrown
 * error carries only the HTTP status and HubSpot's `error`/`error_description` fields.
 */
export class HubSpotOAuthClient {
  private readonly baseUrl: string;

  constructor(private readonly options: HubSpotOAuthClientOptions) {
    this.baseUrl = options.baseUrl ?? "https://api.hubapi.com";
  }

  async exchangeCodeForTokens(code: string): Promise<HubSpotTokens> {
    return this.requestTokens({
      grant_type: "authorization_code",
      code,
      redirect_uri: this.options.redirectUri,
    });
  }

  /** `previousRefreshToken` is returned back if HubSpot's response doesn't include a new one
   * (unconfirmed whether it ever does — see class doc comment). */
  async refreshAccessToken(previousRefreshToken: string): Promise<HubSpotTokens> {
    const tokens = await this.requestTokens({
      grant_type: "refresh_token",
      refresh_token: previousRefreshToken,
    });
    return { ...tokens, refreshToken: tokens.refreshToken || previousRefreshToken };
  }

  private async requestTokens(extraFields: Record<string, string>): Promise<HubSpotTokens> {
    const body = new URLSearchParams({
      client_id: this.options.clientId,
      client_secret: this.options.clientSecret,
      ...extraFields,
    });

    const response = await fetch(`${this.baseUrl}/oauth/${this.options.apiVersion ?? "v1"}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      const errorBody = (await response.json().catch(() => null)) as OAuthErrorBody | null;
      if (extraFields.grant_type === "refresh_token" && response.status === 400 &&
          (errorBody?.error === "invalid_grant" || errorBody?.status === "BAD_REFRESH_TOKEN")) {
        throw new HubSpotRefreshRejectedError();
      }
      const message = errorBody?.error_description ?? errorBody?.message ?? errorBody?.error ?? "(no error body)";
      throw new Error(`HubSpot OAuth token request failed: HTTP ${response.status} — ${message}`);
    }

    const data = (await response.json()) as TokenResponseBody;
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresInSeconds: data.expires_in,
      ...(Number.isSafeInteger(data.hub_id) && data.hub_id! > 0 ? { portalId: String(data.hub_id) } : {}),
      ...(Array.isArray(data.scopes) ? { scopes: data.scopes.filter(scope => typeof scope === "string") } : {}),
    };
  }
}
