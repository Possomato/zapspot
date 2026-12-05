export interface MetaPhoneRegistrationOptions {
  /** Defaults to the real Graph API host; overridden in tests to point at a local fake server. */
  baseUrl?: string;
  apiVersion: string;
  /** Meta system user access token. Never logged. */
  accessToken: string;
}

interface MetaErrorBody {
  error?: { message?: string; type?: string; code?: number };
}

/**
 * One-time setup call — NOT part of the `MetaClient` message-flow port, same category as
 * `HubSpotChannelAdmin` on the HubSpot side. Confirmed at
 * developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration:
 * `POST /{phoneNumberId}/register` with `{ messaging_product: "whatsapp", pin }` registers the
 * number on the Cloud API (sets/confirms its two-step-verification PIN).
 *
 * The registration guide says a number must be registered before Cloud API use. Registering
 * alone does not guarantee delivery: Meta can still block sends at the WABA/business level
 * (payment method, business verification). `GET /{phoneNumberId}?fields=health_status` shows
 * those blocks.
 *
 * Never logs the PIN or the token — on failure the thrown error carries only the HTTP status
 * and Meta's error `message` field.
 */
export class MetaPhoneRegistration {
  private readonly baseUrl: string;

  constructor(private readonly options: MetaPhoneRegistrationOptions) {
    this.baseUrl = options.baseUrl ?? "https://graph.facebook.com";
  }

  async register(phoneNumberId: string, pin: string): Promise<void> {
    const url = `${this.baseUrl}/${this.options.apiVersion}/${phoneNumberId}/register`;
    const response = await fetch(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `Bearer ${this.options.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ messaging_product: "whatsapp", pin }),
    });

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as MetaErrorBody | null;
      throw new Error(`Meta phone registration failed: HTTP ${response.status} — ${body?.error?.message ?? "(no error message in response)"}`);
    }
    const result = await response.json().catch(() => null) as { success?: boolean } | null;
    if (result?.success !== true) throw new Error("Meta phone registration was not confirmed");
  }
}
