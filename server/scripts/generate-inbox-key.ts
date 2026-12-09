import { createHash, randomBytes } from "node:crypto";

const [userId, extra] = process.argv.slice(2);
if (!userId || !/^[1-9]\d{0,18}$/.test(userId) || extra !== undefined) {
  console.error("Informe um ID de usuário HubSpot válido.");
  process.exit(1);
}

const key = randomBytes(32).toString("hex");
const hash = createHash("sha256").update(key, "utf8").digest("hex");
console.log(key);
console.log(`${userId}:${hash}`);
