import { z } from "zod";
import type { HubSpotTokenStore } from "../../ports/hubspot-token-store.js";
import {
  InboxCrmError, inboxCrmObjectTypes, type InboxCrm, type InboxCrmField, type InboxCrmGroup,
  type InboxCrmObjectType, type InboxCrmOption, type InboxCrmPage, type InboxCrmPatch, type InboxCrmScope,
} from "../../ports/inbox-crm.js";

const idPattern = /^[1-9]\d{0,18}$/;
const recordId = z.union([z.string(), z.number().int().positive().max(Number.MAX_SAFE_INTEGER)])
  .transform(String).pipe(z.string().regex(idPattern));
const property = z.object({
  name: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/),
  label: z.string(),
  type: z.string(),
  fieldType: z.string().optional(),
  hidden: z.boolean().optional(),
  archived: z.boolean().optional(),
  calculated: z.boolean().optional(),
  hubspotDefined: z.boolean().optional(),
  externalOptions: z.boolean().optional(),
  modificationMetadata: z.object({ readOnlyValue: z.boolean().optional() }).optional(),
  options: z.array(z.object({
    value: z.string(), label: z.string(), displayOrder: z.number().optional(), hidden: z.boolean().optional(),
  })).optional(),
});
type Property = z.infer<typeof property>;

const option = z.object({ id: z.string(), label: z.string(), displayOrder: z.number() });
const pipelines = z.object({ results: z.array(option.extend({ stages: z.array(option) })) });
const nextPage = { paging: z.object({ next: z.object({
  after: z.union([z.string().min(1).max(1024), z.number().int()]).transform(String),
}).optional() }).optional() };
const associations = z.object({ results: z.array(z.object({ toObjectId: recordId })), ...nextPage });
const owners = z.object({ results: z.array(z.object({
  id: recordId, firstName: z.string().nullish(), lastName: z.string().nullish(), email: z.string().nullish(),
})), ...nextPage });
const record = z.object({ id: recordId, properties: z.record(z.string(), z.string().nullable()), archived: z.boolean().optional() });
type CrmRecord = z.infer<typeof record>;

const associatedObjectIds = { deals: "0-3", leads: "0-136", companies: "0-2" } as const;

const allowlist = {
  contacts: ["firstname", "lastname", "email", "phone", "hubspot_owner_id", "lifecyclestage"],
  deals: ["dealname", "pipeline", "dealstage", "amount", "deal_currency_code", "closedate"],
  leads: ["hs_lead_name"],
  companies: ["name", "domain", "phone", "hubspot_owner_id"],
} as const;

const names = {
  contacts: ["firstname", "lastname"], deals: ["dealname"], leads: ["hs_lead_name"], companies: ["name"],
} as const;

const leadFields = [
  { labels: ["lead pipeline", "pipeline do lead"], knownName: "hs_pipeline", role: "pipeline" },
  { labels: ["lead pipeline stage", "fase do pipeline do lead"], knownName: "hs_pipeline_stage", role: "stage" },
  { labels: ["lead source", "fonte do lead"], knownName: undefined, role: "source" },
] as const;

type OwnerOptions = { active: InboxCrmOption[]; all: InboxCrmOption[] };
type FieldSchema = {
  property: Property;
  input: InboxCrmField["input"];
  role?: InboxCrmField["role"];
  writable: boolean;
  options?: InboxCrmOption[];
  labels?: InboxCrmOption[];
  lifecycleOrder?: string[];
  metadataUnavailable?: boolean;
};

const unavailable = () => new InboxCrmError(503, "crm_unavailable");
const invalid = () => new InboxCrmError(400, "invalid_property");
const notFound = () => new InboxCrmError(404, "not_found");

