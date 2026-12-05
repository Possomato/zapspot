import type { Pool } from "pg";
import type { Tenant, TenantDirectory } from "../../ports/tenant-directory.js";

export class PostgresTenantDirectory implements TenantDirectory {
  constructor(private readonly pool: Pool) {}

  async findByPortalId(hubspotPortalId: number): Promise<Tenant | null> {
    const result = await this.pool.query<{ id: string; hubspot_portal_id: string }>(
      `select id, hubspot_portal_id from tenants where hubspot_portal_id = $1 and status = 'active'`,
      [hubspotPortalId],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return { id: row.id, hubspotPortalId: Number(row.hubspot_portal_id) };
  }
}
