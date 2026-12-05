exports.up = pgm => pgm.sql(`
  create table tenant_setup (
    tenant_id uuid primary key references tenants(id) on delete cascade,
    properties_ready_at timestamptz,
    files_folder_id text,
    last_error text,
    updated_at timestamptz not null default now()
  );
  alter table meta_waba_connections add column two_step_pin_enc text;
`);

exports.down = pgm => pgm.sql(`
  alter table meta_waba_connections drop column two_step_pin_enc;
  drop table tenant_setup;
`);