export class HubSpotInboxCrm implements InboxCrm {
  constructor(
    private readonly tokens: HubSpotTokenStore,
    private readonly version: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async read(scope: InboxCrmScope, page?: InboxCrmPage) {
    const token = await this.tokens.getValidAccessToken(scope.tenantId);
    const ownerOptions = () => this.ownerOptions(token).catch(() => undefined);
    let ownerRequest: ReturnType<typeof ownerOptions> | undefined;
    const getOwners = () => ownerRequest ??= ownerOptions();
    const types = page ? [page.objectType] : inboxCrmObjectTypes;
    const groups = await Promise.all(types.map(async (type) => {
      let group: InboxCrmGroup;
      try {
        group = await this.readGroup(token, scope, type, getOwners, page?.after);
      } catch (error) {
        const inaccessible = error instanceof InboxCrmError && (error.status === 403 || error.status === 404);
        group = { state: inaccessible ? "unavailable" : "error", records: [] };
      }
      return [type, group] as const;
    }));
    return Object.fromEntries(groups);
  }

  async update(scope: InboxCrmScope, type: InboxCrmObjectType, id: string, { changes, original }: InboxCrmPatch) {
    const keys = Object.keys(changes);
    if (keys.length === 0 || keys.length !== Object.keys(original).length ||
        keys.some((key) => !Object.hasOwn(original, key))) throw invalid();

    const token = await this.tokens.getValidAccessToken(scope.tenantId);
    if (type === "contacts") {
      if (id !== scope.contactId) throw notFound();
    } else if (!await this.isAssociated(token, scope.contactId, type, id)) {
      throw notFound();
    }

    const schema = await this.schema(token, type, () => this.ownerOptions(token).catch(() => undefined));
    const current = await this.readRecord(token, type, id, schema);
    const pipelineKey = schema.find(({ role }) => role === "pipeline")?.property.name;
    const stage = schema.find(({ role }) => role === "stage");
    const stageKey = stage?.property.name;
    const pipeline = pipelineKey ? changes[pipelineKey] ?? current.properties[pipelineKey] : undefined;
    for (const key of keys) {
      const field = schema.find(({ property }) => property.name === key);
      if (!field?.writable || (key === "hubspot_owner_id" && !scope.manager)) throw invalid();
      const value = current.properties[key] ?? null;
      if (value !== original[key]) throw new InboxCrmError(409, "crm_conflict");
      this.validateValue(field, changes[key]!, value, pipeline);
    }
    if (pipelineKey && Object.hasOwn(changes, pipelineKey)) {
      const effectiveStage = stageKey ? changes[stageKey] ?? current.properties[stageKey] : undefined;
      if (!stage?.options?.some(({ value, pipeline: belongsTo }) =>
        value === effectiveStage && belongsTo === pipeline)) throw invalid();
    }

    await this.request(token, this.objectPath(type, id),
      { method: "PATCH", body: JSON.stringify({ properties: changes }) });
  }

  private async readGroup(token: string, scope: InboxCrmScope, type: InboxCrmObjectType,
    getOwners: () => Promise<OwnerOptions | undefined>,
    after?: string): Promise<InboxCrmGroup> {
    const associationPage = type === "contacts" ? undefined : await this.associationPage(token, scope.contactId, type, after);
    const ids = associationPage?.results.map(({ toObjectId }) => toObjectId) ?? [scope.contactId];
    if (!ids.length) return { state: "ready", records: [], nextAfter: associationPage?.paging?.next?.after };
    const schema = await this.schema(token, type, getOwners);
    const results = type === "contacts"
      ? [await this.readRecord(token, type, scope.contactId, schema)]
      : await this.readAssociatedRecords(token, type, ids, schema);
    return {
      state: "ready",
      records: results.map((item) => ({
        id: item.id,
        name: names[type].map((key) => item.properties[key]).filter(Boolean).join(" "),
        fields: schema.map((field) => this.field(field, item, scope.manager)),
      })),
      nextAfter: associationPage?.paging?.next?.after,
      ...(results.length !== ids.length || schema.some((field) => field.metadataUnavailable) ? { partial: true } : {}),
    };
  }

  private async schema(token: string, type: InboxCrmObjectType,
    getOwners: () => Promise<OwnerOptions | undefined>): Promise<FieldSchema[]> {
    const filter = type === "leads" ? "" : "?" + new URLSearchParams({ properties: allowlist[type].join(",") });
    const { results } = z.object({ results: z.array(property) }).parse(await this.request(
      token, `/crm/properties/${this.version}/${type}${filter}`,
    ));
    const properties = results.filter((item) => !item.archived && !item.hidden);
    const roleByName = new Map<string, InboxCrmField["role"]>();
    const selected: string[] = [...allowlist[type]];
    if (type === "deals") {
      roleByName.set("pipeline", "pipeline");
      roleByName.set("dealstage", "stage");
    }
    if (type === "leads") {
      const builtIn = properties.filter((item) => item.hubspotDefined);
      for (const { labels, knownName, role } of leadFields) {
        const byLabel = builtIn.filter((item) => labels.some((label) => item.label.trim().toLowerCase() === label));
        const field = builtIn.find((item) => item.name === knownName) ?? (byLabel.length === 1 ? byLabel[0] : undefined);
        if (field) {
          selected.push(field.name);
          if (role !== "source") roleByName.set(field.name, role);
        }
      }
    }
    const pipelineObjectId = type !== "contacts" && roleByName.size ? associatedObjectIds[type] : undefined;
    const [pipelineMetadata, ownerMetadata] = await Promise.all([
      pipelineObjectId && properties.some(({ name }) => roleByName.has(name))
        ? this.request(token, `/crm/pipelines/${this.version}/${pipelineObjectId}`)
        .then((payload) => pipelines.parse(payload).results).catch(() => undefined) : undefined,
      selected.includes("hubspot_owner_id") && properties.some(({ name }) => name === "hubspot_owner_id")
        ? getOwners() : undefined,
    ]);
    const fields = selected.flatMap<FieldSchema>((name) => {
      const prop = properties.find((candidate) => candidate.name === name);
      if (!prop) return [];
      const role = roleByName.get(name);
      const labels = prop.options?.map(({ value, label }) => ({ value, label }));
      let options: InboxCrmOption[] | undefined = prop.type === "enumeration"
        ? prop.options?.filter(({ hidden }) => !hidden).map(({ value, label }) => ({ value, label })) ?? [] : undefined;
      let displayLabels = labels;
      if (name === "hubspot_owner_id") {
        options = ownerMetadata?.active ?? [];
        displayLabels = ownerMetadata?.all;
      } else if (role === "pipeline") {
        options = pipelineMetadata?.slice().sort((a, b) => a.displayOrder - b.displayOrder)
          .map(({ id, label }) => ({ value: id, label })) ?? [];
        displayLabels = options;
      } else if (role === "stage") {
        options = pipelineMetadata?.flatMap(({ id, stages }) => stages.slice()
          .sort((a, b) => a.displayOrder - b.displayOrder)
          .map((stage) => ({ value: stage.id, label: stage.label, pipeline: id }))) ?? [];
        displayLabels = options;
      }
      const lifecycleOrder = name === "lifecyclestage"
        ? prop.options?.filter(({ displayOrder }) => Number.isInteger(displayOrder) && displayOrder! >= 0)
          .sort((a, b) => a.displayOrder! - b.displayOrder!).map(({ value }) => value) : undefined;
      const input = this.input(prop, options);
      let writable = prop.modificationMetadata?.readOnlyValue === false && !prop.calculated && input !== undefined &&
        (!options || options.length > 0) && (!prop.externalOptions || Boolean(role) || name === "hubspot_owner_id");
      if (name === "deal_currency_code" || (type === "contacts" && name === "phone")) writable = false;
      if (name === "lifecyclestage" && !lifecycleOrder?.length) writable = false;
      if (role === "stage" && !properties.some(({ name }) => roleByName.get(name) === "pipeline")) writable = false;
      const metadataUnavailable = (name === "hubspot_owner_id" && !ownerMetadata) || (Boolean(role) && !pipelineMetadata);
      return [{ property: prop, input: input ?? "text", role, writable, options, labels: displayLabels,
        lifecycleOrder, metadataUnavailable }];
    });
    const pipelineField = fields.find(({ role }) => role === "pipeline");
    const stageField = fields.find(({ role }) => role === "stage");
    if (pipelineField && !stageField?.writable) pipelineField.writable = false;
    return fields;
  }

  private input(prop: Property, options?: InboxCrmOption[]): InboxCrmField["input"] | undefined {
    if (options) return prop.fieldType === "checkbox" ? undefined : "select";
    if (prop.type === "number" || prop.type === "date" || prop.type === "datetime") return prop.type;
    if (prop.type !== "string") return undefined;
    if (prop.name === "email") return "email";
    if (prop.name === "phone") return "tel";
    return "text";
  }

  private field(schema: FieldSchema, item: CrmRecord, manager: boolean): InboxCrmField {
    const key = schema.property.name;
    const value = item.properties[key] ?? null;
    const currentOrder = value === null || value === "" ? -1 : schema.lifecycleOrder?.indexOf(value);
    const options = schema.lifecycleOrder
      ? schema.options?.filter((choice) => schema.lifecycleOrder!.indexOf(choice.value) > (currentOrder ?? -1))
      : schema.options;
    return {
      key, label: schema.property.label, value, input: schema.input, role: schema.role,
      display: schema.labels?.find((item) => item.value === value)?.label ?? value,
      editable: schema.writable && (key !== "hubspot_owner_id" || manager) &&
        (key !== "lifecyclestage" || Boolean(options?.length) && (currentOrder !== -1 || !value)),
      options: key === "hubspot_owner_id" && !manager ? undefined : options,
    };
  }

  private validateValue(field: FieldSchema, value: string, current: string | null, pipeline?: string | null) {
    if (field.lifecycleOrder && (!value || (current && field.lifecycleOrder.indexOf(current) < 0) ||
      field.lifecycleOrder.indexOf(value) <= field.lifecycleOrder.indexOf(current ?? ""))) {
      throw new InboxCrmError(400, "lifecycle_forward_only");
    }
    if (!value && !field.role) return;
    if (field.options && !field.options.some((option) => option.value === value &&
      (field.role !== "stage" || option.pipeline === pipeline))) throw invalid();
    if (field.input === "email" && !z.email().safeParse(value).success) throw invalid();
    if (field.input === "number" && (!/^-?\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value)))) throw invalid();
    if (field.input === "date" && !z.iso.date().safeParse(value).success) throw invalid();
    if (field.input === "datetime" && !z.iso.datetime().safeParse(value).success) throw invalid();
    if (field.property.name === "domain" &&
      !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(value)) throw invalid();
  }

  private async ownerOptions(token: string): Promise<OwnerOptions> {
    const read = async (archived: boolean) => {
      const options: InboxCrmOption[] = [];
      const seen = new Set<string>();
      let after: string | undefined;
      const deadline = Date.now() + 10000;
      do {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw unavailable();
        const query = new URLSearchParams({ archived: String(archived), limit: "100" });
        if (after) query.set("after", after);
        const data = owners.parse(await this.request(token, `/crm/owners/${this.version}?${query}`, undefined, remaining));
        options.push(...data.results.map(({ id, firstName, lastName, email }) => ({
          value: id, label: [firstName, lastName].filter(Boolean).join(" ") || email || id,
        })));
        after = this.nextCursor(seen, data.paging?.next?.after);
      } while (after);
      return options;
    };
    const [active, archived] = await Promise.all([read(false), read(true).catch(() => [])]);
    return { active, all: [...active, ...archived] };
  }

  private async isAssociated(token: string, contactId: string, type: Exclude<InboxCrmObjectType, "contacts">, id: string) {
    let after: string | undefined;
    const seen = new Set<string>();
    const deadline = Date.now() + 10000;
    do {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw unavailable();
      const data = await this.associationPage(token, contactId, type, after, remaining);
      if (data.results.some(({ toObjectId }) => toObjectId === id)) return true;
      after = this.nextCursor(seen, data.paging?.next?.after);
    } while (after);
    return false;
  }

  private nextCursor(seen: Set<string>, cursor?: string) {
    if (cursor) {
      if (seen.has(cursor)) throw unavailable();
      seen.add(cursor);
    }
    return cursor;
  }

  private async associationPage(token: string, contactId: string, type: Exclude<InboxCrmObjectType, "contacts">,
    after?: string, remaining?: number) {
    const query = new URLSearchParams({ limit: "20" });
    if (after) query.set("after", after);
    return associations.parse(await this.request(token,
      `${this.objectPath("contacts", contactId)}/associations/${associatedObjectIds[type]}?${query}`, undefined, remaining));
  }

  private objectPath(type: InboxCrmObjectType, id: string) {
    if (!idPattern.test(id)) throw invalid();
    return `/crm/objects/${this.version}/${type}/${id}`;
  }

  private async readAssociatedRecords(token: string, type: Exclude<InboxCrmObjectType, "contacts">,
    ids: string[], schema: FieldSchema[]) {
    const body = { inputs: ids.map((id) => ({ id })), properties: schema.map(({ property }) => property.name) };
    const payload = await this.request(token, `/crm/objects/${this.version}/${type}/batch/read`,
      { method: "POST", body: JSON.stringify(body) });
    const { results } = z.object({ results: z.array(record) }).parse(payload);
    const active = new Map(results.filter((item) => !item.archived).map((item) => [item.id, item]));
    return ids.flatMap((id) => {
      const item = active.get(id);
      return item ? [item] : [];
    });
  }

  private async readRecord(token: string, type: InboxCrmObjectType, id: string, schema: FieldSchema[]) {
    const query = new URLSearchParams({ properties: schema.map(({ property }) => property.name).join(",") });
    const item = record.parse(await this.request(token, `${this.objectPath(type, id)}?${query}`));
    if (item.archived || item.id !== id) throw notFound();
    return item;
  }

  private async request(token: string, path: string, init?: RequestInit, timeout = 5000): Promise<unknown> {
    const result = await this.fetcher("https://api.hubapi.com" + path, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(Math.min(5000, timeout)),
      headers: { Authorization: `Bearer ${token}`, ...(init?.body ? { "Content-Type": "application/json" } : {}) },
    }).catch(() => { throw unavailable(); });
    if (result.ok && init?.method !== "PATCH") return result.json();
    if (result.ok) {
      await result.body?.cancel().catch(() => undefined);
      return;
    }
    await result.body?.cancel().catch(() => undefined);
    if (result.status === 401 || result.status === 403) throw new InboxCrmError(403, "crm_scope_unavailable");
    if (result.status === 404) throw notFound();
    if (result.status === 400 && init?.method === "PATCH") throw new InboxCrmError(400, "crm_rejected");
    throw unavailable();
  }
}
