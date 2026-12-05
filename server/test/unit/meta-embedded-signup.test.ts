import { expect, it, vi } from "vitest";
import { MetaEmbeddedSignup } from "../../src/adapters/meta/meta-embedded-signup.js";

it("exchanges the code server-side, verifies phone membership and subscribes the app", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ access_token: "fixture-token" }))
    .mockResolvedValueOnce(Response.json({ data: [{ id: "34", display_phone_number: "+1 650 555 1234" }] }))
    .mockResolvedValueOnce(Response.json({ success: true }));
  const meta = new MetaEmbeddedSignup({ appId: "1", appSecret: "fixture-secret", apiVersion: "v26.0", fetch });
  const token = await meta.exchangeCode("fixture-code");
  await expect(meta.findPhone("12", "34", token)).resolves.toBe("+1 650 555 1234");
  await meta.subscribeApp("12", token);
  expect(token).toBe("fixture-token");
  const exchange = new URL(String(fetch.mock.calls[0]?.[0]));
  expect(exchange.pathname).toBe("/v26.0/oauth/access_token");
  expect(Object.fromEntries(exchange.searchParams)).toEqual({
    client_id: "1", client_secret: "fixture-secret", code: "fixture-code",
  });
  expect(fetch).toHaveBeenNthCalledWith(2, expect.stringContaining("/v26.0/12/phone_numbers"),
    expect.objectContaining({ headers: { Authorization: "Bearer fixture-token" }, redirect: "error" }));
  expect(fetch).toHaveBeenNthCalledWith(3, "https://graph.facebook.com/v26.0/12/subscribed_apps",
    expect.objectContaining({ method: "POST", headers: { Authorization: "Bearer fixture-token" } }));
});

it("returns a safe error when the transport includes confidential inputs", async () => {
  const meta = new MetaEmbeddedSignup({ appId: "1", appSecret: "fixture-secret", apiVersion: "v26.0",
    fetch: async () => { throw new Error("fixture-secret fixture-code"); },
  });
  await expect(meta.exchangeCode("fixture-code")).rejects.toThrow(/^Meta code exchange failed$/);
});
