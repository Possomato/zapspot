import type { Pool } from "pg";
import type { Contact, ContactRepository } from "../../ports/contact-repository.js";

interface Row {
  id: string;
  tenant_id: string;
  hubspot_contact_id: string;
  phone_e164: string;
}

function toContact(row: Row): Contact {
  return { id: row.id, tenantId: row.tenant_id, hubspotContactId: row.hubspot_contact_id, phoneE164: row.phone_e164 };
}

export class PostgresContactRepository implements ContactRepository {
  constructor(private readonly pool: Pool) {}

  async findByAnyPhone(tenantId: string, candidates: string[]): Promise<Contact | null> {
    if (candidates.length === 0) {
      return null;
    }
    const result = await this.pool.query<Row>(
      `select id, tenant_id, hubspot_contact_id, phone_e164
       from contacts_map
       where tenant_id = $1 and phone_e164 = any($2::text[])
       limit 1`,
      [tenantId, candidates],
    );
    return result.rows[0] ? toContact(result.rows[0]) : null;
  }

  async upsert(tenantId: string, primaryPhone: string, hubspotContactId: string): Promise<Contact> {
    // No-op update on conflict, just to force RETURNING the pre-existing row (same trick as
    // conversations' getOrCreate) — never overwrites an existing hubspot_contact_id with a
    // possibly-different value from the losing side of the race.
    const result = await this.pool.query<Row>(
      `insert into contacts_map (tenant_id, hubspot_contact_id, phone_e164)
       values ($1, $2, $3)
       on conflict (tenant_id, phone_e164) where phone_e164 is not null
       do update set phone_e164 = excluded.phone_e164
       returning id, tenant_id, hubspot_contact_id, phone_e164`,
      [tenantId, hubspotContactId, primaryPhone],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error("Failed to upsert contacts_map row");
    }
    return toContact(row);
  }
}
