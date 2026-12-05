import PgBoss from "pg-boss";
import { QUEUE_TOPICS } from "./topics.js";

export async function createQueue(databaseUrl: string, producerOnly = false, onError?: () => void): Promise<PgBoss> {
  const boss = new PgBoss({ connectionString: databaseUrl, supervise: !producerOnly, schedule: !producerOnly,
    max: producerOnly ? 4 : 10 });
  if (onError) boss.on("error", onError);
  await boss.start();
  for (const topic of Object.values(QUEUE_TOPICS)) {
    await boss.createQueue(topic, topic === QUEUE_TOPICS.TENANT_PROVISION
      ? { name: topic, policy: "stately", retryLimit: 5, retryBackoff: true } : undefined);
  }
  return boss;
}
