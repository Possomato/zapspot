export interface HubSpotThreadTarget {
  tenantId: string;
  threadId: string;
  hubspotContactId: string;
  channelAccountId: string;
}

/** Custom channels `FileAttachment`: a file already uploaded through the Files API. */
export interface HubSpotFileAttachment {
  fileId: string;
  fileUsageType: "IMAGE" | "AUDIO" | "VOICE_RECORDING" | "STICKER" | "OTHER";
}

export interface PublishInboundMessageParams {
  /** Which tenant's OAuth access token to use (RealHubSpotClient resolves/refreshes it via
   * HubSpotTokenStore) — added in Fase 3; the fake ignores it. */
  tenantId: string;
  channelId: string;
  channelAccountId: string;
  integrationIdempotencyId: string;
  text: string;
  senderDeliveryIdentifier: { type: "HS_PHONE_NUMBER" | "CHANNEL_SPECIFIC_OPAQUE_ID"; value: string };
  recipientDeliveryIdentifier?: { type: "HS_PHONE_NUMBER"; value: string };
  senderName?: string;
  attachment?: HubSpotFileAttachment;
}

export interface PublishInboundMessageResult {
  hubspotMessageId: string;
  hubspotThreadId?: string;
}

export interface FindOrCreateContactByPhoneResult {
  hubspotContactId: string;
  isNew: boolean;
}

/**
 * Port for the HubSpot Conversations Custom Channels API
 * (POST /conversations/custom-channels/{HUBSPOT_CUSTOM_CHANNELS_API_VERSION}/{channelId}/messages)
 * plus the CRM Contacts API calls our own contact bookkeeping needs. See
 * adapters/hubspot/real-hubspot-client.ts and docs/architecture.md ("Fase 3") for exactly
 * what's confirmed in HubSpot's docs vs. still an assumption for each call.
 */
export interface HubSpotClient {
  publishInboundMessage(params: PublishInboundMessageParams): Promise<PublishInboundMessageResult>;

  /** CRM Contacts: search by phone property, create if not found.
   * POST /crm/objects/{HUBSPOT_CRM_API_VERSION}/contacts/search (filterGroups on the `phone`
   * property, EQ) and, if nothing matches, POST /crm/objects/{HUBSPOT_CRM_API_VERSION}/contacts. */
  findOrCreateContactByPhone(tenantId: string, phoneE164: string): Promise<FindOrCreateContactByPhoneResult>;
}
