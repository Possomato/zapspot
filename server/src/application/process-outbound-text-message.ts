import { resolveOrCreateContact } from "./resolve-or-create-contact.js";
import type { ChannelRoutingDirectory } from "../ports/channel-routing-directory.js";
import type { ContactRepository } from "../ports/contact-repository.js";
import type { ConversationRepository } from "../ports/conversation-repository.js";
import type { HubSpotClient } from "../ports/hubspot-client.js";
import type { MessageRepository } from "../ports/message-repository.js";
import { MetaConnectionRevokedError, type MetaClient } from "../ports/meta-client.js";

export interface ProcessOutboundTextMessageDeps {
  channelRouting: ChannelRoutingDirectory;
  contacts: ContactRepository;
  conversations: ConversationRepository;
  messages: MessageRepository;
  hubSpotClient: HubSpotClient;
  metaClientFor: (tenantId: string, phoneNumberId: string) => Promise<MetaClient>;
  now?: () => Date;
}

export interface OutboundTextMessageInput {
  tenantId?: string;
  hubspotChannelAccountId: string;
  /** HubSpot's own message id (payload.message.id) — used as our idempotency key since
   * OUTGOING_CHANNEL_MESSAGE_CREATED carries no separate idempotency field. */
  integrationIdempotencyId: string;
  text: string;
  recipientPhoneE164: string;
}

export type ProcessOutboundTextMessageResult =
  | { status: "sent"; messageId: string; alreadySent: boolean }
  | { status: "failed"; messageId: string; reason: "window_closed" }
  | { status: "skipped"; reason: "unknown_channel_account" };

/**
 * HubSpot -> Meta, text only. Phone-based recipient only in this phase (same scoping as
 * process-inbound-text-message.ts). Outside the 24h customer service window, free-form text
 * can't be sent (templates only) — see docs/architecture.md; we record the attempt as
 * `failed` rather than silently dropping it. How that failure should be reflected back in the
 * HubSpot inbox itself is an open question — see docs/architecture.md, "Fase 2 — correções".
 *
 * Idempotent by design (docs/architecture.md, "Fase 2 — correções", item 1): the message row
 * is claimed by (channelAccountId, integrationIdempotencyId) BEFORE calling Meta. If the claim
 * already shows `status: "sent"` (a prior attempt succeeded), this returns immediately without
 * calling Meta again — that's the case the "don't resend after a successful send" test covers.
 * A claim stuck at `"queued"` or `"failed"` is retried from scratch (including re-checking the
 * window, which may have reopened); there's a narrow, accepted gap if the process crashes
 * between Meta accepting the message and the claim being marked "sent" — see
 * docs/architecture.md for why that's not solved here.
 */
export async function processOutboundTextMessage(
  deps: ProcessOutboundTextMessageDeps,
  input: OutboundTextMessageInput,
): Promise<ProcessOutboundTextMessageResult> {
  const routing = await deps.channelRouting.findByHubSpotChannelAccountId(input.hubspotChannelAccountId, input.tenantId);
  if (!routing) {
    return { status: "skipped", reason: "unknown_channel_account" };
  }

  const contact = await resolveOrCreateContact(deps, routing.tenantId, input.recipientPhoneE164);

  const claim = await deps.messages.claimOutbound({
    tenantId: routing.tenantId,
    channelAccountId: routing.channelAccountId,
    contactId: contact.id,
    integrationIdempotencyId: input.integrationIdempotencyId,
    text: input.text,
  });

  if (claim.status === "sent") {
    return { status: "sent", messageId: claim.id, alreadySent: true };
  }

  const conversation = await deps.conversations.getOrCreate(routing.tenantId, routing.channelAccountId, contact.id);
  const now = (deps.now ?? (() => new Date()))();
  const windowOpen = conversation.windowOpenUntil != null && conversation.windowOpenUntil.getTime() > now.getTime();

  if (!windowOpen) {
    await deps.messages.markOutboundFailed(claim.id, "window_closed");
    return { status: "failed", messageId: claim.id, reason: "window_closed" };
  }

  const client = await deps.metaClientFor(routing.tenantId, routing.phoneNumberId);
  let wamid: string;
  try {
    ({ wamid } = await client.sendTextMessage({
      phoneNumberId: routing.phoneNumberId,
      to: input.recipientPhoneE164,
      body: input.text,
    }));
  } catch (error) {
    if (error instanceof MetaConnectionRevokedError) await deps.messages.markOutboundFailed(claim.id, "meta_revoked");
    throw error;
  }

  await deps.messages.markOutboundSent(claim.id, wamid);

  return { status: "sent", messageId: claim.id, alreadySent: false };
}
