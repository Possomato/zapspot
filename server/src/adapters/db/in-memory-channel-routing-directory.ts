import type { ChannelRouting, ChannelRoutingDirectory } from "../../ports/channel-routing-directory.js";

export class InMemoryChannelRoutingDirectory implements ChannelRoutingDirectory {
  constructor(private readonly routings: ChannelRouting[] = []) {}

  async findByPhoneNumberId(phoneNumberId: string): Promise<ChannelRouting | null> {
    return this.routings.find((r) => r.phoneNumberId === phoneNumberId) ?? null;
  }

  async findByHubSpotChannelAccountId(hubspotChannelAccountId: string): Promise<ChannelRouting | null> {
    return this.routings.find((r) => r.hubspotChannelAccountId === hubspotChannelAccountId) ?? null;
  }
}
