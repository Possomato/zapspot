import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { registerHealthRoute } from "../../src/routes/health.js";
import { buildTestApp } from "./test-app.js";

describe("GET /health", () => {
  it("returns ok", async () => {
    const { app } = buildTestApp();
    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });
});

describe("runtime probes", () => {
  it("keeps the API ready to accept events when synchronization is delayed", async () => {
    const app = Fastify();
    registerHealthRoute(app, { ready: async () => true, synced: async () => false });
    try {
      const ready = await app.inject("/ready");
      const sync = await app.inject("/health/sync");
      expect(ready.statusCode).toBe(200);
      expect(ready.json()).toEqual({ status: "ready" });
      expect(ready.headers["cache-control"]).toBe("no-store");
      expect(sync.statusCode).toBe(503);
      expect(sync.json()).toEqual({ status: "degraded" });
    } finally {
      await app.close();
    }
  });

  it("reports synchronization when its probe succeeds", async () => {
    const app = Fastify();
    registerHealthRoute(app, { ready: async () => true, synced: async () => true });
    try {
      const sync = await app.inject("/health/sync");
      expect(sync.statusCode).toBe(200);
      expect(sync.json()).toEqual({ status: "ok" });
    } finally {
      await app.close();
    }
  });

  it("keeps liveness separate and omits database errors from both public probes", async () => {
    const app = Fastify();
    const failed = async () => { throw new Error("database error with a sensitive field"); };
    registerHealthRoute(app, { ready: failed, synced: failed });
    try {
      const live = await app.inject("/health");
      const ready = await app.inject("/ready");
      const sync = await app.inject("/health/sync");
      expect(live.statusCode).toBe(200);
      expect(ready.statusCode).toBe(503);
      expect(ready.json()).toEqual({ status: "not_ready" });
      expect(sync.statusCode).toBe(503);
      expect(sync.json()).toEqual({ status: "degraded" });
    } finally {
      await app.close();
    }
  });
});


describe("integration runtime without a website", () => {
  it("does not expose the removed website or administration routes", async () => {
    const { app } = buildTestApp();
    try {
      for (const url of ["/", "/onboarding", "/oauth/install", "/oauth/callback", "/api/instance",
        "/inbox", "/site/styles.css", "/ajuda/instalacao"]) {
        expect((await app.inject(url)).statusCode, url).toBe(404);
      }
      expect((await app.inject("/health")).statusCode).toBe(200);
      expect((await app.inject("/webhooks/meta?hub.mode=subscribe&hub.verify_token=test-meta-verify-token&hub.challenge=ok")).statusCode).toBe(200);
    } finally { await app.close(); }
  });
});
