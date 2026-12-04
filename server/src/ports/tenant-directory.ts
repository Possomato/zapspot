export interface Tenant {
  id: string;
  hubspotPortalId: number;
}

export interface TenantDirectory {
  findByPortalId(hubspotPortalId: number): Promise<Tenant | null>;
}
