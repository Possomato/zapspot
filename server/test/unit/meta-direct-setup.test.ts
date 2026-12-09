import { expect, it, vi } from "vitest";
import { MetaDirectSetup } from "../../src/adapters/meta/meta-direct-setup.js";

const input = { token: "system-token-fixture", wabaId: "101", businessId: "102", phoneNumberId: "103" };
const scopes = ["whatsapp_business_management", "whatsapp_business_messaging", "business_management"];
const valid = { app_id: "100", type: "SYSTEM_USER", is_valid: true, scopes };

function setup(...responses: object[]) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const response of responses) fetch.mockResolvedValueOnce(Response.json(response));
  return { fetch, meta: new MetaDirectSetup({ appId: "100", appSecret: "fixture-secret", apiVersion: "v26.0", fetch }) };
}

it.each([{}, { ...valid, app_id: "9" }, { ...valid, is_valid: false }, { ...valid, scopes: [] }, { ...valid, type: "USER" },
  { ...valid, granular_scopes: [{ scope: "whatsapp_business_messaging", target_ids: ["999"] }] }])
("rejects an unverified or insufficient token before using it on business assets", async data => {
  const { meta, fetch } = setup({ data });
  await expect(meta.verify(input)).rejects.toThrow(/token/i);
  expect(fetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(["/v26.0/debug_token"]);
});

it("requires the business to own the WABA", async () => {
  const { meta } = setup({ data: valid }, { data: [{ id: "20" }] });
  await expect(meta.verify(input)).rejects.toThrow(/WABA/);
});

it("requires the WABA to contain the number", async () => {
  const { meta } = setup({ data: valid }, { data: [{ id: "101" }] }, { data: [{ id: "20" }] });
  await expect(meta.verify(input)).rejects.toThrow(/number/i);
});

it("confirms app and asset ownership before allowing subscription, following only local Graph cursors", async () => {
  const { meta, fetch } = setup({ data: valid },
    { data: [], paging: { next: "https://elsewhere.example", cursors: { after: "next-business" } } },
    { data: [{ id: "101" }] }, { data: [{ id: "103", display_phone_number: "+1 650 555 1234" }] },
    { data: [] }, { success: true });
  await expect(meta.verify(input)).resolves.toBe("+1 650 555 1234");
  expect(fetch.mock.calls.every(([, options]) => options?.method !== "POST")).toBe(true);
  expect(fetch.mock.calls.map(([url]) => new URL(String(url)).origin)).toEqual(Array(4).fill("https://graph.facebook.com"));
  const [request, options] = fetch.mock.calls[0]!;
  expect(new URL(String(request)).searchParams.get("input_token")).toBe(input.token);
  expect(new Headers(options?.headers).get("authorization")).toBe("Bearer 100|fixture-secret");
  await meta.subscribeApp(input.wabaId, input.token);
  expect(new URL(String(fetch.mock.calls[4]![0])).pathname).toBe("/v26.0/101/subscribed_apps");
  expect(fetch.mock.calls[4]![1]?.method).toBe("GET");
  expect(fetch.mock.calls[5]![1]?.method).toBe("POST");
});

it("preserves an existing subscription and its callback override", async () => {
  const { meta, fetch } = setup({
    data: [{ whatsapp_business_api_data: { id: "100" }, override_callback_uri: "https://fixture.example/webhook" }],
  });
  await expect(meta.subscribeApp(input.wabaId, input.token)).resolves.toBeUndefined();
  expect(fetch.mock.calls.map(([, options]) => options?.method)).toEqual(["GET"]);
});
