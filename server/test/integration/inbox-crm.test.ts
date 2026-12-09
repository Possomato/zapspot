import { expect, test } from "vitest";
import { HubSpotInboxCrm } from "../../src/adapters/hubspot/inbox-crm.js";

const scope = { tenantId: "tenant-test", contactId: "7", manager: false };
const numeric = { type: "number", label: "Valor" };
const writable = { type: "string", label: "Nome", modificationMetadata: { readOnlyValue: false } };
const readOnly = { ...writable, modificationMetadata: { readOnlyValue: true } };

function fixture(stageSchema: "visible" | "hidden" | "absent" = "visible") {
  const schemas = {
    contacts: { firstname: writable, email: writable, phone: writable, hubspot_owner_id: writable, private_note: writable,
      lifecyclestage: { ...writable, type: "enumeration", options: [
        { label: "Lead", value: "lead", displayOrder: 0 },
        { label: "Cliente", value: "customer", displayOrder: 1 },
      ] } },
    deals: { dealname: writable, amount: numeric,
      pipeline: { ...writable, type: "enumeration", label: "Funil personalizado" },
      ...(stageSchema === "absent" ? {} : {
        dealstage: { ...writable, type: "enumeration", label: "Etapa", hidden: stageSchema === "hidden" },
      }) },
    companies: { name: writable, domain: writable },
    leads: { hs_lead_name: writable, hs_analytics_source: {
      ...readOnly, hubspotDefined: true, label: "Lead Source",
    } },
  };
  const records = new Map([
    ["7", { firstname: "Maria", private_note: "Interno", phone: "+55110000", hubspot_owner_id: "5", lifecyclestage: "customer" }],
    ["8", { dealname: "Negócio 1", pipeline: "inbound", dealstage: "proposal" }],
    ["9", { dealname: "Negócio 2", pipeline: "inbound", dealstage: "proposal" }],
    ["10", { name: "Empresa" }], ["11", { hs_lead_name: "Lead", hs_analytics_source: "WEB" }],
  ]);
  const flags = { leadUnavailable: false, secondDealAssociated: true };
  const patches: unknown[] = [];
  const crm = new HubSpotInboxCrm({ getValidAccessToken: async () => "fake-token" }, "2026-09", async (url, init) => {
    const { pathname, searchParams } = new URL(String(url));
    const [, , resource, , objectType, id, , related] = pathname.split("/");
    if (resource === "owners") return Response.json({ results: [{ id: "5", firstName: "Ana" }] });
    if (resource === "properties") {
      const schema = schemas[objectType as keyof typeof schemas];
      return Response.json({ results: Object.entries(schema).map(([name, value]) => ({ name, ...value })) });
    }
    if (resource === "pipelines" && objectType === "0-3") return Response.json({ results: [
      { id: "inbound", label: "Entrada", displayOrder: 0, stages: [
        { id: "proposal", label: "Proposta", displayOrder: 0 },
      ] },
      { id: "other", label: "Outro", displayOrder: 1, stages: [
        { id: "qualified", label: "Qualificado", displayOrder: 0 },
      ] },
    ] });
    if (related === "0-3") {
      return Response.json(searchParams.has("after")
        ? { results: flags.secondDealAssociated ? [{ toObjectId: 9 }] : [] }
        : { results: [{ toObjectId: 8 }], paging: { next: { after: "page-two" } } });
    }
    if (related === "0-2") return Response.json({ results: [{ toObjectId: 10 }] });
    if (related === "0-136") return flags.leadUnavailable
      ? Response.json({}, { status: 403 })
      : Response.json({ results: [{ toObjectId: 11 }] });
    if (id === "batch" && init?.method === "POST") {
      const { inputs } = JSON.parse(String(init.body)) as { inputs: { id: string }[] };
      return Response.json({ results: inputs.filter(({ id }) => records.has(id)).map(({ id }) => ({ id, properties: records.get(id) })) });
    }
    if (!records.has(id!)) return Response.json({}, { status: 404 });
    if (init?.method === "PATCH") {
      const { properties } = JSON.parse(String(init.body));
      patches.push(properties);
      records.set(id!, { ...records.get(id!), ...properties });
    }
    return Response.json({ id, properties: records.get(id!) });
  });
  return { crm, records, flags, patches };
}

test("loads real properties and associated records across pages with an independent Lead error", async () => {
  const { crm, flags } = fixture();
  const first = await crm.read(scope);
  expect(first.contacts?.records[0]?.fields.find(({ key }) => key === "hubspot_owner_id")?.display).toBe("Ana");
  expect(first.deals?.records.map(({ id }) => id)).toEqual(["8"]);
  expect(first.companies?.records.map(({ id }) => id)).toEqual(["10"]);
  expect(first.leads?.records.map(({ id }) => id)).toEqual(["11"]);
  const second = await crm.read(scope, { objectType: "deals", after: first.deals!.nextAfter! });
  expect(second.deals?.records.map(({ id }) => id)).toEqual(["9"]);
  flags.leadUnavailable = true;
  const partial = await crm.read(scope);
  expect(partial.leads?.state).toBe("unavailable");
  expect(partial.deals?.state).toBe("ready");
});

