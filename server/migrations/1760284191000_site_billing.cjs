exports.up = (pgm) => pgm.sql(`
  create table billing_accounts (
    tenant_id uuid primary key references tenants(id) on delete cascade,
    checkout_key uuid not null default gen_random_uuid(),
    stripe_customer_id text unique,
    stripe_checkout_id text,
    stripe_subscription_id text unique,
    subscription_status text not null default 'pending',
    paid_until timestamptz,
    cancel_at_period_end boolean not null default false,
    updated_at timestamptz not null default now()
  );
  create table billing_invoices (
    stripe_id text primary key,
    tenant_id uuid not null references billing_accounts(tenant_id) on delete cascade,
    status text not null,
    billed_cents integer not null,
    paid_cents integer not null,
    issued_at timestamptz not null,
    paid_at timestamptz
  );
  create table billing_events (
    stripe_id text primary key,
    received_at timestamptz not null default now()
  );
`);
exports.down = (pgm) => pgm.sql(`
  drop table billing_events;
  drop table billing_invoices;
  drop table billing_accounts;
`);
