import type { FastifyInstance } from "fastify";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { z } from "zod";
import { verifyHubSpotChannelSignatureV3 } from "../security/verify-hubspot-channel-signature.js";
import { cardUploadLimit } from "../domain/whatsapp-media.js";
import { contactRecordForm, contactUploadForm } from "./contact-upload-form.js";
import { contactAttachmentPreview, pdfPreviewViewer } from "./contact-attachment-preview.js";

const resolveModule = createRequire(import.meta.url);
const previewAssets = {
  pdf: "pdfjs-dist/build/pdf.mjs",
  worker: "pdfjs-dist/build/pdf.worker.mjs",
} as const;

const numericId = z.string().regex(/^[1-9]\d{0,18}$/);
const querySchema = z.object({
  appId: numericId,
  portalId: numericId,
  userId: numericId,
  cursor: z.string().uuid().optional(),
  pick: z.string().uuid().optional(),
  record: z.literal("1").optional(),
  staged: z.string().uuid().optional(),
  uploadPart: z.literal("1").optional(),
  templates: z.literal("1").optional(),
  after: z.string().min(1).max(1024).optional(),
});

type CardIdentity = Pick<z.infer<typeof querySchema>, "appId" | "portalId" | "userId">;

export interface CardHistory {
  messages: {
    id: string; direction: string; status: string; text: string; createdAt: string; authorUserId?: string; automated?: boolean;
    attachment?: { id: string; kind: string; filename?: string };
  }[];
  nextCursor: string | null;
  windowOpenUntil: string | null;
}

export interface CardReplyInput {
  tenantId: string;
  contactId: string;
  userId: string;
  requestId: string;
  text: string;
  uploadId?: string;
}

export type CardReplyStatus = "sent" | "pending" | "failed" | "window_closed" | "no_conversation" | "conflict";

const replySchema = z.object({
  requestId: z.string().uuid(),
  text: z.string().trim().max(4096),
  uploadId: z.string().uuid().optional(),
}).strict().refine((value) => value.uploadId || value.text.length > 0);

