exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE zapspot_worker_heartbeat (
      singleton boolean PRIMARY KEY CHECK (singleton),
      seen_at timestamptz NOT NULL
    );
  `);
};

exports.down = (pgm) => {
  pgm.dropTable("zapspot_worker_heartbeat");
};
