import type { FastifyInstance, FastifyReply } from "fastify";

export interface HealthChecks {
  ready: () => Promise<boolean>;
  synced: () => Promise<boolean>;
}

async function probe(
  reply: FastifyReply,
  check: () => Promise<boolean>,
  success: string,
  failure: string,
) {
  const healthy = await check().catch(() => false);
  return reply.header("Cache-Control", "no-store").code(healthy ? 200 : 503)
    .send({ status: healthy ? success : failure });
}

export function registerHealthRoute(app: FastifyInstance, checks?: HealthChecks): void {
  app.get("/health", async () => ({ status: "ok" }));
  if (!checks) return;
  app.get("/ready", async (_request, reply) => probe(reply, checks.ready, "ready", "not_ready"));
  app.get("/health/sync", async (_request, reply) => probe(reply, checks.synced, "ok", "degraded"));
}
