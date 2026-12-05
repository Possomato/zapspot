import { createHash } from "node:crypto";
import Fastify from "fastify";
import type { Pool } from "pg";
import { buildWebInbox } from "../../src/adapters/db/postgres-web-inbox.js";
import type { Env } from "../../src/config/env.js";
import { expect, test, vi } from "vitest";
import { registerWebInbox } from "../../src/routes/web-inbox.js";
import type { ContactWhatsAppCardDeps } from "../../src/routes/contact-whatsapp-card.js";

test("the inbox requires a pilot session and checks ownership before sending text or audio", async () => {
  const app = Fastify();
  const key = "a".repeat(64);
  const origin = "https://inbox.test";
  const requestId = "06b31b8b-ce77-4c46-b9a8-85ecce583c1c";
  const sendReply = vi.fn<NonNullable<ContactWhatsAppCardDeps["sendReply"]>>().mockResolvedValue({ status: "pending" });
  const stageUpload = vi.fn().mockResolvedValue(true);
  registerWebInbox(app, {
    portalId: "100",
    hashes: new Map([["21", createHash("sha256").update(key).digest("hex")]]),
    list: async () => ({ items: [], nextAfter: null }),
    card: {
      origin, appId: "20", clientSecret: "synthetic-secret", managers: new Set(),
      readHistory: async () => ({ messages: [], nextCursor: null, windowOpenUntil: null }),
      resolveContact: async (_identity, id) => ({ tenantId: "tenant", ownerUserId: id === "7" ? "21" : "22" }),
      sendReply, stageUpload,
    },
  });
  try {
    expect((await app.inject("/api/inbox/conversations")).statusCode).toBe(401);
    const login = await app.inject({ method: "POST", url: "/api/inbox/session", headers: { origin },
      payload: { userId: "21", key } });
    expect(login.statusCode).toBe(200);
    const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
    expect(login.headers["set-cookie"]).toContain("Secure");
    const send = (id: string, payload: object, source = origin) => app.inject({
      method: "POST", url: "/api/inbox/conversations/" + id, headers: { cookie, origin: source }, payload,
    });
    expect((await send("7", { requestId, text: "Oi" }, "https://other.test")).statusCode).toBe(403);
    expect((await send("8", { requestId, text: "Oi" })).statusCode).toBe(403);
    expect(sendReply).not.toHaveBeenCalled();
    expect((await send("7", { requestId, text: "Oi" })).statusCode).toBe(202);
    expect((await send("7", { requestId, audio: "YWJj", format: "webm" })).statusCode).toBe(202);
    expect(stageUpload).toHaveBeenCalledWith({ tenantId: "tenant", contactId: "7", userId: "21", uploadId: requestId },
      Buffer.from("abc"), "gravacao.webm", true);
    expect(sendReply).toHaveBeenLastCalledWith({ tenantId: "tenant", contactId: "7", userId: "21",
      requestId, text: "", uploadId: requestId });
  } finally {
    await app.close();
  }
});

test("open OAuth keeps the web inbox bound to its explicitly configured portal", () => {
  const env = {
    ZAPSPOT_INBOX_PORTAL: "100", HUBSPOT_SITE_ALLOWED_PORTALS: "*",
    ZAPSPOT_INBOX_USERS: `21:${"a".repeat(64)}`,
  } as Env;
  const card = {
    ...({} as ContactWhatsAppCardDeps),
    stageUpload: vi.fn(),
    sendTemplate: vi.fn(),
  };
  const inbox = buildWebInbox(env, {} as Pool, { getValidAccessToken: vi.fn() }, card);
  expect(inbox?.portalId).toBe("100");
  expect(inbox?.hashes.has("21")).toBe(true);
});
