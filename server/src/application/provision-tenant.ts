export interface TenantSetupStore {
  get(tenantId: string): Promise<{ propertiesReady: boolean; folderId: string | null; filesAllowed: boolean } | null>;
  markProperties(tenantId: string): Promise<void>;
  recordFolder(tenantId: string, folderId: string): Promise<void>;
  recordError(tenantId: string, error: string): Promise<void>;
  clearError(tenantId: string): Promise<void>;
}

export function createTenantProvisioner(deps: {
  store: TenantSetupStore;
  provisionProperties: (tenantId: string) => Promise<void>;
  findOrCreateFolder: (tenantId: string) => Promise<string>;
}) {
  return async (tenantId: string): Promise<void> => {
    let stage = "setup";
    try {
      const state = await deps.store.get(tenantId);
      if (!state) return;
      if (!state.propertiesReady) {
        stage = "properties";
        await deps.provisionProperties(tenantId);
        await deps.store.markProperties(tenantId);
      }
      if (state.filesAllowed && !state.folderId) {
        stage = "files";
        await deps.store.recordFolder(tenantId, await deps.findOrCreateFolder(tenantId));
      }
      stage = "setup";
      await deps.store.clearError(tenantId);
    } catch {
      const error = `${stage} provisioning failed`;
      await deps.store.recordError(tenantId, error);
      throw new Error(error);
    }
  };
}
