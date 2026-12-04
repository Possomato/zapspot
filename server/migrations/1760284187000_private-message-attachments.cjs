exports.up = (pgm) => {
  pgm.sql(`
    alter table message_attachments add column filename text, add column private_bytes bytea;
    create unique index message_attachments_message_media_uq
      on message_attachments (message_id, meta_media_id);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    drop index message_attachments_message_media_uq;
    alter table message_attachments drop column private_bytes, drop column filename;
  `);
};
