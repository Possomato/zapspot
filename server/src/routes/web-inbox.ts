import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { InboxCrmError, inboxCrmObjectTypes, type InboxCrm } from "../ports/inbox-crm.js";
import { replyStatusCodes, templateReply, type ContactWhatsAppCardDeps } from "./contact-whatsapp-card.js";

const root = new URL("../../site/", import.meta.url);
const numericId = z.string().regex(/^[1-9]\d{0,18}$/);
const uuid = z.string().uuid();
const credentials = z.object({ userId: numericId, key: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const sendBody = z.union([
  z.object({ requestId: uuid, text: z.string().trim().min(1).max(4096) }).strict(),
  z.object({ requestId: uuid, audio: z.string().min(4).max(699052).regex(/^[A-Za-z0-9+/]+={0,2}$/),
    format: z.enum(["ogg", "webm"]) }).strict(),
  templateReply,
]);

const crmProperty = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,99}$/);
const crmValue = z.string().max(4096);
const crmPatch = z.object({
  changes: z.record(crmProperty, crmValue),
  original: z.record(crmProperty, crmValue.nullable()),
}).strict();

export type InboxList = {
  items: { id: string; name: string; phone?: string; lastAt: string | null; preview: string }[];
  nextAfter: string | null;
};

export type WebInboxDeps = {
  portalId: string;
  hashes: ReadonlyMap<string, string>;
  card: ContactWhatsAppCardDeps;
  list: (userId: string, after?: string) => Promise<InboxList>;
  crm?: InboxCrm;
  demo?: boolean;
};

