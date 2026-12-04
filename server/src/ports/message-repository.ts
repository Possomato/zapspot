export type ClaimedInboundStatus = "queued" | "delivered";
export type ClaimedOutboundStatus = "queued" | "sent" | "failed";

export interface ClaimInboundInput {
  tenantId: string;
  channelAccountId: string;
  contactId: string;
  wamid: string;
  text: string;
}

export interface ClaimInboundResult {
  id: string;
  status: ClaimedInboundStatus;
  hubspotMessageId: string | null;
}

export interface ClaimOutboundInput {
  tenantId: string;
  channelAccountId: string;
  contactId: string;
  integrationIdempotencyId: string;
  text: string;
}

export interface ClaimOutboundResult {
  id: string;
  status: ClaimedOutboundStatus;
  wamid: string | null;
}

/**
 * Claim-then-mark pattern (see docs/architecture.md, "Fase 2 — correções", item 1/2): the
 * INSERT that claims a message row happens BEFORE calling Meta/HubSpot, using
 * ON CONFLICT DO NOTHING semantics on the row's idempotency key, so a retried job finds its
 * own prior claim instead of creating a second row or (for outbound) calling Meta twice for
 * an already-sent message. There remains a residual gap if the process crashes between the
 * external call succeeding and the mark-as-sent/delivered update committing — see
 * docs/architecture.md for why this is accepted rather than solved.
 */
export interface MessageRepository {
  claimInbound(input: ClaimInboundInput): Promise<ClaimInboundResult>;
  markInboundDelivered(id: string, hubspotMessageId: string): Promise<void>;

  claimOutbound(input: ClaimOutboundInput): Promise<ClaimOutboundResult>;
  markOutboundSent(id: string, wamid: string): Promise<void>;
  markOutboundFailed(id: string, reason: string): Promise<void>;
}
