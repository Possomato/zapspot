export interface ChannelRouting {
  tenantId: string;
  channelAccountId: string;
  hubspotChannelId: string;
  hubspotChannelAccountId: string;
  phoneNumberId: string;
  hubspotDeliveryPhone?: string;
}

/** Joins channel_accounts + custom_channels + meta_waba_connections — everything a worker
 * needs to move a message between the two sides, keyed either by the Meta phone number (for
 * inbound) or by the HubSpot channel account id (for outbound). */
export interface ChannelRoutingDirectory {
  findByPhoneNumberId(phoneNumberId: string): Promise<ChannelRouting | null>;
  findByHubSpotChannelAccountId(hubspotChannelAccountId: string, tenantId?: string): Promise<ChannelRouting | null>;
}
