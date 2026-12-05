import { describe, expect, it, vi } from "vitest";
import { createTenantProvisioner } from "../../src/application/provision-tenant.js";

describe("createTenantProvisioner", () => {
  function setup() {
    const state = { propertiesReady: false, folderId: null as string | null, filesAllowed: true };
    const provisionProperties = vi.fn(async (_tenantId: string) => {});
    const findOrCreateFolder = vi.fn(async (_tenantId: string) => "123");
    const store = {
      get: vi.fn(async () => state),
      markProperties: vi.fn(async () => { state.propertiesReady = true; }),
      recordFolder: vi.fn(async (_tenantId: string, folderId: string) => { state.folderId = folderId; }),
      recordError: vi.fn(async () => {}),
      clearError: vi.fn(async () => {}),
    };
    return { state, store, provisionProperties, findOrCreateFolder,
      run: createTenantProvisioner({ store, provisionProperties, findOrCreateFolder }) };
  }

  it("retries only the unfinished stage and records a safe error", async () => {
    const { run, store, provisionProperties, findOrCreateFolder } = setup();
    findOrCreateFolder.mockRejectedValueOnce(new Error("untrusted response body"));
    await expect(run("tenant-1")).rejects.toThrow("files provisioning failed");
    expect(store.recordError).toHaveBeenCalledWith("tenant-1", "files provisioning failed");
    await run("tenant-1");
    await run("tenant-1");
    expect(provisionProperties).toHaveBeenCalledTimes(1);
    expect(provisionProperties).toHaveBeenCalledWith("tenant-1");
    expect(findOrCreateFolder).toHaveBeenCalledTimes(2);
    expect(store.recordFolder).toHaveBeenCalledWith("tenant-1", "123");
  });

  it("provisions properties without Files consent", async () => {
    const { run, state, provisionProperties, findOrCreateFolder } = setup();
    state.filesAllowed = false;
    await run("tenant-2");
    expect(provisionProperties).toHaveBeenCalledWith("tenant-2");
    expect(findOrCreateFolder).not.toHaveBeenCalled();
  });
});
