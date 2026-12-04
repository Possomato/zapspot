import type PgBoss from "pg-boss";
import type { PoolClient } from "pg";
import type { JobQueue } from "../../ports/job-queue.js";
import type { QueueTopic } from "../../queue/topics.js";

export class PgBossJobQueue implements JobQueue {
  constructor(
    private readonly boss: PgBoss,
    /** When set, the job insert runs through this client's `query`, so it commits atomically
     * with whatever else the caller does on the same client/transaction (pg-boss 10 `send`
     * accepts `{ db: { executeSql(text, values) } }` in place of its own pool). */
    private readonly client?: PoolClient,
  ) {}

  async publish(topic: QueueTopic, data: Record<string, unknown>): Promise<void> {
    const options = this.client
      ? { db: { executeSql: (text: string, values: unknown[]) => this.client!.query(text, values) } }
      : {};
    await this.boss.send(topic, data, options);
  }
}
