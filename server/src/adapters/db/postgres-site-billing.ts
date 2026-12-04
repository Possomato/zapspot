import type { Pool, PoolClient } from "pg";
import type { StripeBilling } from "../billing/stripe-billing.js";

export type BillingAccount = {
  portal_id: string;
  status: string;
  paid_until: Date | null;
  active: boolean;
  cancel_at_period_end: boolean;
  connected: boolean;
  activated: boolean;
};

const ACCOUNT_STATE = `
  select t.hubspot_portal_id as portal_id, a.subscription_status as status, a.paid_until, a.cancel_at_period_end,
    coalesce(t.status = 'active' and a.paid_until > now() and a.subscription_status in ('active', 'past_due'), false) as active,
    exists (select 1 from channel_accounts ca join meta_waba_connections w on w.id = ca.meta_waba_connection_id
      where ca.tenant_id = t.id and w.tenant_id = t.id and w.status = 'active') as connected,
    exists (
      select 1 from channel_accounts ca join meta_waba_connections w on w.id = ca.meta_waba_connection_id
      where ca.tenant_id = t.id and w.tenant_id = t.id and w.status = 'active'
        and exists (select 1 from messages m where m.tenant_id = t.id and m.channel_account_id = ca.id
          and m.direction = 'inbound' and m.hubspot_message_id is not null)
        and exists (select 1 from messages m join webhook_events_meta e on e.tenant_id = m.tenant_id and e.wamid = m.wamid
          where m.tenant_id = t.id and m.channel_account_id = ca.id and m.direction = 'outbound'
            and e.item_type = 'status' and e.signature_valid and e.message_status in ('delivered','read'))
    ) as activated
  from billing_accounts a join tenants t on t.id = a.tenant_id`;

export class PostgresSiteBilling {
  constructor(
    private readonly pool: Pool,
    private readonly appId: string,
    private readonly stripe: Pick<StripeBilling, "account" | "customer" | "checkout" | "openCheckout" | "portal">,
  ) {}

  async allowed(tenantId: string): Promise<boolean> {
    const result = await this.pool.query(
      `select 1 from billing_accounts a join tenants t on t.id = a.tenant_id
       where a.tenant_id = $1 and t.hubspot_app_id = $2 and t.status = 'active'
         and a.paid_until > now() and a.subscription_status in ('active','past_due')`,
      [tenantId, this.appId],
    );
    return !!result.rowCount;
  }

  async summary(portalId: string) {
    const { rows } = await this.pool.query<BillingAccount>(
      `${ACCOUNT_STATE} where t.hubspot_portal_id = $1 and t.hubspot_app_id = $2 and t.status = 'active'`,
      [portalId, this.appId],
    );
    return rows[0] ?? null;
  }

  async dashboard() {
    const [accounts, totals] = await Promise.all([
      this.pool.query<BillingAccount>(`${ACCOUNT_STATE} where t.hubspot_app_id = $1 order by a.updated_at desc`, [this.appId]),
      this.pool.query<{ billed: string; paid: string }>(
        `select coalesce(sum(i.billed_cents) filter (where i.status in ('open','paid','uncollectible')
                  and i.issued_at >= month.start_at),0) as billed,
                coalesce(sum(i.paid_cents) filter (where i.paid_at >= month.start_at),0) as paid
         from billing_invoices i join tenants t on t.id = i.tenant_id
         cross join (select date_trunc('month', now() at time zone 'America/Sao_Paulo')
                      at time zone 'America/Sao_Paulo' as start_at) month
         where t.hubspot_app_id = $1`, [this.appId],
      ),
    ]);
    return { accounts: accounts.rows, billed: Number(totals.rows[0]?.billed), paid: Number(totals.rows[0]?.paid) };
  }

  async checkout(portalId: string): Promise<string | null> {
    await this.pool.query(
      `insert into billing_accounts (tenant_id)
       select id from tenants where hubspot_portal_id = $1 and hubspot_app_id = $2 and status = 'active'
       on conflict do nothing`, [portalId, this.appId],
    );
    return this.transaction(async db => {
      const { rows: [account] } = await db.query<{
        tenant_id: string; stripe_customer_id: string | null; stripe_checkout_id: string | null; checkout_key: string;
      }>(
        `select a.* from billing_accounts a join tenants t on t.id = a.tenant_id
         where t.hubspot_portal_id = $1 and t.hubspot_app_id = $2 and t.status = 'active' for update of a`,
        [portalId, this.appId],
      );
      if (!account) return null;
      const customer = account.stripe_customer_id ?? await this.stripe.customer(account.tenant_id);
      const previous = account.stripe_checkout_id ? await this.stripe.checkout(account.stripe_checkout_id) : null;
      if (previous?.status === "open") return previous.url;
      if (account.stripe_customer_id) {
        const snapshot = await this.stripe.account(customer, account.tenant_id);
        if (!["pending", "canceled", "incomplete_expired"].includes(snapshot.status) ||
            (snapshot.status === "pending" && previous?.status === "complete")) return null;
      }
      const checkout = await this.stripe.openCheckout(customer, account.tenant_id, previous?.id ?? account.checkout_key);
      await db.query(
        `update billing_accounts set stripe_customer_id=$2, stripe_checkout_id=$3, updated_at=now()
         where tenant_id=$1`, [account.tenant_id, customer, checkout.id],
      );
      return checkout.url;
    });
  }

  async customerPortal(portalId: string) {
    const { rows: [account] } = await this.pool.query<{ stripe_customer_id: string | null }>(
      `select a.stripe_customer_id from billing_accounts a join tenants t on t.id = a.tenant_id
       where t.hubspot_portal_id=$1 and t.hubspot_app_id=$2 and t.status='active'`, [portalId, this.appId],
    );
    return account?.stripe_customer_id ? this.stripe.portal(account.stripe_customer_id) : null;
  }

  async sync(eventId: string, customer: string): Promise<void> {
    await this.transaction(async db => {
      const { rows: [account] } = await db.query<{ tenant_id: string }>(
        `select a.tenant_id from billing_accounts a join tenants t on t.id=a.tenant_id
         where a.stripe_customer_id=$1 and t.hubspot_app_id=$2 for update of a`, [customer, this.appId],
      );
      if (!account) return;
      const event = await db.query(
        "insert into billing_events(stripe_id) values ($1) on conflict do nothing", [eventId],
      );
      if (!event.rowCount) return;
      const state = await this.stripe.account(customer, account.tenant_id);
      await db.query(
        `update billing_accounts set stripe_subscription_id=$2, subscription_status=$3,
           paid_until=$4, cancel_at_period_end=$5, updated_at=now() where tenant_id=$1`,
        [account.tenant_id, state.subscriptionId, state.status, state.paidUntil, state.cancelAtPeriodEnd],
      );
      for (const invoice of state.invoices) {
        await db.query(
          `insert into billing_invoices(stripe_id,tenant_id,status,billed_cents,paid_cents,issued_at,paid_at)
           values ($1,$2,$3,$4,$5,to_timestamp($6),to_timestamp($7))
           on conflict(stripe_id) do update set status=excluded.status,billed_cents=excluded.billed_cents,
             paid_cents=excluded.paid_cents,paid_at=excluded.paid_at`,
          [invoice.id, account.tenant_id, invoice.status, invoice.total, invoice.amount_paid,
            invoice.created, invoice.status_transitions.paid_at],
        );
      }
    });
  }

  private async transaction<T>(work: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try {
      await db.query("begin");
      const result = await work(db);
      await db.query("commit");
      return result;
    } catch (error) {
      await db.query("rollback");
      throw error;
    } finally {
      db.release();
    }
  }
}
