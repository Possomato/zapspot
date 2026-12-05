import { MetaConnectionRevokedError } from "../../ports/meta-client.js";
import type {
  GetPhoneNumberResult,
  MetaClient,
  SendTextMessageParams,
  SendTextMessageResult,
  SendMediaMessageParams,
  UploadMediaParams,
} from "../../ports/meta-client.js";

export interface RealMetaClientOptions {
  /** Defaults to the real Graph API host; overridden in tests to point at a local fake server. */
  baseUrl?: string;
  apiVersion: string;
  /** Meta system user access token. Never logged — if a call fails, the thrown error carries
   * only the HTTP status and Meta's error `message`/`code` fields, never the token or the
   * raw response body (which could echo request data back). */
  accessToken: string;
  sendTimeoutMs?: number;
  onAuthorizationFailure?: (phoneNumberId: string) => Promise<void>;
}

interface MetaErrorBody {
  error?: { message?: string; type?: string; code?: number };
}

/**
 * Real adapter for the WhatsApp Cloud API. Every field used here is confirmed against
 * developers.facebook.com (see docs/architecture.md, "Fase 3", for the per-endpoint
 * confirmed/assumed notes) — nothing invented. Not wired into any automatic trigger; only
 * called when META_CLIENT_MODE=real (index.ts) or from a scripts/smoke/ script run by hand.
 */
export class RealMetaClient implements MetaClient {
  private readonly baseUrl: string;

  constructor(private readonly options: RealMetaClientOptions) {
    this.baseUrl = options.baseUrl ?? "https://graph.facebook.com";
  }

  async sendTextMessage(params: SendTextMessageParams): Promise<SendTextMessageResult> {
    const url = `${this.baseUrl}/${this.options.apiVersion}/${params.phoneNumberId}/messages`;
    const response = await fetch(url, {
      method: "POST",
      headers: this.headers(),
      signal: this.options.sendTimeoutMs ? AbortSignal.timeout(this.options.sendTimeoutMs) : undefined,
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: params.to,
        type: "text",
        text: { body: params.body },
      }),
    });

    await this.checkSendAuthorization(response, params.phoneNumberId);
    if (!response.ok) {
      throw new Error(`Meta sendTextMessage failed: ${await this.describeError(response)}`);
    }

    const data = (await response.json()) as { messages?: { id?: string }[] };
    const wamid = data.messages?.[0]?.id;
    if (!wamid) {
      throw new Error("Meta sendTextMessage: response had no messages[0].id");
    }
    return { wamid };
  }

  async uploadMedia({ phoneNumberId, file, filename }: UploadMediaParams): Promise<string> {
    const body = new FormData();
    body.set("messaging_product", "whatsapp");
    body.set("type", file.type);
    body.set("file", file, filename);
    const response = await fetch(
      `${this.baseUrl}/${this.options.apiVersion}/${encodeURIComponent(phoneNumberId)}/media`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${this.options.accessToken}` },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(this.options.sendTimeoutMs ?? 30000),
      },
    );
    await this.checkSendAuthorization(response, phoneNumberId);
    if (!response.ok) throw new Error(`Meta uploadMedia failed: HTTP ${response.status}`);
    const data = (await response.json()) as { id?: unknown };
    if (typeof data.id !== "string" || !data.id) throw new Error("Meta uploadMedia: missing media ID");
    return data.id;
  }

  async downloadMedia(phoneNumberId: string, mediaId: string, maxBytes: number): Promise<Buffer> {
    const metadataUrl = new URL(
      `${this.baseUrl}/${this.options.apiVersion}/${encodeURIComponent(mediaId)}`,
    );
    metadataUrl.searchParams.set("phone_number_id", phoneNumberId);
    const options = {
      headers: { Authorization: `Bearer ${this.options.accessToken}` },
      redirect: "error" as const,
      signal: AbortSignal.timeout(30000),
    };
    const metadata = await fetch(metadataUrl, options);
    if (!metadata.ok) throw new Error(`Meta media lookup failed: HTTP ${metadata.status}`);
    const data = (await metadata.json()) as { url?: unknown };
    const url = typeof data.url === "string" ? URL.parse(data.url) : null;
    const allowedOrigin = this.options.baseUrl
      ? new URL(this.options.baseUrl).origin
      : "https://lookaside.fbsbx.com";
    if (!url || url.origin !== allowedOrigin || url.username || url.password) {
      throw new Error("Meta media download URL is not allowed");
    }
    const response = await fetch(url, options);
    if (!response.ok || !response.body) throw new Error(`Meta media download failed: HTTP ${response.status}`);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return Buffer.concat(chunks, length);
        length += value.byteLength;
        if (length > maxBytes) throw new Error("Meta media exceeds download limit");
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }

  async sendMediaMessage(params: SendMediaMessageParams): Promise<SendTextMessageResult> {
    const attachment = {
      id: params.mediaId,
      voice: params.type === "audio" ? params.voice : undefined,
      caption: params.type === "audio" ? undefined : params.caption,
      filename: params.type === "document" ? params.filename : undefined,
    };
    const response = await fetch(
      `${this.baseUrl}/${this.options.apiVersion}/${encodeURIComponent(params.phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: this.headers(),
        redirect: "error",
        signal: AbortSignal.timeout(this.options.sendTimeoutMs ?? 15000),
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: params.to,
          type: params.type,
          [params.type]: attachment,
        }),
      },
    );
    await this.checkSendAuthorization(response, params.phoneNumberId);
    if (!response.ok) throw new Error(`Meta sendMediaMessage failed: HTTP ${response.status}`);
    const data = (await response.json()) as { messages?: { id?: unknown }[] };
    const wamid = data.messages?.[0]?.id;
    if (typeof wamid !== "string" || !wamid) throw new Error("Meta sendMediaMessage: missing message ID");
    return { wamid };
  }

  async getPhoneNumber(phoneNumberId: string): Promise<GetPhoneNumberResult> {
    const url = `${this.baseUrl}/${this.options.apiVersion}/${phoneNumberId}`;
    const response = await fetch(url, { headers: this.headers() });

    if (!response.ok) {
      throw new Error(`Meta getPhoneNumber failed: ${await this.describeError(response)}`);
    }

    const data = (await response.json()) as {
      id: string;
      display_phone_number: string;
      verified_name?: string;
      quality_rating?: string;
    };
    return {
      id: data.id,
      displayPhoneNumber: data.display_phone_number,
      verifiedName: data.verified_name,
      qualityRating: data.quality_rating,
    };
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.options.accessToken}`,
      "Content-Type": "application/json",
    };
  }

  private async checkSendAuthorization(response: Response, phoneNumberId: string) {
    if (response.status !== 401 || !this.options.onAuthorizationFailure) return;
    await response.body?.cancel().catch(() => {});
    await this.options.onAuthorizationFailure(phoneNumberId);
    throw new MetaConnectionRevokedError();
  }

  private async describeError(response: Response): Promise<string> {
    const body = (await response.json().catch(() => null)) as MetaErrorBody | null;
    const message = body?.error?.message ?? "(no error message in response)";
    return `HTTP ${response.status} — ${message}`;
  }
}
