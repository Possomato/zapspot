import type { Pool } from "pg";
import type PgBoss from "pg-boss";
import type { UnitOfWork, UnitOfWorkContext } from "../../ports/unit-of-work.js";
import { PostgresWebhookEventStore } from "./postgres-webhook-event-store.js";
import { PgBossJobQueue } from "../queue/pgboss-job-queue.js";

export class PostgresUnitOfWork implements UnitOfWork {
  constructor(
    private readonly pool: Pool,
    private readonly boss: PgBoss,
  ) {}

  async run<T>(fn: (ctx: UnitOfWorkContext) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const ctx: UnitOfWorkContext = {
        eventStore: new PostgresWebhookEventStore(client),
        queue: new PgBossJobQueue(this.boss, client),
      };
      const result = await fn(ctx);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
