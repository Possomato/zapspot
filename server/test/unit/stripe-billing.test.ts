import { afterEach, expect, it, vi } from "vitest";
import { StripeBilling, type Invoice } from "../../src/adapters/billing/stripe-billing.js";

const price = {
  id: "price_test", active: true, livemode: false, currency: "brl", unit_amount: 19900,
  billing_scheme: "per_unit", recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
};
const stripe = new StripeBilling({
  key: "sk_test_fixture", version: "2026-11-18.endive", origin: "https://zapspot.example", price: price.id,
});

afterEach(() => vi.unstubAllGlobals());

it("checks the Stripe price before opening one recurring checkout", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  fetch.mockResolvedValueOnce(Response.json({ ...price, unit_amount: 100 }));
  await expect(stripe.openCheckout("cus_test", "tenant", "key")).rejects.toThrow("advertised plan");
  expect(fetch).toHaveBeenCalledTimes(1);
  fetch.mockResolvedValueOnce(Response.json(price))
    .mockResolvedValueOnce(Response.json({ id: "cs_test", url: "https://checkout.stripe.com/c/pay/test" }));
  await stripe.openCheckout("cus_test", "tenant", "key");
  const [url, request] = fetch.mock.calls.at(-1)!;
  expect(url).toBe("https://api.stripe.com/v1/checkout/sessions");
  expect(request?.headers).toMatchObject({ "Idempotency-Key": "zapspot-checkout-key" });
  const fields = request?.body as URLSearchParams;
  expect(fields.get("line_items[0][price]")).toBe(price.id);
  expect(fields.get("line_items[0][quantity]")).toBe("1");
  expect(fields.get("mode")).toBe("subscription");
  expect(fields.get("allowed_payment_method_types[0]")).toBe("card");
  expect(fields.get("adaptive_pricing[enabled]")).toBe("false");
});

it("uses the paid invoice period, excluding unpaid, credited and unrelated invoices", async () => {
  const invoice: Invoice = {
    id: "in_base", status: "paid", amount_paid: 19900, currency: "brl", total: 19900, created: 1000,
    post_payment_credit_notes_amount: 0, status_transitions: { paid_at: 1000 },
    parent: { subscription_details: { subscription: "sub_valid" } },
    lines: { data: [{ period: { start: 1000, end: 2000 }, pricing: { price_details: { price: price.id } } }], has_more: false },
  };
  const later = { data: [{ ...invoice.lines.data[0], period: { start: 2000, end: 3000 } }], has_more: false };
  const list = (data: unknown[]) => Response.json({ data, has_more: false });
  vi.stubGlobal("fetch", vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(list([
      { id: "sub_valid", status: "past_due", created: 1000, metadata: { zapspot_tenant: "tenant" },
        cancel_at_period_end: false, cancel_at: 2000, items: { data: [{ price, quantity: 1 }], has_more: false } },
      { id: "sub_other", status: "active", created: 3000, metadata: { zapspot_tenant: "other" },
        items: { data: [{ price, quantity: 1 }], has_more: false } },
    ]))
    .mockResolvedValueOnce(list([
      invoice,
      { ...invoice, id: "in_open", status: "open", lines: later },
      { ...invoice, id: "in_credited", post_payment_credit_notes_amount: 19900, lines: later },
      { ...invoice, id: "in_unrelated", parent: { subscription_details: { subscription: "sub_other" } }, lines: later },
    ])));
  expect(await stripe.account("cus_test", "tenant")).toMatchObject({
    paidUntil: new Date(2000 * 1000), status: "past_due", subscriptionId: "sub_valid", cancelAtPeriodEnd: true,
  });
});
