import type { Pool } from "pg";
import type { TenantSetupStore } from "../../application/provision-tenant.js";

export class PostgresTenantSetup implements TenantSetupStore {
  constructor(private readonly pool: Pool, private readonly appId: string | undefined) {}

  async get(tenantId: string) {
    const { rows } = await this.pool.query<{
      propertiesReady: boolean; folderId: string | null; filesAllowed: boolean;
    }>(
      `select s.properties_ready_at is not null as "propertiesReady", s.files_folder_id as "folderId",
              array['files.read', 'files.write'] <@ o.scopes as "filesAllowed"
       from tenants t join hubspot_oauth_tokens o on o.tenant_id = t.id
       left join tenant_setup s on s.tenant_id = t.id
       where t.id = $1 and t.hubspot_app_id = $2 and t.status = 'active'`, [tenantId, this.appId],
    );
    return rows[0] ?? null;
  }

  async markProperties(tenantId: string) {
    await this.pool.query(
      `insert into tenant_setup (tenant_id, properties_ready_at) values ($1, now())
       on conflict (tenant_id) do update set properties_ready_at = now(), updated_at = now()`, [tenantId],
    );
  }

  async recordFolder(tenantId: string, folderId: string) {
    await this.pool.query(
      `insert into tenant_setup (tenant_id, files_folder_id) values ($1, $2)
       on conflict (tenant_id) do update set files_folder_id = excluded.files_folder_id, updated_at = now()`,
      [tenantId, folderId],
    );
  }

  async recordError(tenantId: string, error: string) {
    await this.pool.query(
      `insert into tenant_setup (tenant_id, last_error)
       select id, $2 from tenants where id = $1
       on conflict (tenant_id) do update set last_error = excluded.last_error, updated_at = now()`, [tenantId, error],
    );
  }

  async clearError(tenantId: string) {
    await this.pool.query(
      "update tenant_setup set last_error = null, updated_at = now() where tenant_id = $1 and last_error is not null",
      [tenantId],
    );
  }

  async mirrorFolder(tenantId: string, pilotPortalId: string, pilotFolderId: string) {
    const { rows } = await this.pool.query<{ folder_id: string | null }>(
      `select coalesce(s.files_folder_id,
                case when t.hubspot_portal_id::text = $2 then nullif($3, '') end) as folder_id
       from tenants t join hubspot_oauth_tokens o on o.tenant_id = t.id
       left join tenant_setup s on s.tenant_id = t.id
       where t.id = $1 and t.status = 'active' and 'files.write' = any(o.scopes)`,
      [tenantId, pilotPortalId, pilotFolderId],
    );
    return rows[0]?.folder_id ?? undefined;
  }
}
