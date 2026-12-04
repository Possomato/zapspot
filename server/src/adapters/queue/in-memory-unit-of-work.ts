import type { UnitOfWork, UnitOfWorkContext } from "../../ports/unit-of-work.js";

/**
 * Test double: no real transaction (the in-memory stores aren't transactional anyway), just
 * runs `fn` against the given event store + queue.
 */
export class InMemoryUnitOfWork implements UnitOfWork {
  constructor(private readonly ctx: UnitOfWorkContext) {}

  async run<T>(fn: (ctx: UnitOfWorkContext) => Promise<T>): Promise<T> {
    return fn(this.ctx);
  }
}
