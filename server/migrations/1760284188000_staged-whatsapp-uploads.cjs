exports.up = (pgm) => pgm.sql(`
  create table staged_whatsapp_uploads (
    id uuid primary key,
    tenant_id uuid not null references tenants(id) on delete cascade,
    hubspot_contact_id text not null,
    hubspot_user_id text not null,
    kind text not null check (kind in ('image', 'audio', 'document')),
    mime_type text not null,
    filename text not null,
    bytes bytea not null,
    expires_at timestamptz not null default now() + interval '30 minutes'
  );
  create index staged_whatsapp_uploads_expires_idx on staged_whatsapp_uploads(expires_at);
`);

exports.down = (pgm) => pgm.dropTable("staged_whatsapp_uploads");
