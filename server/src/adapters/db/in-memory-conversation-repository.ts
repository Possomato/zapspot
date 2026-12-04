import { randomUUID } from "node:crypto";
import type { Conversation, ConversationRepository } from "../../ports/conversation-repository.js";

export class InMemoryConversationRepository implements ConversationRepository {
  public readonly conversations: Conversation[] = [];

  async getOrCreate(tenantId: string, channelAccountId: string, contactId: string): Promise<Conversation> {
    const existing = this.conversations.find(
      (c) => c.channelAccountId === channelAccountId && c.contactId === contactId,
    );
    if (existing) {
      return existing;
    }
    const conversation: Conversation = { id: randomUUID(), tenantId, channelAccountId, contactId, windowOpenUntil: null };
    this.conversations.push(conversation);
    return conversation;
  }

  /** Mirrors the Postgres adapter's GREATEST semantics: never moves the window backward, so
   * an out-of-order or retried message can't shorten or un-open it. */
  async recordInboundOpensWindow(conversationId: string, at: Date, hubspotThreadId?: string): Promise<void> {
    const conversation = this.conversations.find((c) => c.id === conversationId);
    if (!conversation) {
      return;
    }
    const candidate = new Date(at.getTime() + 24 * 60 * 60 * 1000);
    if (hubspotThreadId && (!conversation.windowOpenUntil || candidate >= conversation.windowOpenUntil)) {
      conversation.hubspotThreadId = hubspotThreadId;
    }
    if (!conversation.windowOpenUntil || candidate.getTime() > conversation.windowOpenUntil.getTime()) {
      conversation.windowOpenUntil = candidate;
    }
  }
}
