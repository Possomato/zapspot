exports.up = (pgm) => pgm.sql(`
  create table whatsapp_upload_parts (
    upload_id uuid not null,
    tenant_id uuid not null references tenants(id) on delete cascade,
    contact_id text not null,
    user_id text not null,
    part integer not null check (part between 0 and 30),
    total_bytes integer not null check (total_bytes between 1 and 16000000),
    bytes bytea not null check (octet_length(bytes) between 1 and 524288),
    expires_at timestamptz not null default now() + interval '30 minutes',
    primary key (tenant_id, contact_id, user_id, upload_id, part)
  );
  create index whatsapp_upload_parts_expires_idx on whatsapp_upload_parts(expires_at);
`);

exports.down = (pgm) => pgm.dropTable("whatsapp_upload_parts");
