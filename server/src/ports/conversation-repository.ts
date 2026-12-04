export interface Conversation {
  id: string;
  tenantId: string;
  channelAccountId: string;
  contactId: string;
  windowOpenUntil: Date | null;
  hubspotThreadId?: string;
}

export interface ConversationRepository {
  getOrCreate(tenantId: string, channelAccountId: string, contactId: string): Promise<Conversation>;
  /** Called on every inbound message: resets the 24h customer service window from `at`. */
  recordInboundOpensWindow(conversationId: string, at: Date, hubspotThreadId?: string): Promise<void>;
}
