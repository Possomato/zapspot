export interface Contact {
  id: string;
  tenantId: string;
  hubspotContactId: string;
  phoneE164: string;
}

export interface ContactRepository {
  /** Read-only fast path: tries every candidate (see domain/phone.ts for the +55 9th-digit
   * variants). Not itself race-safe — callers must still go through `upsert` before treating
   * a miss as "truly doesn't exist", since another concurrent inbound message from the same
   * number may be creating it at the same time. */
  findByAnyPhone(tenantId: string, candidates: string[]): Promise<Contact | null>;

  /** Atomic find-or-create on (tenantId, primaryPhone) — INSERT ... ON CONFLICT ... DO UPDATE
   * ... RETURNING under Postgres, so two concurrent calls for the same phone number always
   * collapse to one row (whichever wins the race; the loser's `hubspotContactId` is
   * discarded, the existing row's is kept). This is what actually prevents duplicate
   * contacts under concurrency — `findByAnyPhone` is just an optimization to skip calling
   * HubSpot when we already know the contact locally. */
  upsert(tenantId: string, primaryPhone: string, hubspotContactId: string): Promise<Contact>;
}
