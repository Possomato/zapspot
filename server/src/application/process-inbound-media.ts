import { metaDigitsToE164 } from "../domain/phone.js";
import { resolveOrCreateContact } from "./resolve-or-create-contact.js";
import type { ProcessInboundTextMessageDeps } from "./process-inbound-text-message.js";

const allowed = {
  image: { types: ["image/jpeg", "image/png"], limit: 5_000_000 },
  audio: { types: ["audio/mpeg", "audio/ogg"], limit: 16_000_000 },
  document: { types: ["application/pdf"], limit: 100_000_000 },
};

export interface InboundMedia {
  id: string;
  from: string;
  type: "image" | "audio" | "document";
  mediaId: string;
  mimeType: string;
  filename?: string;
  caption?: string;
  receivedAt: Date;
}

export interface InboundMediaStore {
  exists(tenantId: string, wamid: string): Promise<boolean>;
  save(input: InboundMedia & {
    tenantId: string; channelAccountId: string; contactId: string; bytes: Buffer;
  }): Promise<void>;
}

export function createInboundMediaProcessor(
  deps: ProcessInboundTextMessageDeps,
  store: InboundMediaStore,
  download: (tenantId: string, phoneNumberId: string, mediaId: string, maxBytes: number) => Promise<Buffer>,
) {
  return async (phoneNumberId: string, media: InboundMedia): Promise<void> => {
    const route = await deps.channelRouting.findByPhoneNumberId(phoneNumberId);
    if (!route) return;
    const contact = await resolveOrCreateContact(deps, route.tenantId, metaDigitsToE164(media.from));
    const conversation = await deps.conversations.getOrCreate(route.tenantId, route.channelAccountId, contact.id);
    await deps.conversations.recordInboundOpensWindow(conversation.id, media.receivedAt);
    if (!allowed[media.type].types.includes(media.mimeType)) return;
    if (await store.exists(route.tenantId, media.id)) return;
    const bytes = await download(route.tenantId, phoneNumberId, media.mediaId, allowed[media.type].limit);
    const signature = bytes.subarray(0, 12);
    const magic = signature.toString("ascii");
    const valid = {
      "image/jpeg": signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff,
      "image/png": signature.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")),
      "audio/mpeg": magic.startsWith("ID3") || (signature[0] === 0xff && ((signature[1] ?? 0) & 0xe0) === 0xe0),
      "audio/ogg": magic.startsWith("OggS") && bytes.subarray(0, 512).includes("OpusHead"),
      "application/pdf": magic.startsWith("%PDF-"),
    }[media.mimeType];
    if (!valid) throw new Error("Inbound media does not match its declared format");
    await store.save({ ...media, tenantId: route.tenantId, channelAccountId: route.channelAccountId,
      contactId: contact.id, bytes });
  };
}
