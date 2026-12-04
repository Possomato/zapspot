import type { Pool } from "pg";
import type { MetaWabaConnectionDirectory } from "../../ports/meta-waba-connection-directory.js";

export class PostgresMetaWabaConnectionDirectory implements MetaWabaConnectionDirectory {
  constructor(private readonly pool: Pool) {}

  async findTenantIdByPhoneNumberId(phoneNumberId: string): Promise<string | null> {
    const result = await this.pool.query<{ tenant_id: string }>(
      `select tenant_id from meta_waba_connections where phone_number_id = $1`,
      [phoneNumberId],
    );
    return result.rows[0]?.tenant_id ?? null;
  }
}
