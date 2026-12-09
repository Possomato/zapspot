import type { Pool } from "pg";
import type { Env } from "../../config/env.js";
import type { HubSpotTokenStore } from "../../ports/hubspot-token-store.js";
import type { ContactWhatsAppCardDeps } from "../../routes/contact-whatsapp-card.js";
import type { WebInboxDeps } from "../../routes/web-inbox.js";
import { HubSpotInboxCrm } from "../hubspot/inbox-crm.js";
import { ContactCardOwners } from "../hubspot/contact-card-owners.js";
import { PostgresContactCardHistory } from "./postgres-contact-card-history.js";

const pageSize = 40;

export function buildWebInbox(
  env: Env, pool: Pool, tokens: HubSpotTokenStore, card?: ContactWhatsAppCardDeps,
): WebInboxDeps | undefined {
  const portalId = env.ZAPSPOT_INBOX_PORTAL;
  if (!portalId) return undefined;
  const portalAllowed = env.HUBSPOT_SITE_ALLOWED_PORTALS === "*" ||
    env.HUBSPOT_SITE_ALLOWED_PORTALS.split(",").includes(portalId);
  if (!card || !portalAllowed ||
      !env.ZAPSPOT_INBOX_USERS || !card.stageUpload || !card.sendTemplate) {
    throw new Error("Web Inbox requires an allowed HubSpot portal, Inbox users and the card media and template services");
  }
  const pairs = env.ZAPSPOT_INBOX_USERS.split(",").map((entry) => entry.split(":") as [string, string]);
  const hashes = new Map(pairs);
  if (hashes.size !== pairs.length || new Set(hashes.values()).size !== hashes.size) {
    throw new Error("Web Inbox users and credentials must be unique");
  }
  const tenants = new PostgresContactCardHistory(pool);
  const owners = new ContactCardOwners(tokens, env.HUBSPOT_CRM_API_VERSION);

  return {
    portalId, hashes, card, crm: new HubSpotInboxCrm(tokens, env.HUBSPOT_CRM_API_VERSION),
    list: async (userId, after) => {
      const tenant = await tenants.findTenant(portalId, card.appId);
      if (!tenant) return { items: [], nextAfter: null };
      const { rows } = await pool.query<{ id: string; phone: string; last_at: Date | null; preview: string }>(
        `select c.hubspot_contact_id as id, c.phone_e164 as phone, latest.created_at as last_at,
             coalesce(nullif(latest.text_body, ''),
               case latest.content_type when 'audio' then 'Mensagem de áudio' when 'image' then 'Imagem'
                 when 'document' then 'Documento' when 'template' then 'Mensagem de modelo' else '' end) as preview
         from contacts_map c
         join lateral (
           select m.created_at, m.text_body, m.content_type from messages m
           join channel_accounts ca on ca.id = m.channel_account_id and ca.tenant_id = m.tenant_id
           join meta_waba_connections w on w.id = ca.meta_waba_connection_id and w.tenant_id = ca.tenant_id
           where m.tenant_id = c.tenant_id and m.contact_id = c.id and w.status = 'active'
           order by m.created_at desc, m.id desc limit 1
         ) latest on true
         where c.tenant_id = $1 and ($2::text is null or c.hubspot_contact_id > $2)
         order by c.hubspot_contact_id limit $3`, [tenant, after ?? null, pageSize + 1],
      );
      const page = rows.slice(0, pageSize);
      const names = await owners.readInboxContacts(tenant, page.map(({ id }) => id), userId,
        card.managers.has(`${portalId}:${userId}`));
      return {
        items: page.filter(({ id }) => names.has(id)).map(({ id, phone, preview, last_at }) => ({
          id, name: names.get(id) || phone || "Contato", phone, preview: preview.slice(0, 140),
          lastAt: last_at?.toISOString() ?? null,
        })),
        nextAfter: rows.length > pageSize ? page.at(-1)!.id : null,
      };
    },
  };
}
