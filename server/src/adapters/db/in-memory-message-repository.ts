import { randomUUID } from "node:crypto";
import type {
  ClaimInboundInput,
  ClaimInboundResult,
  ClaimOutboundInput,
  ClaimOutboundResult,
  MessageRepository,
} from "../../ports/message-repository.js";

export interface StoredMessage {
  id: string;
  tenantId: string;
  channelAccountId: string;
  contactId: string;
  direction: "inbound" | "outbound";
  status: "queued" | "delivered" | "sent" | "failed";
  wamid: string | null;
  hubspotMessageId: string | null;
  integrationIdempotencyId: string;
  text: string;
  reason?: string;
}

export class InMemoryMessageRepository implements MessageRepository {
  public readonly messages: StoredMessage[] = [];

  /** No `await` in the body — see in-memory-contact-repository.ts for why that's what makes
   * this an atomic claim rather than just a lookup-then-insert. */
  async claimInbound(input: ClaimInboundInput): Promise<ClaimInboundResult> {
    const existing = this.messages.find((m) => m.tenantId === input.tenantId && m.wamid === input.wamid);
    if (existing) {
      return { id: existing.id, status: existing.status as ClaimInboundResult["status"], hubspotMessageId: existing.hubspotMessageId };
    }
    const id = randomUUID();
    this.messages.push({
      id,
      tenantId: input.tenantId,
      channelAccountId: input.channelAccountId,
      contactId: input.contactId,
      direction: "inbound",
      status: "queued",
      wamid: input.wamid,
      hubspotMessageId: null,
      integrationIdempotencyId: input.wamid,
      text: input.text,
    });
    return { id, status: "queued", hubspotMessageId: null };
  }

  async markInboundDelivered(id: string, hubspotMessageId: string): Promise<void> {
    const message = this.messages.find((m) => m.id === id);
    if (message) {
      message.status = "delivered";
      message.hubspotMessageId = hubspotMessageId;
    }
  }

  async claimOutbound(input: ClaimOutboundInput): Promise<ClaimOutboundResult> {
    const existing = this.messages.find(
      (m) => m.channelAccountId === input.channelAccountId && m.integrationIdempotencyId === input.integrationIdempotencyId,
    );
    if (existing) {
      return { id: existing.id, status: existing.status as ClaimOutboundResult["status"], wamid: existing.wamid };
    }
    const id = randomUUID();
    this.messages.push({
      id,
      tenantId: input.tenantId,
      channelAccountId: input.channelAccountId,
      contactId: input.contactId,
      direction: "outbound",
      status: "queued",
      wamid: null,
      hubspotMessageId: null,
      integrationIdempotencyId: input.integrationIdempotencyId,
      text: input.text,
    });
    return { id, status: "queued", wamid: null };
  }

  async markOutboundSent(id: string, wamid: string): Promise<void> {
    const message = this.messages.find((m) => m.id === id);
    if (message) {
      message.status = "sent";
      message.wamid = wamid;
    }
  }

  async markOutboundFailed(id: string, reason: string): Promise<void> {
    const message = this.messages.find((m) => m.id === id);
    if (message) {
      message.status = "failed";
      message.reason = reason;
    }
  }
}