test.each([
  ["contacts", "7", "firstname", "Maria"], ["deals", "9", "dealname", "Negócio 2"],
  ["companies", "10", "name", "Empresa"], ["leads", "11", "hs_lead_name", "Lead"],
] as const)("updates a verified %s record", async (type, id, field, initial) => {
  const { crm, records } = fixture();
  await crm.update(scope, type, id, { changes: { [field]: "Novo" }, original: { [field]: initial } });
  expect(records.get(id)).toHaveProperty(field, "Novo");
});

test.each([
  ["contacts", "7", "phone", "+55110000", "new", "invalid_property"],
  ["contacts", "7", "hubspot_owner_id", "5", "", "invalid_property"],
  ["leads", "11", "hs_analytics_source", "WEB", "", "invalid_property"],
  ["contacts", "7", "firstname", "Desatualizado", "new", "crm_conflict"],
  ["contacts", "7", "lifecyclestage", "customer", "lead", "lifecycle_forward_only"],
  ["deals", "9", "dealname", "Negócio 2", "new", "not_found"],
] as const)("rejects a write to %s %s %s as %s %s %s", async (type, id, field, original, changed, error) => {
  const { crm, records, flags } = fixture();
  flags.secondDealAssociated = false;
  await expect(crm.update(scope, type, id, { changes: { [field]: changed }, original: { [field]: original } }))
    .rejects.toMatchObject({ code: error });
  expect(records.get(id)).not.toHaveProperty(field, changed);
});

test("does not expose the owner directory to an inbox agent", async () => {
  const { crm } = fixture();
  const field = (await crm.read(scope)).contacts?.records[0]?.fields.find(({ key }) => key === "hubspot_owner_id");
  expect(field).toMatchObject({ editable: false, display: "Ana" });
  expect(field?.options).toBeUndefined();
});

test("managers can set a valid owner using its owner ID", async () => {
  const { crm, records } = fixture();
  await crm.update({ ...scope, manager: true }, "contacts", "7", {
    changes: { hubspot_owner_id: "" }, original: { hubspot_owner_id: "5" },
  });
  await crm.update({ ...scope, manager: true }, "contacts", "7", {
    changes: { hubspot_owner_id: "5" }, original: { hubspot_owner_id: "" },
  });
  expect(records.get("7")).toHaveProperty("hubspot_owner_id", "5");
});

test("only accepts a stage assigned to the target pipeline", async () => {
  const { crm, records } = fixture();
  const fields = (await crm.read(scope)).deals?.records[0]?.fields;
  expect(fields?.find(({ role }) => role === "pipeline")).toMatchObject({ label: "Funil personalizado", display: "Entrada" });
  expect(fields?.find(({ role }) => role === "stage")).toMatchObject({ display: "Proposta" });
  await expect(crm.update(scope, "deals", "8", {
    changes: { dealstage: "qualified" }, original: { dealstage: "proposal" },
  })).rejects.toMatchObject({ code: "invalid_property" });
  await crm.update(scope, "deals", "8", {
    changes: { pipeline: "other", dealstage: "qualified" },
    original: { pipeline: "inbound", dealstage: "proposal" },
  });
  expect(records.get("8")).toMatchObject({ pipeline: "other", dealstage: "qualified" });
});

test.each(["absent", "hidden"] as const)("keeps pipeline read-only when the stage schema is %s", async (stageSchema) => {
  const { crm, patches } = fixture(stageSchema);
  const fields = (await crm.read(scope)).deals?.records[0]?.fields;
  expect(fields?.find(({ role }) => role === "pipeline")).toMatchObject({ editable: false });
  await expect(crm.update(scope, "deals", "8", {
    changes: { pipeline: "other" }, original: { pipeline: "inbound" },
  })).rejects.toMatchObject({ code: "invalid_property" });
  expect(patches).toEqual([]);
});

test("excludes an otherwise writable property outside the CRM allowlist", async () => {
  const { crm, patches } = fixture();
  const fields = (await crm.read(scope)).contacts?.records[0]?.fields;
  expect(fields?.some(({ key }) => key === "private_note")).toBe(false);
  await expect(crm.update({ ...scope, manager: true }, "contacts", "7", {
    changes: { private_note: "Alterado" }, original: { private_note: "Interno" },
  })).rejects.toMatchObject({ code: "invalid_property" });
  expect(patches).toEqual([]);
});
