import { brazilianPhoneCandidates } from "../domain/phone.js";
import type { Contact, ContactRepository } from "../ports/contact-repository.js";
import type { HubSpotClient } from "../ports/hubspot-client.js";

export interface ResolveOrCreateContactDeps {
  contacts: ContactRepository;
  hubSpotClient: HubSpotClient;
}

/**
 * `findByAnyPhone` is a read-only fast path (skips the HubSpot call when we already know the
 * contact). It is NOT what makes this race-safe under concurrency — `contacts.upsert` is: two
 * concurrent calls for the same phone number may both miss the fast path and both call
 * `findOrCreateContactByPhone`, but `upsert` always collapses them to the same row (see
 * ports/contact-repository.ts).
 */
export async function resolveOrCreateContact(
  deps: ResolveOrCreateContactDeps,
  tenantId: string,
  phoneE164: string,
): Promise<Contact> {
  const candidates = brazilianPhoneCandidates(phoneE164);
  const existing = await deps.contacts.findByAnyPhone(tenantId, candidates);
  if (existing) {
    return existing;
  }
  const { hubspotContactId } = await deps.hubSpotClient.findOrCreateContactByPhone(tenantId, phoneE164);
  return deps.contacts.upsert(tenantId, phoneE164, hubspotContactId);
}
