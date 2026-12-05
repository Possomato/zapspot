exports.up = pgm => pgm.sql(`
  alter table meta_waba_connections add column registration_pending boolean not null default false;
`);

exports.down = pgm => pgm.sql(`
  alter table meta_waba_connections drop column registration_pending;
`);
