exports.up = (pgm) => {
  pgm.addColumn("contacts_map", { opt_in_by_user_id: { type: "text" } });
};

exports.down = (pgm) => {
  pgm.dropColumn("contacts_map", "opt_in_by_user_id");
};
