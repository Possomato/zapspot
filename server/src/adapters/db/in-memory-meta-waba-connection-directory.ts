import type { MetaWabaConnectionDirectory } from "../../ports/meta-waba-connection-directory.js";

export class InMemoryMetaWabaConnectionDirectory implements MetaWabaConnectionDirectory {
  constructor(private readonly connections: { phoneNumberId: string; tenantId: string }[] = []) {}

  async findTenantIdByPhoneNumberId(phoneNumberId: string): Promise<string | null> {
    return this.connections.find((c) => c.phoneNumberId === phoneNumberId)?.tenantId ?? null;
  }
}
