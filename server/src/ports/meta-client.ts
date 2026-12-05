export interface SendTextMessageParams {
  phoneNumberId: string;
  to: string;
  body: string;
}

export interface SendTextMessageResult {
  wamid: string;
}

export type SendMediaMessageParams = {
  phoneNumberId: string;
  to: string;
  mediaId: string;
} & (
  | { type: "audio"; voice?: true }
  | { type: "image"; caption?: string }
  | { type: "document"; caption?: string; filename?: string }
);

export interface UploadMediaParams {
  phoneNumberId: string;
  file: Blob;
  filename: string;
}

export interface GetPhoneNumberResult {
  id: string;
  displayPhoneNumber: string;
  verifiedName?: string;
  qualityRating?: string;
}

/**
 * Port for the WhatsApp Cloud API.
 * - `sendTextMessage`: POST https://graph.facebook.com/{META_GRAPH_API_VERSION}/{phoneNumberId}/messages
 * - `getPhoneNumber`: GET https://graph.facebook.com/{META_GRAPH_API_VERSION}/{phoneNumberId}
 *   — a connectivity/credentials check (confirms the token+phone_number_id pair resolves to a
 *   real number before trying to send through it), not part of the message flow itself.
 */
export interface MetaClient {
  sendTextMessage(params: SendTextMessageParams): Promise<SendTextMessageResult>;
  getPhoneNumber(phoneNumberId: string): Promise<GetPhoneNumberResult>;
}

export class MetaConnectionRevokedError extends Error {
  constructor() { super("Meta authorization was revoked"); }
}
