/** Meta's webhook `from`/`recipient_id` fields are digits only, no "+" (e.g. "16505551234"). */
export function metaDigitsToE164(digits: string): string {
  const cleaned = digits.replace(/[^0-9]/g, "");
  return `+${cleaned}`;
}

export function normalizeCrmPhone(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || !/^\+[0-9(). -]+$/.test(trimmed)) return undefined;
  const phone = trimmed.replace(/[(). -]/g, "");
  return /^\+[1-9]\d{5,14}$/.test(phone) ? phone : undefined;
}

/**
 * Brazilian mobile numbers gained a 9th digit between 2012 and 2016; not every system
 * (including contacts already in HubSpot) was updated. This is our own engineering decision,
 * not something documented by Meta or HubSpot (see docs/architecture.md, "Fase 1 —
 * correções", item 10) — when resolving a +55 contact by phone, try both the 8-digit and
 * 9-digit mobile forms before creating a new contact.
 *
 * Only applies to +55 mobile numbers shaped as +55 DDD (2 digits) + subscriber number
 * (8 or 9 digits). Anything else returns just the input, unchanged.
 */
export function brazilianPhoneCandidates(e164: string): string[] {
  const match = /^\+55(\d{2})(\d{8,9})$/.exec(e164);
  if (!match) {
    return [e164];
  }
  const ddd = match[1];
  const subscriber = match[2];
  if (!ddd || !subscriber) {
    return [e164];
  }
  if (subscriber.length === 9 && subscriber.startsWith("9")) {
    return [e164, `+55${ddd}${subscriber.slice(1)}`];
  }
  if (subscriber.length === 8) {
    return [e164, `+55${ddd}9${subscriber}`];
  }
  return [e164];
}
