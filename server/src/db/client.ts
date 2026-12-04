import pg, { type Pool, type PoolConfig } from "pg";

export function createPool(databaseUrl: string, options: PoolConfig = {}): Pool {
  return new pg.Pool({ ...options, connectionString: databaseUrl });
}
