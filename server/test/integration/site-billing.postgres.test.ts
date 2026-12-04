import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { PostgresSiteBilling } from "../../src/adapters/db/postgres-site-billing.js";
import { PostgresChannelRoutingDirectory } from "../../src/adapters/db/postgres-channel-routing-directory.js";
import type { StripeBilling } from "../../src/adapters/billing/stripe-billing.js";

it.skipIf(!process.env.TEST_DATABASE_URL)("keeps one checkout per portal and gates routing by the confirmed period", async () => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const digits = () => BigInt("0x" + randomUUID().replaceAll("-", "").slice(0, 15)).toString();
  const portal = digits();
  const app = digits();
  const channel = randomUUID();
  const channelAccount = randomUUID();
  const phoneNumber = digits();
  const customer = randomUUID();
  const events = Array.from({ length: 5 }, () => randomUUID());
  const checkout = { id: "cs_test", status: "open", url: "https://checkout.stripe.com/c/pay/test", subscription: null };
  let state: Awaited<ReturnType<StripeBilling["account"]>> = {
    subscriptionId: null, status: "pending", paidUntil: null, cancelAtPeriodEnd: false, invoices: [],
  };
  const stripe = {
    account: vi.fn(async () => state),
    customer: vi.fn(async () => customer),
    checkout: vi.fn(async () => checkout),
    openCheckout: vi.fn(async () => checkout),
    portal: vi.fn(async () => "https://billing.stripe.com/p/session/test"),
  };
  const billing = new PostgresSiteBilling(pool, app, stripe);
  const routing = new PostgresChannelRoutingDirectory(pool, billing.allowed.bind(billing));
  try {
    const { rows: [tenant] } = await pool.query<{ id: string }>(
      "insert into tenants(hubspot_portal_id,hubspot_app_id) values ($1,$2) returning id", [portal, app],
    );
    const tenantId = tenant!.id;
    const { rows: [waba] } = await pool.query<{ id: string }>(
      `insert into meta_waba_connections(tenant_id,waba_id,business_id,phone_number_id,display_phone_number,access_token_enc)
       values($1,'waba','business',$2,'+15550783881','fake') returning id`, [tenantId, phoneNumber],
    );
    const { rows: [customChannel] } = await pool.query<{ id: string }>(
      "insert into custom_channels(hubspot_channel_id,webhook_url) values($1,'https://example.com') returning id", [channel],
    );
    await pool.query(
      `insert into channel_accounts(tenant_id,custom_channel_id,hubspot_channel_account_id,hubspot_inbox_id,
          meta_waba_connection_id,delivery_identifier_type,delivery_identifier_value)
       values($1,$2,$3,'inbox',$4,'HS_PHONE_NUMBER','+15550783881')`,
      [tenantId, customChannel!.id, channelAccount, waba!.id],
    );
    expect(await billing.allowed(tenantId)).toBe(false);
    expect(await routing.findByPhoneNumberId(phoneNumber)).toBeNull();
    expect(await Promise.all([billing.checkout(portal), billing.checkout(portal)])).toEqual([checkout.url, checkout.url]);
    expect(stripe.openCheckout).toHaveBeenCalledTimes(1);
    expect(stripe.customer).toHaveBeenCalledTimes(1);
    expect(await billing.customerPortal(portal)).toBe("https://billing.stripe.com/p/session/test");
    expect(await billing.summary(portal)).toMatchObject({ active: false, connected: true, activated: false });
    const now = Math.floor(Date.now() / 1000);
    state = {
      subscriptionId: "sub_test", status: "active", paidUntil: new Date(Date.now() + 86_400_000), cancelAtPeriodEnd: false,
      invoices: [{
        id: randomUUID(), currency: "brl", status: "paid", total: 19900, amount_paid: 19900,
        created: now, status_transitions: { paid_at: now }, post_payment_credit_notes_amount: 0,
        lines: { data: [], has_more: false },
      }],
    };
    await Promise.all([billing.sync(events[0]!, customer), billing.sync(events[0]!, customer)]);
    expect(stripe.account).toHaveBeenCalledTimes(1);
    expect(await billing.allowed(tenantId)).toBe(true);
    expect(await routing.findByPhoneNumberId(phoneNumber)).toMatchObject({ tenantId });
    expect(await routing.findByHubSpotChannelAccountId(channelAccount)).toMatchObject({ tenantId });
    expect(await billing.dashboard()).toMatchObject({ billed: 19900, paid: 19900 });
    expect(await new PostgresSiteBilling(pool, digits(), stripe).summary(portal)).toBeNull();

    state = { ...state, status: "past_due" };
    stripe.account.mockRejectedValueOnce(new Error("Transient provider failure"));
    await expect(billing.sync(events[1]!, customer)).rejects.toThrow("Transient provider failure");
    await billing.sync(events[1]!, customer);
    expect(await billing.summary(portal)).toMatchObject({ active: true, status: "past_due" });

    const renewed = state.paidUntil;
    state = { ...state, paidUntil: new Date(Date.now() - 1000) };
    await billing.sync(events[2]!, customer);
    expect(await routing.findByHubSpotChannelAccountId(channelAccount)).toBeNull();

    state = { ...state, status: "active", paidUntil: renewed, cancelAtPeriodEnd: true };
    await billing.sync(events[3]!, customer);
    expect(await billing.summary(portal)).toMatchObject({ active: true, cancel_at_period_end: true });
    state = { ...state, status: "canceled" };
    await billing.sync(events[4]!, customer);
    expect(await billing.allowed(tenantId)).toBe(false);
  } finally {
    await pool.query("delete from tenants where hubspot_portal_id=$1 and hubspot_app_id=$2", [portal, app]);
    await pool.query("delete from custom_channels where hubspot_channel_id=$1", [channel]);
    await pool.query("delete from billing_events where stripe_id=any($1::text[])", [events]);
    await pool.end();
  }
});
