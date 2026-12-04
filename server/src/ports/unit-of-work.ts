import type { JobQueue } from "./job-queue.js";
import type { WebhookEventStore } from "./webhook-event-store.js";

export interface UnitOfWorkContext {
  eventStore: WebhookEventStore;
  queue: JobQueue;
}

/**
 * Runs `fn` with an event store + queue that commit together: the webhook_events_* insert
 * and the pg-boss job land in the same Postgres transaction (pg-boss 10's `send(name, data,
 * { db })` accepts an external client — see adapters/db/postgres-unit-of-work.ts). If `fn`
 * throws, both are rolled back.
 */
export interface UnitOfWork {
  run<T>(fn: (ctx: UnitOfWorkContext) => Promise<T>): Promise<T>;
}
