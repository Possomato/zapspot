import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const direction = process.argv[2];
if (!["up", "down"].includes(direction ?? "") || process.argv.length !== 3) {
  console.error("Use migrate:up or migrate:down from the repository root.");
  process.exitCode = 1;
} else {
  const databaseUrl = process.env.ZAPSPOT_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("Configure DATABASE_URL in .env.");
    process.exitCode = 1;
  } else {
    const result = spawnSync(process.execPath, [
      fileURLToPath(new URL("../../node_modules/node-pg-migrate/bin/node-pg-migrate.js", import.meta.url)),
      direction!, "--migrations-dir", fileURLToPath(new URL("../migrations", import.meta.url)),
    ], { env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "inherit" });
    process.exitCode = result.status ?? 1;
  }
}
