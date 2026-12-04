import type { Pool } from "pg";

export const zapspotPropertyObjects = ["contacts", "leads", "deals", "companies"] as const;
export type ZapSpotPropertyObject = typeof zapspotPropertyObjects[number];

const dateFields = [
  ["first_inbound_at", "Primeira mensagem do cliente"],
  ["first_outbound_at", "Primeira mensagem da empresa"],
  ["last_inbound_at", "Última mensagem do cliente"],
  ["last_outbound_at", "Última mensagem da empresa"],
  ["waiting_since", "Aguardando equipe desde"],
  ["window_until", "Janela do WhatsApp aberta até"],
] as const;

export const zapspotProperties = [
  ...dateFields.map(([name, label]) => ({ name, label, type: "datetime", fieldType: "date" })),
  { name: "first_reply_minutes", label: "Tempo até a primeira resposta", type: "number", fieldType: "number" },
  { name: "recent_messages", label: "Últimas 10 mensagens", type: "string", fieldType: "textarea" },
  { name: "conversation_status", label: "Situação do atendimento", type: "enumeration", fieldType: "select",
    options: [
      { label: "Aguardando equipe", value: "waiting_for_team" },
      { label: "Aguardando cliente", value: "waiting_for_customer" },
    ] },
].map(property => ({ ...property, name: `zapspot_${property.name}`, label: `${property.label} - ZapSpot`, groupName: "zapspot" }));

type Message = { direction: "inbound" | "outbound"; content_type: string; text_body: string | null; happened_at: Date; automated?: boolean };
const mediaLabels: Record<string, string> = {
  image: "[Foto]", audio: "[Áudio]", document: "[Documento]", video: "[Vídeo]", template: "[Template]",
};

export function contactPropertyValues(messages: Message[], windowUntil: Date | null, includeText: boolean) {
  const firstInbound = messages.find(message => message.direction === "inbound");
  const firstOutbound = messages.find(message => message.direction === "outbound");
  const firstReply = firstInbound && messages.find(message =>
    message.direction === "outbound" && !message.automated && message.happened_at >= firstInbound.happened_at);
  const recentFirst = [...messages].reverse();
  const lastInbound = recentFirst.find(message => message.direction === "inbound");
  const lastOutbound = recentFirst.find(message => message.direction === "outbound");
  const serviceMessages = messages.filter(message => !message.automated);
  const last = serviceMessages.at(-1);
  const latestOutboundIndex = serviceMessages.map(message => message.direction).lastIndexOf("outbound");
  const waitingSince = last?.direction === "inbound"
    ? serviceMessages[latestOutboundIndex + 1] : undefined;
  return {
    zapspot_first_inbound_at: firstInbound?.happened_at.toISOString() ?? "",
    zapspot_first_outbound_at: firstOutbound?.happened_at.toISOString() ?? "",
    zapspot_last_inbound_at: lastInbound?.happened_at.toISOString() ?? "",
    zapspot_last_outbound_at: lastOutbound?.happened_at.toISOString() ?? "",
    zapspot_waiting_since: waitingSince?.happened_at.toISOString() ?? "",
    zapspot_window_until: windowUntil?.toISOString() ?? "",
    zapspot_first_reply_minutes: firstInbound && firstReply
      ? String(Math.floor((+firstReply.happened_at - +firstInbound.happened_at) / 60000)) : "",
    zapspot_conversation_status: last ? (last.direction === "inbound" ? "waiting_for_team" : "waiting_for_customer") : "",
    ...(includeText ? { zapspot_recent_messages: messages.slice(-10).map(message =>
      `${message.happened_at.toISOString()} · ${message.direction === "inbound" ? "Cliente" : message.automated ? "Automação" : "Equipe"} · ${[
        mediaLabels[message.content_type], message.text_body?.replace(/\s+/g, " ").trim().slice(0, 2000),
      ].filter(Boolean).join(" ") || "[Mensagem]"}`).join("\n") } : {}),
  };
}

async function hubspotRequest(token: string, path: string, method = "GET", body?: unknown) {
  return fetch(`https://api.hubapi.com${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
}

export async function provisionZapspotProperties(token: string, version: string, object: ZapSpotPropertyObject) {
  const path = `/crm/properties/${version}/${object}`;
  const group = await hubspotRequest(token, `${path}/groups/zapspot`);
  if (group.status === 404) {
    const created = await hubspotRequest(token, `${path}/groups`, "POST", { name: "zapspot", label: "ZapSpot" });
    if (!created.ok && created.status !== 409) throw new Error(`Creating ${object} group: HTTP ${created.status}`);
  } else if (!group.ok) throw new Error(`Reading ${object} group: HTTP ${group.status}`);
  for (const property of zapspotProperties) {
    const existing = await hubspotRequest(token, `${path}/${property.name}`);
    if (existing.ok) {
      const current = await existing.json() as { type: string; fieldType: string };
      if (current.type !== property.type || current.fieldType !== property.fieldType) {
        throw new Error(`Incompatible property ${object}.${property.name}`);
      }
      continue;
    }
    if (existing.status !== 404) throw new Error(`Reading ${object} property: HTTP ${existing.status}`);
    const created = await hubspotRequest(token, path, "POST", property);
    if (!created.ok) throw new Error(`Creating ${object}.${property.name}: HTTP ${created.status}`);
  }
}

export async function syncZapspotContactProperties(input: {
  pool: Pool; tenantId: string; contactId: string; token: string; version: string; includeText: boolean;
}) {
  const { pool, tenantId, contactId, token, version, includeText } = input;
  const { rows } = await pool.query<Message>(
    `select m.direction, m.content_type, m.text_body,
            m.integration_idempotency_id like 'workflow:%' as automated,
            case when m.direction = 'outbound' then coalesce(m.sent_at, m.created_at) else m.created_at end as happened_at
     from messages m
     join contacts_map c on c.id = m.contact_id and c.tenant_id = m.tenant_id
     where c.tenant_id = $1 and c.hubspot_contact_id = $2
       and (m.direction = 'inbound' or m.status in ('sent', 'delivered', 'read', 'played'))
     order by happened_at, m.id`, [tenantId, contactId]);
  const { rows: windows } = await pool.query<{ window_until: Date | null }>(
    `select max(v.window_open_until) as window_until
     from conversations v join contacts_map c on c.id = v.contact_id and c.tenant_id = v.tenant_id
     where c.tenant_id = $1 and c.hubspot_contact_id = $2`, [tenantId, contactId]);

  const values = contactPropertyValues(rows, windows[0]?.window_until ?? null, includeText);
  const path = `/crm/objects/${version}/contacts/${encodeURIComponent(contactId)}`;
  const current = await hubspotRequest(token, `${path}?properties=${Object.keys(values).join(",")}`);
  if (!current.ok) throw new Error(`Reading contact properties: HTTP ${current.status}`);
  const { properties } = await current.json() as { properties: Record<string, string | null> };
  const changed = Object.fromEntries(zapspotProperties.flatMap(({ name, type }) => {
    const value = values[name as keyof typeof values];
    const currentValue = properties[name] ?? "";
    if (value === undefined || value === currentValue) return [];
    if (type === "datetime" && Date.parse(currentValue) === Date.parse(value)) return [];
    return [[name, value]];
  }));
  if (Object.keys(changed).length === 0) return 0;
  const response = await hubspotRequest(token, path, "PATCH", { properties: changed });
  if (!response.ok) throw new Error(`Updating contact properties: HTTP ${response.status}`);
  return Object.keys(changed).length;
}
