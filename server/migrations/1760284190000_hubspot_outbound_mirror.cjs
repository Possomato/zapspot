exports.up = (pgm) => pgm.sql(`
  alter table messages
    add column hubspot_mirror_due_at timestamptz,
    add column hubspot_mirror_uncertain boolean not null default false;
  alter table messages alter column hubspot_mirror_due_at set default now();

  create index messages_hubspot_mirror_pending_idx on messages (contact_id, hubspot_mirror_due_at)
    where direction = 'outbound' and content_type = 'text'
      and hubspot_mirror_due_at is not null and hubspot_message_id is null;
`);

exports.down = (pgm) => pgm.sql(`
  alter table messages drop column hubspot_mirror_due_at, drop column hubspot_mirror_uncertain;
`);
