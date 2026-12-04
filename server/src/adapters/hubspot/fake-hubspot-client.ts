import { randomUUID } from "node:crypto";
import type {
  FindOrCreateContactByPhoneResult,
  HubSpotClient,
  PublishInboundMessageParams,
  PublishInboundMessageResult,
} from "../../ports/hubspot-client.js";

export class FakeHubSpotClient implements HubSpotClient {
  public readonly publishedMessages: PublishInboundMessageParams[] = [];
  private readonly contactsByPhone = new Map<string, string>();

  async publishInboundMessage(
    params: PublishInboundMessageParams,
  ): Promise<PublishInboundMessageResult> {
    this.publishedMessages.push(params);
    return { hubspotMessageId: `hs-fake-${randomUUID()}` };
  }

  async findOrCreateContactByPhone(tenantId: string, phoneE164: string): Promise<FindOrCreateContactByPhoneResult> {
    const key = `${tenantId}:${phoneE164}`;
    const existing = this.contactsByPhone.get(key);
    if (existing) {
      return { hubspotContactId: existing, isNew: false };
    }
    const hubspotContactId = `contact-fake-${randomUUID()}`;
    this.contactsByPhone.set(key, hubspotContactId);
    return { hubspotContactId, isNew: true };
  }
}
