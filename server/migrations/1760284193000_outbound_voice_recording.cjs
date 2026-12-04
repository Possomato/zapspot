exports.up = (pgm) => {
  for (const table of ["staged_whatsapp_uploads", "message_attachments"]) {
    pgm.addColumn(table, { is_voice: { type: "boolean", notNull: true, default: false } });
  }
};

exports.down = (pgm) => {
  for (const table of ["staged_whatsapp_uploads", "message_attachments"]) {
    pgm.dropColumn(table, "is_voice");
  }
};
