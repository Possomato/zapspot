import { metaDigitsToE164 } from "../domain/phone.js";
import { resolveOrCreateContact } from "./resolve-or-create-contact.js";
import type { ChannelRoutingDirectory } from "../ports/channel-routing-directory.js";
import type { ContactRepository } from "../ports/contact-repository.js";
import type { ConversationRepository } from "../ports/conversation-repository.js";
import type { HubSpotClient, HubSpotThreadTarget } from "../ports/hubspot-client.js";
import type { MessageRepository } from "../ports/message-repository.js";

export interface ProcessInboundTextMessageDeps {
  channelRouting: ChannelRoutingDirectory;
  contacts: ContactRepository;
  conversations: ConversationRepository;
  messages: MessageRepository;
  hubSpotClient: HubSpotClient;
  reopenThread?: (input: HubSpotThreadTarget) => Promise<void>;
}

export interface InboundTextMessageInput {
  phoneNumberId: string;
  /** Raw Meta `from` field — digits only, no "+" (e.g. "16505551234"). */
  from: string;
  wamid: string;
  text: string;
  /** Meta's own `messages[].timestamp` for this message (Unix seconds, as Meta sends it),
   * converted to a Date by the caller. Used to open the 24h window — NOT the time we got
   * around to processing the job, which may lag behind if the queue is backed up (see
   * docs/architecture.md, "Fase 2 — correções", item 6). */
  receivedAt: Date;
}

export type ProcessInboundTextMessageResult =
  | { status: "processed"; messageId: string; alreadyProcessed: boolean }
  | { status: "skipped"; reason: "unknown_phone_number_id" };

/**
 * Meta -> HubSpot, text only. Phone-based delivery identifier only in this phase — the
 * CHANNEL_SPECIFIC_OPAQUE_ID (BSUID, hidden-number) path needs pre-creating the HubSpot
 * contact differently (see docs/architecture.md) and is deferred to a later phase.
 *
 * Idempotent by design (docs/architecture.md, "Fase 2 — correções", item 2): the message row
 * is claimed by (tenant, wamid) BEFORE calling HubSpot, so a retried job that already
 * published (claim status already "delivered") skips the HubSpot call. There is still a
 * narrow gap if the process crashes between HubSpot accepting the message and the claim being
 * marked "delivered" — see docs/architecture.md for why that's an accepted risk.
 *
 * The window is opened/extended EVEN WHEN the claim was already "delivered" (Fase 2
 * correção adicional, 2026-10-12): a retry can land after the message was already published
 * but before the window got opened (same crash-gap as above, just one step later), and
 * skipping the window update in that case would leave it permanently closed for a message
 * that did go through. `recordInboundOpensWindow` itself only ever moves the window forward
 * (GREATEST), so processing messages out of order never un-opens or shortens it.
 */
export async function processInboundTextMessage(
  deps: ProcessInboundTextMessageDeps,
  input: InboundTextMessageInput,
): Promise<ProcessInboundTextMessageResult> {
  const routing = await deps.channelRouting.findByPhoneNumberId(input.phoneNumberId);
  if (!routing) {
    return { status: "skipped", reason: "unknown_phone_number_id" };
  }

  const phoneE164 = metaDigitsToE164(input.from);
  const contact = await resolveOrCreateContact(deps, routing.tenantId, phoneE164);

  const claim = await deps.messages.claimInbound({
    tenantId: routing.tenantId,
    channelAccountId: routing.channelAccountId,
    contactId: contact.id,
    wamid: input.wamid,
    text: input.text,
  });

  const alreadyProcessed = claim.status === "delivered";
  const conversation = await deps.conversations.getOrCreate(routing.tenantId, routing.channelAccountId, contact.id);

  if (!alreadyProcessed) {
    const serviceWindow = 24 * 60 * 60 * 1000;
    const eventWindowEnd = input.receivedAt.getTime() + serviceWindow;
    if (conversation.hubspotThreadId && eventWindowEnd > Date.now() &&
        (!conversation.windowOpenUntil || eventWindowEnd >= +conversation.windowOpenUntil)) {
      await deps.reopenThread?.({
        tenantId: routing.tenantId,
        threadId: conversation.hubspotThreadId,
        hubspotContactId: contact.hubspotContactId,
        channelAccountId: routing.hubspotChannelAccountId,
      });
    }
    const published = await deps.hubSpotClient.publishInboundMessage({
      tenantId: routing.tenantId,
      channelId: routing.hubspotChannelId,
      channelAccountId: routing.hubspotChannelAccountId,
      integrationIdempotencyId: input.wamid,
      text: input.text,
      senderDeliveryIdentifier: { type: "HS_PHONE_NUMBER", value: contact.phoneE164 },
      // DELIVERY_IDENTIFIER groups the two directions by their participants.
      recipientDeliveryIdentifier: routing.hubspotDeliveryPhone
        ? { type: "HS_PHONE_NUMBER", value: routing.hubspotDeliveryPhone }
        : undefined,
    });
    await deps.conversations.recordInboundOpensWindow(conversation.id, input.receivedAt, published.hubspotThreadId);
    await deps.messages.markInboundDelivered(claim.id, published.hubspotMessageId);
  } else {
    await deps.conversations.recordInboundOpensWindow(conversation.id, input.receivedAt);
  }

  return { status: "processed", messageId: claim.id, alreadyProcessed };
}
