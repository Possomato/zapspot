export const MONTHLY_PRICE_CENTS = 19900;

type StripeList<T> = { data: T[]; has_more: boolean };
type Price = {
  id: string; active: boolean; livemode: boolean; currency: string; unit_amount: number;
  billing_scheme: string; recurring?: { interval: string; interval_count: number; usage_type: string };
};
type Subscription = {
  id: string; status: string; created: number; metadata: Record<string, string>;
  cancel_at_period_end: boolean; cancel_at?: number | null;
  items: StripeList<{ price: Price; quantity: number }>;
};
export type Invoice = {
  id: string; currency: string; status: string; total: number; amount_paid: number; created: number;
  post_payment_credit_notes_amount: number;
  status_transitions: { paid_at: number | null };
  parent?: { subscription_details?: { subscription: string } };
  lines: StripeList<{ period: { start: number; end: number }; pricing?: { price_details?: { price: string } } }>;
};
type Checkout = { id: string; status: string; url: string | null; subscription: string | null };

export class StripeBilling {
  constructor(private readonly options: { key: string; version: string; origin: string; price: string }) {}

  private async request<T>(path: string, fields?: Record<string, string>, idempotencyKey?: string): Promise<T> {
    const response = await fetch(`https://api.stripe.com/v1/${path}`, {
      method: fields ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${this.options.key}`,
        "Stripe-Version": this.options.version,
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: fields && new URLSearchParams(fields),
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Stripe API HTTP ${response.status}`);
    return response.json() as Promise<T>;
  }

  private async list<T extends { id: string }>(path: string, filter: Record<string, string>): Promise<T[]> {
    const query = new URLSearchParams({ ...filter, limit: "100" });
    const items: T[] = [];
    while (true) {
      const page = await this.request<StripeList<T>>(`${path}?${query}`);
      items.push(...page.data);
      if (!page.has_more) return items;
      const last = page.data.at(-1);
      if (!last || items.length >= 1000) throw new Error("Stripe reconciliation requires review");
      query.set("starting_after", last.id);
    }
  }

  async customer(tenantId: string): Promise<string> {
    const customer = await this.request<{ id: string }>("customers", {
      "metadata[zapspot_tenant]": tenantId,
    }, `zapspot-customer-${tenantId}`);
    return customer.id;
  }

  private isMonthlyPlan(price: Price): boolean {
    return price.id === this.options.price && price.livemode === false &&
      price.currency === "brl" && price.unit_amount === MONTHLY_PRICE_CENTS &&
      price.billing_scheme === "per_unit" && price.recurring?.interval === "month" &&
      price.recurring.interval_count === 1 && price.recurring.usage_type === "licensed";
  }

  async openCheckout(customer: string, tenantId: string, checkoutKey: string): Promise<Checkout> {
    const price = await this.request<Price>(`prices/${encodeURIComponent(this.options.price)}`);
    if (!price.active || !this.isMonthlyPlan(price)) throw new Error("Stripe price differs from the advertised plan");
    return this.request<Checkout>("checkout/sessions", {
      mode: "subscription", customer,
      "line_items[0][price]": this.options.price,
      "line_items[0][quantity]": "1",
      "allowed_payment_method_types[0]": "card",
      "adaptive_pricing[enabled]": "false",
      "subscription_data[metadata][zapspot_tenant]": tenantId,
      client_reference_id: tenantId,
      success_url: `${this.options.origin}/conta?pagamento=retorno`,
      cancel_url: `${this.options.origin}/checkout`,
      billing_address_collection: "required",
    }, `zapspot-checkout-${checkoutKey}`);
  }

  checkout(id: string): Promise<Checkout> {
    return this.request<Checkout>(`checkout/sessions/${encodeURIComponent(id)}`);
  }

  async portal(customer: string): Promise<string> {
    const result = await this.request<{ url: string }>("billing_portal/sessions", {
      customer, return_url: `${this.options.origin}/conta`,
    });
    return result.url;
  }

  async account(customer: string, tenantId: string) {
    const [subscriptions, invoices] = await Promise.all([
      this.list<Subscription>("subscriptions", { customer, status: "all" }),
      this.list<Invoice>("invoices", { customer }),
    ]);
    const matching = subscriptions.filter(s => {
      const item = s.items.data[0];
      return s.metadata.zapspot_tenant === tenantId && !s.items.has_more && s.items.data.length === 1 &&
        item?.quantity === 1 && this.isMonthlyPlan(item.price);
    });
    const known = new Set(matching.map(s => s.id));
    const relevant = invoices.filter(i => i.currency === "brl" && known.has(i.parent?.subscription_details?.subscription ?? ""));
    const current = matching.sort((a, b) => b.created - a.created)[0];
    const paidEnds = relevant
      .filter(i => i.parent?.subscription_details?.subscription === current?.id && i.status === "paid" &&
        i.amount_paid - i.post_payment_credit_notes_amount >= MONTHLY_PRICE_CENTS)
      .flatMap(i => i.lines.data.filter(line => line.pricing?.price_details?.price === this.options.price)
        .map(line => line.period.end));
    return {
      subscriptionId: current?.id ?? null,
      status: current?.status ?? "pending",
      cancelAtPeriodEnd: current?.cancel_at_period_end === true || typeof current?.cancel_at === "number",
      paidUntil: paidEnds.length ? new Date(Math.max(...paidEnds) * 1000) : null,
      invoices: relevant,
    };
  }
}
