import { z } from "zod";
import { normalizeCrmPhone } from "../../domain/phone.js";
import type { HubSpotTokenStore } from "../../ports/hubspot-token-store.js";

const contactSchema = z.object({
  properties: z.object({
    hubspot_owner_id: z.string().regex(/^\d*$/).nullish(),
    firstname: z.string().nullish(),
    lastname: z.string().nullish(),
    phone: z.string().nullish(),
  }),
});
const ownerSchema = z.object({ archived: z.boolean(), userId: z.number().int().positive().nullish() });
const authorSchema = z.object({ firstName: z.string().nullish(), lastName: z.string().nullish() });

export class ContactCardOwners {
  constructor(
    private readonly tokens: HubSpotTokenStore,
    private readonly apiVersion: string,
    private readonly baseUrl = "https://api.hubapi.com",
  ) {}

  private async get(tenantId: string, path: string): Promise<Response> {
    const token = await this.tokens.getValidAccessToken(tenantId);
    return fetch(new URL(path, this.baseUrl), {
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(4500),
    });
  }

  async readContact(tenantId: string, contactId: string): Promise<{
    ownerUserId: string | null; contactName?: string; crmPhone?: string;
  } | null> {
    const response = await this.get(tenantId,
      `/crm/objects/${this.apiVersion}/contacts/${encodeURIComponent(contactId)}?properties=hubspot_owner_id,firstname,lastname,phone`,
    );
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("HubSpot contact lookup failed");
    const { properties } = contactSchema.parse(await response.json());
    const contactName = [properties.firstname?.trim(), properties.lastname?.trim()].filter(Boolean).join(" ");
    const crmPhone = normalizeCrmPhone(properties.phone);
    const contact = { ...(contactName ? { contactName } : {}), ...(crmPhone ? { crmPhone } : {}) };
    if (!properties.hubspot_owner_id) return { ...contact, ownerUserId: null };

    const owner = await this.get(tenantId, `/crm/owners/${this.apiVersion}/${properties.hubspot_owner_id}`);
    if (owner.status === 404) return { ...contact, ownerUserId: null };
    if (!owner.ok) throw new Error("HubSpot owner lookup failed");
    const { userId, archived } = ownerSchema.parse(await owner.json());
    return { ...contact, ownerUserId: archived || userId == null ? null : String(userId) };
  }

  async readAuthorName(tenantId: string, userId: string): Promise<string | undefined> {
    const response = await this.get(tenantId, `/crm/owners/${this.apiVersion}/${encodeURIComponent(userId)}?idProperty=userId`);
    if (!response.ok) return undefined;
    const { firstName, lastName } = authorSchema.parse(await response.json());
    return [firstName?.trim(), lastName?.trim()].filter(Boolean).join(" ") || undefined;
  }
}
