import { HubSpotInboxCrm } from "../src/adapters/hubspot/inbox-crm.js";
import type { InboxCrmObjectType } from "../src/ports/inbox-crm.js";

type Values = Record<string, string>;
const options = (entries: Record<string, string>) =>
  Object.entries(entries).map(([value, label], displayOrder) => ({ value, label, displayOrder }));
const schema = (label: string, type = "string", choices?: ReturnType<typeof options>, readOnlyValue = false) =>
  ({ label, type, options: choices, hubspotDefined: true, modificationMetadata: { readOnlyValue } });

const schemas = {
  contacts: {
    firstname: schema("Nome"), lastname: schema("Sobrenome"), email: schema("E-mail"), phone: schema("Telefone"),
    hubspot_owner_id: schema("Proprietário"), lifecyclestage: schema("Ciclo de vida", "enumeration",
      options({ lead: "Lead", opportunity: "Oportunidade", customer: "Cliente" })),
  },
  deals: {
    dealname: schema("Nome do negócio"), pipeline: schema("Pipeline", "enumeration"), dealstage: schema("Etapa", "enumeration"),
    amount: schema("Valor", "number"), deal_currency_code: schema("Moeda"), closedate: schema("Fechamento", "datetime"),
  },
  leads: {
    hs_lead_name: schema("Nome do lead"), hs_pipeline: schema("Pipeline de leads", "enumeration"),
    hs_pipeline_stage: schema("Etapa do lead", "enumeration"), hs_analytics_source: schema("Fonte do lead", "enumeration",
      options({ chat: "WhatsApp", forms: "Formulário" }), true),
  },
  companies: {
    name: schema("Nome da empresa"), domain: schema("Domínio"), phone: schema("Telefone"),
    hubspot_owner_id: schema("Proprietário"),
  },
};

const pipelines = {
  "0-3": [
    { id: "commercial", label: "Comercial", displayOrder: 0, stages: [
      { id: "proposal", label: "Proposta enviada", displayOrder: 0 },
      { id: "won", label: "Fechado ganho", displayOrder: 1 },
    ] },
    { id: "renewals", label: "Renovação", displayOrder: 1, stages: [
      { id: "review", label: "Em revisão", displayOrder: 0 },
    ] },
  ],
  "0-136": [
    { id: "acquisition", label: "Prospecção", displayOrder: 0, stages: [
      { id: "new", label: "Novo", displayOrder: 0 }, { id: "contacted", label: "Em contato", displayOrder: 1 },
      { id: "qualified", label: "Qualificado", displayOrder: 2 },
    ] },
  ],
};

const associations: Record<string, Record<string, string[]>> = {
  "101": { "0-3": ["201", "203"], "0-136": ["301"], "0-2": ["401"] },
  "102": { "0-136": ["302"] },
  "103": { "0-3": ["202"] },
  "104": { "0-136": ["303"] },
};

export function buildInboxPreviewCrm(contacts: { id: string; name: string }[]) {
  const records: Record<InboxCrmObjectType, Record<string, Values>> = {
    contacts: Object.fromEntries(contacts.map(({ id, name }, position) => {
      const [firstname = "", ...rest] = name.split(" ");
      return [id, { firstname, lastname: rest.join(" "), email: firstname.toLowerCase() + "@example.com",
        phone: "+55 11 90000-0" + id, hubspot_owner_id: "1",
        lifecyclestage: ["opportunity", "lead", "customer", "lead"][position] ?? "lead" }];
    })),
    deals: {
      "201": { dealname: "Consultoria de documentação", pipeline: "commercial", dealstage: "proposal",
        amount: "2400", deal_currency_code: "BRL", closedate: "2026-12-18T12:00:00.000Z" },
      "202": { dealname: "Análise documental", pipeline: "commercial", dealstage: "won",
        amount: "1200", deal_currency_code: "BRL", closedate: "2026-12-02T12:00:00.000Z" },
      "203": { dealname: "Renovação de consultoria", pipeline: "renewals", dealstage: "review",
        amount: "1800", deal_currency_code: "BRL" },
    },
    leads: {
      "301": { hs_lead_name: "Marina Costa · WhatsApp", hs_pipeline: "acquisition",
        hs_pipeline_stage: "qualified", hs_analytics_source: "chat" },
      "302": { hs_lead_name: "Bruno Almeida · WhatsApp", hs_pipeline: "acquisition",
        hs_pipeline_stage: "contacted", hs_analytics_source: "chat" },
      "303": { hs_lead_name: "Diego Martins · WhatsApp", hs_pipeline: "acquisition",
        hs_pipeline_stage: "new", hs_analytics_source: "forms" },
    },
    companies: {
      "401": { name: "Costa Consultoria", domain: "costa.example.com", phone: "+55 11 90000-0401", hubspot_owner_id: "1" },
    },
  };
  const crm = new HubSpotInboxCrm({ getValidAccessToken: async () => "local-fixture" }, "preview", async (url, init) => {
    const { pathname, searchParams } = new URL(String(url));
    const [, , endpoint, , type, id, , related] = pathname.split("/");
    if (endpoint === "owners") return Response.json({ results: searchParams.get("archived") === "true" ? []
      : [{ id: "1", firstName: "Ana", lastName: "Ribeiro" }, { id: "2", firstName: "Beto", lastName: "Lima" }] });
    if (endpoint === "properties" && type && Object.hasOwn(schemas, type)) {
      return Response.json({ results: Object.entries(schemas[type as InboxCrmObjectType]).map(
        ([name, definition]) => ({ name, ...definition })) });
    }
    if (endpoint === "pipelines") return Response.json({ results: pipelines[type as keyof typeof pipelines] ?? [] });
    if (id && related) {
      if (id === "103" && related === "0-136") return new Response(null, { status: 403 });
      const all = associations[id]?.[related] ?? [];
      const offset = searchParams.get("after") === "second" ? 1 : 0;
      return Response.json({ results: all.slice(offset, offset + 1).map((toObjectId) => ({ toObjectId })),
        ...(!offset && all.length > 1 ? { paging: { next: { after: "second" } } } : {}) });
    }
    if (!id || !type || !Object.hasOwn(records, type)) return new Response(null, { status: 404 });
    const byId = records[type as InboxCrmObjectType];
    if (id === "batch" && init?.method === "POST") {
      const { inputs } = JSON.parse(String(init.body)) as { inputs: { id: string }[] };
      return Response.json({ results: inputs.filter(({ id }) => Object.hasOwn(byId, id))
        .map(({ id }) => ({ id, properties: byId[id] })) });
    }
    const values = byId[id];
    if (!values) return new Response(null, { status: 404 });
    if (init?.method === "PATCH") Object.assign(values, JSON.parse(String(init.body)).properties);
    return Response.json({ id, properties: values });
  });
  return { crm, contactName: (id: string) => {
    const values = records.contacts[id];
    return [values?.firstname, values?.lastname].filter(Boolean).join(" ");
  } };
}
