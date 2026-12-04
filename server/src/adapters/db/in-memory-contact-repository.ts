import { randomUUID } from "node:crypto";
import type { Contact, ContactRepository } from "../../ports/contact-repository.js";

export class InMemoryContactRepository implements ContactRepository {
  public readonly contacts: Contact[] = [];

  async findByAnyPhone(tenantId: string, candidates: string[]): Promise<Contact | null> {
    return (
      this.contacts.find((c) => c.tenantId === tenantId && candidates.includes(c.phoneE164)) ?? null
    );
  }

  /** No `await` anywhere in this body on purpose: JS's run-to-completion semantics make this
   * check-then-push atomic with respect to any other in-flight call, which is what makes the
   * concurrent-contact-creation test meaningful without needing a real database. */
  async upsert(tenantId: string, primaryPhone: string, hubspotContactId: string): Promise<Contact> {
    const existing = this.contacts.find((c) => c.tenantId === tenantId && c.phoneE164 === primaryPhone);
    if (existing) {
      return existing;
    }
    const contact: Contact = { id: randomUUID(), tenantId, hubspotContactId, phoneE164: primaryPhone };
    this.contacts.push(contact);
    return contact;
  }
}
