export const inboxCrmObjectTypes = ["contacts", "deals", "leads", "companies"] as const;
export type InboxCrmObjectType = typeof inboxCrmObjectTypes[number];

export type InboxCrmScope = {
  tenantId: string;
  contactId: string;
  manager: boolean;
};

export type InboxCrmOption = { value: string; label: string; pipeline?: string };
export type InboxCrmField = {
  key: string;
  label: string;
  value: string | null;
  display: string | null;
  editable: boolean;
  input: "text" | "email" | "tel" | "number" | "date" | "datetime" | "select";
  options?: InboxCrmOption[];
  role?: "pipeline" | "stage";
};

export type InboxCrmRecord = {
  id: string;
  name: string;
  fields: InboxCrmField[];
};

export type InboxCrmGroup = {
  state: "ready" | "unavailable" | "error";
  records: InboxCrmRecord[];
  nextAfter?: string;
  partial?: boolean;
};

export type InboxCrmPage = { objectType: Exclude<InboxCrmObjectType, "contacts">; after: string };
export type InboxCrmPatch = { changes: Record<string, string>; original: Record<string, string | null> };

export interface InboxCrm {
  read(scope: InboxCrmScope, page?: InboxCrmPage): Promise<Partial<Record<InboxCrmObjectType, InboxCrmGroup>>>;
  update(scope: InboxCrmScope, type: InboxCrmObjectType, id: string, patch: InboxCrmPatch): Promise<void>;
}

export class InboxCrmError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}
