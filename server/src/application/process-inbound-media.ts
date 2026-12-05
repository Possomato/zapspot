import { metaDigitsToE164 } from "../domain/phone.js";
import { hubSpotFileName, hubSpotFileUsage } from "../domain/whatsapp-media.js";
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

export interface PendingInboxMedia {
  messageId: string;
  attachmentId: string;
  hubspotFileId: string | null;
  mimeType: string;
  filename: string | null;
  caption: string | null;
  bytes: Buffer;
}

export interface InboundMediaStore {
  exists(tenantId: string, wamid: string): Promise<boolean>;
  /** The saved media still missing from the HubSpot Inbox, or null once it was published. */
  pendingInbox(tenantId: string, wamid: string): Promise<PendingInboxMedia | null>;
  recordFileId(attachmentId: string, hubspotFileId: string): Promise<void>;
  markPublished(messageId: string, hubspotMessageId: string): Promise<void>;
  save(input: InboundMedia & {
    tenantId: string; channelAccountId: string; contactId: string; bytes: Buffer;
  }): Promise<void>;
}

export function createInboundMediaProcessor(
  deps: ProcessInboundTextMessageDeps,
  store: InboundMediaStore,
  download: (tenantId: string, phoneNumberId: string, mediaId: string, maxBytes: number) => Promise<Buffer>,
  /** Private upload to the HubSpot Files API; without it the media stays in ZapSpot only. */
  uploadForTenant?: (tenantId: string) => Promise<
    ((input: { tenantId: string; name: string; mimeType: string; bytes: Buffer }) => Promise<string>) | undefined
  >,
) {
  return async (phoneNumberId: string, media: InboundMedia): Promise<void> => {
    const route = await deps.channelRouting.findByPhoneNumberId(phoneNumberId);
    if (!route) return;
    const contact = await resolveOrCreateContact(deps, route.tenantId, metaDigitsToE164(media.from));
    const conversation = await deps.conversations.getOrCreate(route.tenantId, route.channelAccountId, contact.id);
    const windowEnd = media.receivedAt.getTime() + 24 * 60 * 60 * 1000;
    const reopen = Boolean(conversation.hubspotThreadId && windowEnd > Date.now() &&
      (!conversation.windowOpenUntil || windowEnd >= +conversation.windowOpenUntil));
    await deps.conversations.recordInboundOpensWindow(conversation.id, media.receivedAt);
    if (!allowed[media.type].types.includes(media.mimeType)) return;
    if (!(await store.exists(route.tenantId, media.id))) {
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
    }
    const uploadFile = await uploadForTenant?.(route.tenantId);
    if (!uploadFile) return;
    const pending = await store.pendingInbox(route.tenantId, media.id);
    if (!pending) return;
    let fileId = pending.hubspotFileId;
    if (!fileId) {
      fileId = await uploadFile({
        tenantId: route.tenantId, mimeType: pending.mimeType, bytes: pending.bytes,
        name: hubSpotFileName(pending.messageId, pending.mimeType, pending.filename),
      });
      await store.recordFileId(pending.attachmentId, fileId);
    }
    if (reopen && conversation.hubspotThreadId) {
      await deps.reopenThread?.({
        tenantId: route.tenantId, threadId: conversation.hubspotThreadId,
        hubspotContactId: contact.hubspotContactId, channelAccountId: route.hubspotChannelAccountId,
      });
    }
    const published = await deps.hubSpotClient.publishInboundMessage({
      tenantId: route.tenantId,
      channelId: route.hubspotChannelId,
      channelAccountId: route.hubspotChannelAccountId,
      integrationIdempotencyId: media.id,
      text: pending.caption ?? "",
      senderDeliveryIdentifier: { type: "HS_PHONE_NUMBER", value: contact.phoneE164 },
      recipientDeliveryIdentifier: route.hubspotDeliveryPhone
        ? { type: "HS_PHONE_NUMBER", value: route.hubspotDeliveryPhone }
        : undefined,
      attachment: { fileId, fileUsageType: hubSpotFileUsage(media.type, false) },
    });
    await deps.conversations.recordInboundOpensWindow(conversation.id, media.receivedAt, published.hubspotThreadId);
    await store.markPublished(pending.messageId, published.hubspotMessageId);
  };
}