const templateRef = z.object({
  id: z.string().regex(/^\d{1,32}$/),
  name: z.string().regex(/^[a-z0-9_]{1,512}$/),
  language: z.string().regex(/^[A-Za-z]{2,3}(?:[_-][A-Za-z0-9]{2,8})?$/),
  previewHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export const templateReply = z.object({ requestId: z.string().uuid(), template: templateRef }).strict();
const templateConsent = z.object({ confirmConsentFor: z.string().regex(/^\+[1-9]\d{5,14}$/) }).strict();

export type CardTemplate = z.infer<typeof templateRef> & { text: string };
export type CardTemplateScope = { tenantId: string; contactId: string; crmPhone?: string };
export type CardTemplateInput = z.infer<typeof templateReply> & CardTemplateScope & { userId: string };
export type CardTemplateStatus = CardReplyStatus | "consent_missing" | "template_changed" | "template_unavailable";
export type CardTemplatePage = {
  templates: CardTemplate[]; canSend: boolean; after?: string; contactAvailable?: boolean;
  consentPhone?: string; optedOut?: boolean;
};
export type CardTemplateConsentStatus = "recorded" | "phone_conflict" | "opted_out" | "no_conversation";

export const replyStatusCodes: Record<CardTemplateStatus, number> = {
  sent: 200, pending: 202, failed: 502, window_closed: 409, no_conversation: 409, conflict: 409,
  consent_missing: 409, template_changed: 409, template_unavailable: 409,
};

export type CardUploadScope = { tenantId: string; contactId: string; userId: string; uploadId: string };
const uploadPartBytes = 524288;
const browserUploadPart = z.object({
  part: z.string().regex(/^(?:[0-9]|[12][0-9]|30)$/).transform(Number),
  totalBytes: z.string().regex(/^[1-9][0-9]{0,7}$/).transform(Number),
});
const uploadPartSchema = z.object({
  uploadId: z.string().uuid(),
  part: z.number().int().min(0).max(30),
  totalBytes: z.number().int().min(1).max(cardUploadLimit),
  filename: z.string().min(1).max(160),
  data: z.string().max(699052).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict();

export interface ContactWhatsAppCardDeps {
  origin: string;
  clientSecret: string;
  appId: string;
  managers: ReadonlySet<string>;
  resolveContact(identity: CardIdentity, contactId: string): Promise<{
    tenantId: string;
    ownerUserId: string | null;
    contactName?: string;
    crmPhone?: string;
  } | null>;
  readHistory(input: { tenantId: string; contactId: string; cursor?: string }): Promise<CardHistory>;
  readAttachment?: (input: { tenantId: string; contactId: string; attachmentId: string }) =>
    Promise<{ bytes: Buffer; mimeType: string; filename: string } | null>;
  readAuthorName?: (tenantId: string, userId: string) => Promise<string | undefined>;
  sendReply?: (input: CardReplyInput) => Promise<{ status: CardReplyStatus }>;
  listTemplates?: (input: CardTemplateScope, after?: string) => Promise<CardTemplatePage>;
  sendTemplate?: (input: CardTemplateInput) => Promise<{ status: CardTemplateStatus }>;
  registerTemplateConsent?: (input: CardTemplateScope & { crmPhone: string; userId: string }) =>
    Promise<CardTemplateConsentStatus>;
  stageUpload?: (input: CardUploadScope, bytes: Buffer, filename: string, recording: boolean) => Promise<boolean>;
  stagedUpload?: (input: CardUploadScope) => Promise<{ filename: string; kind: string } | null>;
  stageUploadPart?: (input: CardUploadScope, part: number, totalBytes: number, filename: string, bytes: Buffer)
    => Promise<"stored" | "complete" | "invalid">;
  readRecordedSend?: (input: CardUploadScope) => Promise<"pending" | "sent" | "failed" | null>;
}

function header(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

const attachmentGrant = querySchema.pick({ appId: true, portalId: true, userId: true }).extend({
  contactId: numericId, attachmentId: z.string().uuid(), expires: z.number().int(),
  purpose: z.enum(["upload", "record", "download"]).default("download"),
});

function grantSignature(secret: string, payload: string): Buffer {
  return createHmac("sha256", secret).update("zapspot-attachment:").update(payload).digest();
}

function createAttachmentGrant(secret: string, grant: z.input<typeof attachmentGrant>): string {
  const payload = Buffer.from(JSON.stringify(grant)).toString("base64url");
  return `${payload}.${grantSignature(secret, payload).toString("base64url")}`;
}

function verifyAttachmentGrant(secret: string, token: string) {
  const parts = token.match(/^([\w-]{1,768})\.([\w-]{43})$/);
  if (!parts?.[1] || !parts[2]) return null;
  const supplied = Buffer.from(parts[2], "base64url");
  if (supplied.length !== 32 || !timingSafeEqual(supplied, grantSignature(secret, parts[1]))) return null;
  const data = attachmentGrant.safeParse(JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")));
  return data.success && data.data.expires > Date.now() ? data.data : null;
}

export function registerContactWhatsAppCard(app: FastifyInstance, deps: ContactWhatsAppCardDeps): void {
  if (deps.stageUpload) app.addContentTypeParser(
    "application/octet-stream", { parseAs: "buffer", bodyLimit: cardUploadLimit },
    (_request, body, done) => done(null, body),
  );
  app.route<{ Params: { contactId: string } }>({
    method: deps.sendReply || deps.sendTemplate ? ["GET", "POST"] : "GET",
    url: "/crm/contacts/:contactId/whatsapp",
    logLevel: "silent",
    bodyLimit: deps.stageUpload ? cardUploadLimit : 32768,
    handler: async (request, reply) => {
      reply.header("cache-control", "no-store");
      const asset = (request.query as { previewAsset?: unknown })?.previewAsset;
      if (request.method === "GET" && deps.readAttachment && (asset === "viewer" || asset === "pdf" || asset === "worker")) {
        const body = asset === "viewer" ? pdfPreviewViewer : createReadStream(resolveModule.resolve(previewAssets[asset]));
        return reply.header("x-content-type-options", "nosniff")
          .header("cache-control", "public, max-age=300")
          .type("text/javascript; charset=utf-8").send(body);
      }
      const upload = (request.query as {
        upload?: unknown; filename?: unknown; record?: unknown; sendStatus?: unknown;
        part?: unknown; totalBytes?: unknown;
      }) ?? {};
      if (typeof upload.upload === "string" && deps.stageUpload) {
        try {
          const grant = verifyAttachmentGrant(deps.clientSecret, upload.upload);
          if (!grant || grant.purpose === "download" || grant.appId !== deps.appId || grant.contactId !== request.params.contactId) {
            return reply.code(401).send({ error: "invalid_upload_link" });
          }
          const access = await deps.resolveContact(grant, grant.contactId);
          if (!access || (access.ownerUserId !== grant.userId && !deps.managers.has(`${grant.portalId}:${grant.userId}`))) {
            return reply.code(403).send({ error: "forbidden" });
          }
          const uploadScope = {
            tenantId: access.tenantId, contactId: grant.contactId, userId: grant.userId, uploadId: grant.attachmentId,
          };
          if (request.method === "GET" && upload.sendStatus === "1") {
            if (grant.purpose !== "record" || !deps.readRecordedSend) return reply.code(403).send({ error: "forbidden" });
            return { status: await deps.readRecordedSend(uploadScope) };
          }
          if (request.method === "GET") return reply
            .header("referrer-policy", "no-referrer")
            .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; media-src blob:; form-action 'none'; base-uri 'none'")
            .header("x-content-type-options", "nosniff").type("text/html; charset=utf-8")
            .send(grant.purpose === "record" || upload.record === "1"
              ? contactRecordForm(grant.purpose === "record") : contactUploadForm);
          if (!Buffer.isBuffer(request.body) || typeof upload.filename !== "string") {
            return reply.code(400).send({ error: "invalid_upload" });
          }
          if (upload.part !== undefined) {
            const range = browserUploadPart.safeParse(upload);
            if (grant.purpose !== "upload" || !deps.stageUploadPart || !range.success ||
                range.data.totalBytes > cardUploadLimit || !upload.filename || upload.filename.length > 160) {
              return reply.code(400).send({ error: "invalid_upload_part" });
            }
            const { part, totalBytes } = range.data;
            const expected = Math.min(uploadPartBytes, totalBytes - part * uploadPartBytes);
            if (expected <= 0 || request.body.length !== expected) {
              return reply.code(400).send({ error: "invalid_upload_part" });
            }
            const result = await deps.stageUploadPart(uploadScope, part, totalBytes, upload.filename, request.body);
            return result === "invalid" ? reply.code(415).send({ error: "unsupported_upload" }) : { status: result };
          }
          const accepted = await deps.stageUpload(uploadScope, request.body, upload.filename,
            grant.purpose === "record" || upload.record === "1");
          if (grant.purpose === "record" && deps.sendReply) {
            // The recorder grant binds a single idempotent audio send to its original user and contact.
            const staged = await deps.stagedUpload?.(uploadScope);
            if ((!accepted && !staged) || (staged && staged.kind !== "audio")) {
              return reply.code(415).send({ status: "unsupported_audio" });
            }
            const result = await deps.sendReply({
              tenantId: access.tenantId, contactId: grant.contactId, userId: grant.userId,
              requestId: grant.attachmentId, uploadId: grant.attachmentId, text: "",
            });
            if (result.status === "sent" || result.status === "pending") {
              return reply.code(result.status === "sent" ? 200 : 202).send(result);
            }
            return reply.code(result.status === "failed" ? 502 : 409).send(result);
          }
          return accepted ? reply.code(201).send({ uploaded: true }) : reply.code(415).send({ error: "unsupported_upload" });
        } catch {
          return reply.code(503).send({ error: "temporarily_unavailable" });
        }
      }
      const mediaQuery = request.query as { attachment?: unknown; preview?: unknown; inline?: unknown };
      const download = mediaQuery?.attachment;
      if (request.method === "GET" && typeof download === "string" && deps.readAttachment) {
        try {
          const grant = verifyAttachmentGrant(deps.clientSecret, download);
          if (!grant || grant.purpose !== "download" || grant.appId !== deps.appId || grant.contactId !== request.params.contactId) {
            return reply.code(401).send({ error: "invalid_attachment_link" });
          }
          const access = await deps.resolveContact(grant, grant.contactId);
          if (!access || (access.ownerUserId !== grant.userId && !deps.managers.has(`${grant.portalId}:${grant.userId}`))) {
            return reply.code(403).send({ error: "forbidden" });
          }
          const file = await deps.readAttachment({
            tenantId: access.tenantId, contactId: grant.contactId, attachmentId: grant.attachmentId,
          });
          if (!file) return reply.code(404).send({ error: "not_found" });
          if (mediaQuery.preview === "1" && (file.mimeType === "application/pdf" || file.mimeType.startsWith("audio/"))) {
            return reply.header("x-content-type-options", "nosniff")
              .header("referrer-policy", "no-referrer")
              .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; font-src blob: data:; img-src blob: data:; base-uri 'none'")
              .type("text/html; charset=utf-8").send(contactAttachmentPreview(download, file.mimeType));
          }
          const filename = Buffer.from(file.filename).toString("utf8").replace(/[^a-zA-Z0-9_.-]/g, "_");
          const disposition = file.mimeType === "application/pdf" && mediaQuery.inline !== "1" ? "attachment" : "inline";
          const body = file.bytes;
          function* chunks() {
            for (let offset = 0; offset < body.length; offset += uploadPartBytes) {
              yield body.subarray(offset, offset + uploadPartBytes);
            }
          }
          return reply.header("x-content-type-options", "nosniff")
            .header("referrer-policy", "no-referrer")
            .header("content-disposition", `${disposition}; filename="${filename}"`)
            .type(file.mimeType).send(Readable.from(chunks()));
        } catch {
          return reply.code(503).send({ error: "temporarily_unavailable" });
        }
      }
      // HubSpot v3 decodes only this set of percent escapes in the signed URL.
      const fullUrl = (deps.origin + request.url).replace(
        /%(?:3a|2f|3f|40|21|24|27|28|29|2a|2c|3b)/gi,
        decodeURIComponent,
      );
      if (!verifyHubSpotChannelSignatureV3({
        method: request.method,
        fullUrl,
        rawBody: request.rawBody?.toString("utf8") ?? "",
        timestampHeader: header(request.headers["x-hubspot-request-timestamp"]),
        signatureHeader: header(request.headers["x-hubspot-signature-v3"]),
        clientSecret: deps.clientSecret,
      })) {
        return reply.code(401).send({ error: "invalid_signature" });
      }

      const query = querySchema.safeParse(request.query);
      const contact = numericId.safeParse(request.params.contactId);
      if (!query.success || !contact.success) {
        return reply.code(400).send({ error: "invalid_request" });
      }
      const identity = query.data;
      if (identity.appId !== deps.appId) return reply.code(403).send({ error: "forbidden" });

      try {
        const access = await deps.resolveContact(identity, contact.data);
        if (!access) return reply.code(404).send({ error: "not_found" });
        if (access.ownerUserId !== identity.userId && !deps.managers.has(`${identity.portalId}:${identity.userId}`)) {
          return reply.code(403).send({ error: "forbidden" });
        }
        if (identity.templates) {
          if (!deps.listTemplates || !deps.sendTemplate) return reply.code(404).send({ error: "templates_unavailable" });
          const scope = { tenantId: access.tenantId, contactId: contact.data,
            ...(access.crmPhone ? { crmPhone: access.crmPhone } : {}) };
          if (request.method === "GET") return await deps.listTemplates(scope, identity.after);
          if (!request.rawBody || request.rawBody.length > 4096) {
            return reply.code(400).send({ error: "invalid_request" });
          }
          const consent = templateConsent.safeParse(request.body);
          if (consent.success && deps.registerTemplateConsent) {
            if (consent.data.confirmConsentFor !== access.crmPhone) {
              return reply.code(409).send({ status: "phone_changed" });
            }
            const status = await deps.registerTemplateConsent({ ...scope, crmPhone: access.crmPhone, userId: identity.userId });
            return reply.code(status === "recorded" ? 200 : 409).send({ status });
          }
          const input = templateReply.safeParse(request.body);
          if (!input.success) {
            return reply.code(400).send({ error: "invalid_request" });
          }
          const result = await deps.sendTemplate({ ...scope, ...input.data, userId: identity.userId });
          return reply.code(replyStatusCodes[result.status]).send(result);
        }
        if (request.method === "POST" && identity.uploadPart && deps.stageUploadPart) {
          const part = uploadPartSchema.safeParse(request.body);
          if (!part.success || !request.rawBody || request.rawBody.length > 720000) {
            return reply.code(400).send({ error: "invalid_upload_part" });
          }
          const { uploadId, filename, totalBytes, data, part: index } = part.data;
          const bytes = Buffer.from(data, "base64");
          const expected = Math.min(uploadPartBytes, totalBytes - index * uploadPartBytes);
          if (expected <= 0 || bytes.length !== expected || bytes.toString("base64") !== data) {
            return reply.code(400).send({ error: "invalid_upload_part" });
          }
          const status = await deps.stageUploadPart({
            tenantId: access.tenantId, contactId: contact.data, userId: identity.userId, uploadId,
          }, index, totalBytes, filename, bytes);
          return status === "invalid" ? reply.code(415).send({ error: "unsupported_upload" }) : { status };
        }
        if (request.method === "POST" && deps.sendReply) {
          const input = replySchema.safeParse(request.body);
          if (!input.success || !request.rawBody || request.rawBody.length > 32768 ||
              (input.data.uploadId && !deps.stagedUpload)) return reply.code(400).send({ error: "invalid_request" });
          const result = await deps.sendReply({
            ...input.data, tenantId: access.tenantId, contactId: contact.data, userId: identity.userId,
          });
          return reply.code(replyStatusCodes[result.status]).send(result);
        }
        if (identity.pick && deps.stageUpload) {
          const token = createAttachmentGrant(deps.clientSecret, {
            appId: identity.appId, portalId: identity.portalId, userId: identity.userId, contactId: contact.data,
            attachmentId: identity.pick, purpose: identity.record ? "record" : "upload",
            expires: Date.now() + (identity.record ? 900000 : 300000),
          });
          return { url: `${deps.origin}/crm/contacts/${contact.data}/whatsapp?upload=${token}` };
        }
        if (identity.staged && deps.stagedUpload) {
          return { upload: await deps.stagedUpload({
            tenantId: access.tenantId, contactId: contact.data, userId: identity.userId, uploadId: identity.staged,
          }) };
        }
        const history = await deps.readHistory({
          tenantId: access.tenantId, contactId: contact.data, cursor: identity.cursor,
        });
        const authorIds = new Set(history.messages.flatMap((message) =>
          message.authorUserId ? [message.authorUserId] : []));
        const authorNames = new Map(await Promise.all([...authorIds].map(async (userId) =>
          [userId, await deps.readAuthorName?.(access.tenantId, userId).catch(() => undefined)] as const)));
        return {
          ...history,
          ...(deps.stageUpload ? { canUpload: true } : {}),
          ...(deps.stageUploadPart ? { canUploadDirectly: true } : {}),
          ...(deps.listTemplates && deps.sendTemplate ? { canUseTemplates: true } : {}),
          contactName: access.contactName,
          messages: history.messages.map(({ authorUserId, attachment, ...message }) => ({
            ...message,
            authorName: message.automated ? "Automação" : authorUserId ? authorNames.get(authorUserId) : undefined,
            ...(attachment && deps.readAttachment ? { attachment: (() => {
              const payload = Buffer.from(JSON.stringify({
                appId: identity.appId, portalId: identity.portalId, userId: identity.userId,
                contactId: contact.data, attachmentId: attachment.id, expires: Date.now() + 300000,
              })).toString("base64url");
              const token = `${payload}.${grantSignature(deps.clientSecret, payload).toString("base64url")}`;
              return { ...attachment, url: `${deps.origin}/crm/contacts/${contact.data}/whatsapp?attachment=${token}` };
            })() } : {}),
          })),
          windowOpen: history.windowOpenUntil !== null && Date.parse(history.windowOpenUntil) > Date.now(),
        };
      } catch {
        return reply.code(503).send({ error: "temporarily_unavailable" });
      }
    },
  });
}
