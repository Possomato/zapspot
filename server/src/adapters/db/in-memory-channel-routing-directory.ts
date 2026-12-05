import type { ChannelRouting, ChannelRoutingDirectory } from "../../ports/channel-routing-directory.js";

export class InMemoryChannelRoutingDirectory implements ChannelRoutingDirectory {
  constructor(private readonly routings: ChannelRouting[] = []) {}

  async findByPhoneNumberId(phoneNumberId: string): Promise<ChannelRouting | null> {
    return this.routings.find((r) => r.phoneNumberId === phoneNumberId) ?? null;
  }

  async findByHubSpotChannelAccountId(hubspotChannelAccountId: string, tenantId?: string): Promise<ChannelRouting | null> {
    const matches = this.routings.filter(r => r.hubspotChannelAccountId === hubspotChannelAccountId &&
      (!tenantId || r.tenantId === tenantId));
    return matches.length === 1 ? matches[0]! : null;
  }
}
