import type { Pool } from "pg";
import { QUEUE_TOPICS } from "../../queue/topics.js";

const queueNames = Object.values(QUEUE_TOPICS);

export class PostgresRuntimeHealth {
  constructor(private readonly pool: Pool) {}

  async ready(): Promise<boolean> {
    const { rows: [health] } = await this.pool.query<{ healthy: boolean }>(
      `select
        exists (select 1 from pgmigrations where name = '1760284194000_worker_heartbeat')
        and to_regclass('zapspot_worker_heartbeat') is not null
        and (select count(*) = $2 from pgboss.queue where name = any($1::text[])) as healthy`,
      [queueNames, queueNames.length],
    );
    return health?.healthy === true;
  }

  async synced(): Promise<boolean> {
    const { rows: [health] } = await this.pool.query<{ healthy: boolean }>(
      `select
        exists (select 1 from zapspot_worker_heartbeat
          where singleton and seen_at > now() - interval '60 seconds')
        and not exists (select 1 from webhook_events_meta
          where status = 'pending' and received_at <= now() - interval '2 minutes')
        and not exists (select 1 from webhook_events_hubspot
          where status = 'pending' and received_at <= now() - interval '2 minutes') as healthy`,
    );
    return health?.healthy === true;
  }

  async recordWorkerHeartbeat(): Promise<void> {
    await this.pool.query(`insert into zapspot_worker_heartbeat (singleton, seen_at)
      values (true, now()) on conflict (singleton) do update set seen_at = now()`);
  }
}
