import { randomUUID } from "node:crypto";
import type {
  GetPhoneNumberResult,
  MetaClient,
  SendTextMessageParams,
  SendTextMessageResult,
} from "../../ports/meta-client.js";

export class FakeMetaClient implements MetaClient {
  public readonly sentMessages: SendTextMessageParams[] = [];

  async sendTextMessage(params: SendTextMessageParams): Promise<SendTextMessageResult> {
    this.sentMessages.push(params);
    return { wamid: `wamid.fake-${randomUUID()}` };
  }

  async getPhoneNumber(phoneNumberId: string): Promise<GetPhoneNumberResult> {
    return {
      id: phoneNumberId,
      displayPhoneNumber: "+15550000000",
      verifiedName: "Fake Test Business",
      qualityRating: "GREEN",
    };
  }
}
