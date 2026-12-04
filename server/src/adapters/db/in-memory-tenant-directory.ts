import type { Tenant, TenantDirectory } from "../../ports/tenant-directory.js";

export class InMemoryTenantDirectory implements TenantDirectory {
  constructor(private readonly tenants: Tenant[] = []) {}

  async findByPortalId(hubspotPortalId: number): Promise<Tenant | null> {
    return this.tenants.find((tenant) => tenant.hubspotPortalId === hubspotPortalId) ?? null;
  }
}