function equal(left: string, right: string) {
  return left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

export function registerWebInbox(app: FastifyInstance, deps: WebInboxDeps) {
  const { card, portalId } = deps;
  const secure = new URL(card.origin).protocol === "https:";
  const cookie = secure ? "__Host-zapspot-inbox" : "zapspot-inbox";
  const ttl = 8 * 60 * 60;
  const crmObjectId = { contacts: "0-1", companies: "0-2", deals: "0-3", leads: "0-136" } as const;

  function signature(payload: string, hash: string) {
    return createHmac("sha256", card.clientSecret).update(`web-inbox:${portalId}:${payload}:${hash}`).digest("hex");
  }

  function session(request: FastifyRequest) {
    const value = request.headers.cookie?.split(";").map((part) => part.trim())
      .find((part) => part.startsWith(cookie + "="))?.slice(cookie.length + 1);
    const match = /^([1-9]\d{0,18})\.(\d{1,12})\.([a-f0-9]{64})$/.exec(value ?? "");
    if (!match || Number(match[2]) <= Math.floor(Date.now() / 1000)) return undefined;
    const hash = deps.hashes.get(match[1]!);
    return hash && equal(signature(`${match[1]}.${match[2]}`, hash), match[3]!) ? match[1] : undefined;
  }

  function setSession(reply: FastifyReply, value: string, age: number) {
    reply.header("Set-Cookie", `${cookie}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? "; Secure" : ""}`);
  }

  async function contact(userId: string, contactId: string, reply: FastifyReply) {
    const access = await card.resolveContact({ appId: card.appId, portalId, userId }, contactId);
    if (!access) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    if (access.ownerUserId !== userId && !card.managers.has(`${portalId}:${userId}`)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    return { ...access, contactId, userId };
  }

  const protect = (reply: FastifyReply) => reply.header("Cache-Control", "no-store")
    .header("X-Content-Type-Options", "nosniff").header("Referrer-Policy", "same-origin");

  app.get("/inbox", async (_request, reply) => {
    protect(reply).header("Content-Security-Policy",
      "default-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    return reply.type("text/html; charset=utf-8").send(await readFile(new URL("inbox.html", root)));
  });
  for (const [file, type] of [["inbox.css", "text/css"], ["inbox.js", "application/javascript"]] as const) {
    app.get(`/site/${file}`, async (_request, reply) =>
      protect(reply).type(type + "; charset=utf-8").send(await readFile(new URL(file, root))));
  }

  app.register(async (api) => {
    api.addHook("onRequest", async (request, reply) => {
      protect(reply);
      if (request.method !== "GET" && request.headers.origin !== card.origin) {
        return reply.code(403).send({ error: "invalid_origin" });
      }
    });
    api.setErrorHandler((error, request, reply) => {
      if (error && typeof error === "object" && "statusCode" in error &&
          typeof error.statusCode === "number" && error.statusCode >= 400 && error.statusCode < 500) {
        return reply.code(error.statusCode).send({ error: "invalid_request" });
      }
      request.log.warn("ZapSpot Inbox operation unavailable");
      return reply.code(503).send({ error: "temporarily_unavailable" });
    });
    api.get("/session", async (request, reply) => {
      const userId = session(request);
      return userId ? { userId, demo: deps.demo ?? false } : reply.code(401).send({ error: "sign_in_required" });
    });
    api.post("/session", { bodyLimit: 2048 }, async (request, reply) => {
      const input = credentials.safeParse(request.body);
      if (!input.success) return reply.code(401).send({ error: "invalid_credentials" });
      const hash = deps.hashes.get(input.data.userId);
      const submitted = createHash("sha256").update(input.data.key).digest("hex");
      if (!hash || !equal(hash, submitted)) return reply.code(401).send({ error: "invalid_credentials" });
      const payload = `${input.data.userId}.${Math.floor(Date.now() / 1000) + ttl}`;
      setSession(reply, `${payload}.${signature(payload, hash)}`, ttl);
      return { userId: input.data.userId, demo: deps.demo ?? false };
    });
    api.delete("/session", async (_request, reply) => {
      setSession(reply, "", 0);
      return { signedOut: true };
    });
    api.get("/conversations", async (request, reply) => {
      const userId = session(request);
      if (!userId) return reply.code(401).send({ error: "sign_in_required" });
      const query = z.object({ after: numericId.optional() }).safeParse(request.query);
      if (!query.success) return reply.code(400).send({ error: "invalid_request" });
      return deps.list(userId, query.data.after);
    });
    api.get<{ Params: { contactId: string } }>("/conversations/:contactId/crm", async (request, reply) => {
      const userId = session(request);
      if (!userId) return reply.code(401).send({ error: "sign_in_required" });
      const id = numericId.safeParse(request.params.contactId);
      const page = z.union([
        z.object({}).strict().transform(() => undefined),
        z.object({ objectType: z.enum(["deals", "leads", "companies"]), after: z.string().min(1).max(1024) }).strict(),
      ]).safeParse(request.query);
      if (!id.success || !page.success) return reply.code(400).send({ error: "invalid_request" });
      const scope = await contact(userId, id.data, reply);
      if (!scope) return reply;
      if (!deps.crm) return reply.code(503).send({ error: "crm_unavailable" });
      const groups = await deps.crm.read({ tenantId: scope.tenantId, contactId: scope.contactId,
        manager: card.managers.has(`${portalId}:${userId}`) }, page.data);
      if (deps.demo) return groups;
      const portalUrl = `https://app.hubspot.com/contacts/${portalId}`;
      return Object.fromEntries(inboxCrmObjectTypes.flatMap((type) => {
        const group = groups[type];
        if (!group) return [];
        const objectId = crmObjectId[type];
        return [[type, { ...group, records: group.records.map((record) => ({ ...record,
          crmUrl: type === "leads" ? `${portalUrl}/objects/${objectId}/views/all/list`
            : `${portalUrl}/record/${objectId}/${record.id}`,
        })) }]];
      }));
    });
    api.patch<{ Params: { contactId: string; objectType: string; recordId: string } }>(
      "/conversations/:contactId/crm/:objectType/:recordId", { bodyLimit: 32768 }, async (request, reply) => {
        const userId = session(request);
        if (!userId) return reply.code(401).send({ error: "sign_in_required" });
        const params = z.object({ contactId: numericId, objectType: z.enum(inboxCrmObjectTypes),
          recordId: numericId }).safeParse(request.params);
        const patch = crmPatch.safeParse(request.body);
        if (!params.success || !patch.success) return reply.code(400).send({ error: "invalid_request" });
        const scope = await contact(userId, params.data.contactId, reply);
        if (!scope) return reply;
        if (!deps.crm) return reply.code(503).send({ error: "crm_unavailable" });
        try {
          await deps.crm.update({ tenantId: scope.tenantId, contactId: scope.contactId,
            manager: card.managers.has(`${portalId}:${userId}`) },
            params.data.objectType, params.data.recordId, patch.data);
          return reply.code(204).send();
        } catch (error) {
          if (error instanceof InboxCrmError) return reply.code(error.status).send({ error: error.code });
          throw error;
        }
      },
    );
    api.route<{ Params: { contactId: string } }>({
      method: ["GET", "POST"], url: "/conversations/:contactId", bodyLimit: 710000,
      handler: async (request, reply) => {
        const userId = session(request);
        if (!userId) return reply.code(401).send({ error: "sign_in_required" });
        const id = numericId.safeParse(request.params.contactId);
        if (!id.success) return reply.code(400).send({ error: "invalid_request" });
        const scope = await contact(userId, id.data, reply);
        if (!scope) return reply;
        const { tenantId, contactId, contactName, crmPhone } = scope;
        if (request.method === "GET") {
          const query = z.object({ cursor: uuid.optional(), templates: z.literal("1").optional(),
            after: z.string().max(1024).optional(), attachment: uuid.optional() }).safeParse(request.query);
          if (!query.success) return reply.code(400).send({ error: "invalid_request" });
          const { cursor, templates, after, attachment } = query.data;
          if (templates && card.listTemplates) return card.listTemplates({ tenantId, contactId, crmPhone }, after);
          if (templates) return reply.code(404).send({ error: "templates_unavailable" });
          if (attachment) {
            const file = await card.readAttachment?.({ tenantId, contactId, attachmentId: attachment });
            if (!file) return reply.code(404).send({ error: "not_found" });
            const inline = /^(?:audio\/(?:ogg|webm|mpeg|mp4|aac)|image\/(?:png|jpeg))(?:;.*)?$/.test(file.mimeType);
            return reply.header("Content-Disposition", inline ? "inline" : "attachment")
              .type(inline ? file.mimeType : "application/octet-stream").send(file.bytes);
          }
          const history = await card.readHistory({ tenantId, contactId, cursor });
          return { ...history, contactName, crmPhone,
            ...(deps.demo ? {} : { crmUrl: `https://app.hubspot.com/contacts/${portalId}/contact/${contactId}` }),
            canRecord: Boolean(card.stageUpload),
            canTemplate: Boolean(card.listTemplates && card.sendTemplate),
            windowOpen: history.windowOpenUntil !== null && Date.parse(history.windowOpenUntil) > Date.now() };
        }
        const input = sendBody.safeParse(request.body);
        if (!input.success) return reply.code(400).send({ error: "invalid_request" });
        const message = input.data;
        if ("template" in message) {
          if (!card.sendTemplate) return reply.code(404).send({ error: "templates_unavailable" });
          const result = await card.sendTemplate({ ...message, tenantId, contactId, userId, crmPhone });
          return reply.code(replyStatusCodes[result.status]).send(result);
        }
        if (!card.sendReply) return reply.code(404).send({ error: "send_unavailable" });
        if ("audio" in message) {
          if (!card.stageUpload) return reply.code(404).send({ error: "recording_unavailable" });
          const audio = Buffer.from(message.audio, "base64");
          if (audio.length > 524288 || audio.toString("base64") !== message.audio) {
            return reply.code(400).send({ error: "invalid_audio" });
          }
          const upload = { tenantId, contactId, userId, uploadId: message.requestId };
          const alreadySent = await card.readRecordedSend?.(upload);
          if (alreadySent) return reply.code(replyStatusCodes[alreadySent]).send({ status: alreadySent });
          const wasStaged = await card.stagedUpload?.(upload);
          if (!wasStaged &&
              !await card.stageUpload(upload, audio, `gravacao.${message.format}`, true) &&
              !await card.stagedUpload?.(upload)) {
            const concurrentSend = await card.readRecordedSend?.(upload);
            if (concurrentSend) return reply.code(replyStatusCodes[concurrentSend]).send({ status: concurrentSend });
            return reply.code(415).send({ error: "unsupported_audio" });
          }
          const result = await card.sendReply({ ...upload, requestId: message.requestId, text: "" });
          return reply.code(replyStatusCodes[result.status]).send(result);
        }
        const result = await card.sendReply({ ...message, tenantId, contactId, userId });
        return reply.code(replyStatusCodes[result.status]).send(result);
      },
    });
  }, { prefix: "/api/inbox" });
}
