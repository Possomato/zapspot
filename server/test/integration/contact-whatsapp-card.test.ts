import { createHmac } from "node:crypto";
import Fastify from "fastify";
import { it, expect, vi } from "vitest";
import { registerContactWhatsAppCard } from "../../src/routes/contact-whatsapp-card.js";
import { registerRawBodyCapture } from "../../src/plugins/raw-body.js";

const origin = "https://zapspot.test";
const clientSecret = "fake-client-secret";
const path = "/crm/contacts/33/whatsapp?portalId=11&appId=22&userId=44&userEmail=a%40example.test";

function signed(url: string, timestamp = String(Date.now()), method = "GET", body = "") {
  // HubSpot's canonical input decodes %40 before computing the signature.
  const signature = createHmac("sha256", clientSecret)
    .update(method + origin + url.replaceAll("%40", "@") + body + timestamp)
    .digest("base64");
  return { "x-hubspot-signature-v3": signature, "x-hubspot-request-timestamp": timestamp };
}

it("scopes recorder submission and status to the authorized user and contact", async () => {
  const app = Fastify();
  let currentOwner = "44";
  let submitted = 0;
  let staged = false;
  const uploadId = "41575bae-3a27-4e44-8ab9-9a2488850017";
  registerContactWhatsAppCard(app, {
    origin, clientSecret, appId: "22", managers: new Set(),
    resolveContact: async () => ({ tenantId: "tenant-one", ownerUserId: currentOwner }),
    readHistory: async () => ({ messages: [], nextCursor: null, windowOpenUntil: null }),
    stageUpload: async (scope, bytes, _name, recording) => {
      expect(scope).toEqual({ tenantId: "tenant-one", contactId: "33", userId: "44", uploadId });
      expect(bytes.toString()).toBe("synthetic audio");
      expect(recording).toBe(true);
      staged = true;
      return true;
    },
    stagedUpload: async () => staged ? { filename: "fixture.ogg", kind: "audio" } : null,
    sendReply: async (input) => {
      expect(input).toEqual({ tenantId: "tenant-one", contactId: "33", userId: "44", uploadId, requestId: uploadId, text: "" });
      submitted++;
      return { status: "pending" };
    },
    readRecordedSend: async () => submitted ? "sent" : null,
  });
  try {
    const pick = path + "&pick=" + uploadId + "&record=1";
    const grant = await app.inject({ url: pick, headers: signed(pick) });
    const url = new URL(grant.json().url);
    const recorder = url.pathname + url.search;
    const form = await app.inject({ url: recorder });
    expect(form.body).toContain("Enviar áudio");
    expect(form.body).toContain("if(direct) void record.onclick()");
    expect(submitted).toBe(0);
    const submit = (target: string) => app.inject({
      method: "POST", url: target + "&filename=fixture.ogg",
      headers: { "content-type": "application/octet-stream" }, payload: Buffer.from("synthetic audio"),
    });
    expect((await submit(recorder.replace("/33/", "/34/"))).statusCode).toBe(401);
    currentOwner = "55";
    expect((await submit(recorder)).statusCode).toBe(403);
    currentOwner = "44";
    expect((await submit(recorder)).statusCode).toBe(202);
    expect((await app.inject({ url: recorder + "&sendStatus=1" })).json()).toEqual({ status: "sent" });
    expect(submitted).toBe(1);
  } finally {
    await app.close();
  }
});

it("returns the contact and original authors without exposing internal user IDs", async () => {
  const app = Fastify();
  const message = { direction: "outbound", status: "sent", text: "Olá", createdAt: "2026-11-28T11:00:00Z" };
  registerContactWhatsAppCard(app, {
    origin, clientSecret, appId: "22", managers: new Set(),
    resolveContact: async () => ({ tenantId: "tenant-one", ownerUserId: "44", contactName: "João Silva" }),
    readHistory: async () => ({
      messages: [
        { ...message, id: "1", authorUserId: "55" },
        { ...message, id: "2", authorUserId: "66" },
      ],
      nextCursor: null, windowOpenUntil: null,
    }),
    readAuthorName: async (tenantId, userId) => {
      expect(tenantId).toBe("tenant-one");
      if (userId === "55") return "Ana Lima";
      throw new Error("Directory unavailable");
    },
  });
  try {
    const response = await app.inject({ url: path, headers: signed(path) });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ contactName: "João Silva" });
    expect(response.json().messages).toEqual([
      { ...message, id: "1", authorName: "Ana Lima" },
      { ...message, id: "2" },
    ]);
  } finally {
    await app.close();
  }
});

it("authorizes an attachment link for the original record and rechecks the owner", async () => {
  const app = Fastify();
  let ownerUserId = "44";
  const attachmentId = "41575bae-3a27-4e44-8ab9-9a2488850017";
  registerContactWhatsAppCard(app, {
    origin, clientSecret, appId: "22", managers: new Set(),
    resolveContact: async () => ({ tenantId: "tenant-one", ownerUserId }),
    readHistory: async () => ({
      messages: [{
        id: "1", direction: "inbound", status: "queued", text: "",
        createdAt: "2026-11-28T11:00:00Z", attachment: { id: attachmentId, kind: "document" },
      }],
      nextCursor: null, windowOpenUntil: null,
    }),
    readAttachment: async (input) => {
      expect(input).toEqual({ tenantId: "tenant-one", contactId: "33", attachmentId });
      return { bytes: Buffer.from("%PDF synthetic"), mimeType: "application/pdf", filename: "sample.pdf" };
    },
  });
  try {
    const history = await app.inject({ url: path, headers: signed(path) });
    const url = new URL(history.json().messages[0].attachment.url);
    const download = await app.inject({ url: url.pathname + url.search });
    expect(download.statusCode).toBe(200);
    expect(download.body).toBe("%PDF synthetic");
    expect(download.headers["content-length"]).toBeUndefined();
    expect(download.headers["content-disposition"]).toBe('attachment; filename="sample.pdf"');
    const preview = await app.inject({ url: url.pathname + url.search + "&preview=1" });
    expect(preview.statusCode).toBe(200);
    expect(preview.headers["content-type"]).toMatch(/text\/html/);
    expect(preview.body).toContain('aria-label="Prévia do PDF"');
    expect(preview.body).toContain('aria-label="Página do PDF"');
    expect(preview.body).toContain("Baixar PDF");
    const inline = await app.inject({ url: url.pathname + url.search + "&inline=1" });
    expect(inline.headers["content-disposition"]).toBe('inline; filename="sample.pdf"');
    expect((await app.inject({ url: url.pathname.replace("/33/", "/34/") + url.search })).statusCode).toBe(401);
    expect((await app.inject({ url: url.pathname + url.search + "x" })).statusCode).toBe(401);
    ownerUserId = "55";
    expect((await app.inject({ url: url.pathname + url.search })).statusCode).toBe(403);
    expect((await app.inject({ url: url.pathname + url.search + "&preview=1" })).statusCode).toBe(403);
  } finally {
    await app.close();
  }
});

it("follows a CRM owner transfer, confines triage to its portal and never serves stale or ambiguous identities", async () => {
  const app = Fastify();
  let ownerUserId: string | null = "44";
  let unavailable = false;
  let reads = 0;
  registerContactWhatsAppCard(app, {
    origin,
    clientSecret,
    appId: "22",
    managers: new Set(["11:66", "99:77"]),
    resolveContact: async (identity, contactId) => {
      if (unavailable) throw new Error("CRM offline");
      return identity.portalId === "11" && identity.appId === "22" && contactId === "33"
        ? { tenantId: "tenant-one", ownerUserId }
        : null;
    },
    readHistory: async ({ tenantId, contactId }) => {
      if (tenantId !== "tenant-one" || contactId !== "33") throw new Error("wrong record");
      reads++;
      return { messages: [], nextCursor: null, windowOpenUntil: "2020-01-01T00:00:00.000Z" };
    },
  });
  const request = (url: string) => app.inject({ url, headers: signed(url) });
  try {
    const initial = await request(path);
    expect(initial.statusCode).toBe(200);
    expect(initial.headers["cache-control"]).toBe("no-store");
    expect(initial.json()).toEqual({
      messages: [], nextCursor: null, windowOpenUntil: "2020-01-01T00:00:00.000Z", windowOpen: false,
    });
    ownerUserId = "55";
    expect((await request(path)).statusCode).toBe(403);
    expect((await request(path.replace("userId=44", "userId=55"))).statusCode).toBe(200);
    ownerUserId = null;
    expect((await request(path.replace("userId=44", "userId=66"))).statusCode).toBe(200);
    expect((await request(path.replace("userId=44", "userId=77"))).statusCode).toBe(403);
    expect((await request(path.replace("portalId=11", "portalId=99"))).statusCode).toBe(404);
    expect((await request(path + "&userId=66")).statusCode).toBe(400);
    expect((await app.inject({ url: path })).statusCode).toBe(401);
    expect((await app.inject({ url: path, headers: signed(path, "1") })).statusCode).toBe(401);
    expect((await app.inject({ url: path + "&cursor=abc", headers: signed(path) })).statusCode).toBe(401);
    unavailable = true;
    expect((await request(path)).statusCode).toBe(503);
    expect(reads).toBe(3);
  } finally {
    await app.close();
  }
});

it("requires signed content and current ownership for a card reply", async () => {
  const app = Fastify();
  registerRawBodyCapture(app);
  let owner = "44";
  let replies = 0;
  registerContactWhatsAppCard(app, {
    origin, clientSecret, appId: "22", managers: new Set(),
    resolveContact: async () => ({ tenantId: "tenant-one", ownerUserId: owner }),
    readHistory: async () => ({ messages: [], nextCursor: null, windowOpenUntil: null }),
    sendReply: async (input) => {
      expect(input).toMatchObject({ tenantId: "tenant-one", contactId: "33", userId: "44", text: "Olá" });
      replies++;
      return { status: "sent" };
    },
  });
  const body = JSON.stringify({ text: "Olá", requestId: "b2632899-bf36-4f43-a9b5-a006638433bf" });
  const post = (payload: string) => app.inject({
    method: "POST", url: path, payload,
    headers: { ...signed(path, undefined, "POST", body), "content-type": "application/json" },
  });
  try {
    expect((await post(body + " ")).statusCode).toBe(401);
    expect((await post(body)).json()).toEqual({ status: "sent" });
    owner = "55";
    expect((await post(body)).statusCode).toBe(403);
    expect(replies).toBe(1);
  } finally {
    await app.close();
  }
});

it("accepts large browser attachments in bounded parts only for their authorized owner", async () => {
  const app = Fastify();
  const uploadId = "41575bae-3a27-4e44-8ab9-9a2488850017";
  const length = 524288;
  let accepted = 0;
  let owner = "44";
  registerContactWhatsAppCard(app, {
    origin, clientSecret, appId: "22", managers: new Set(),
    resolveContact: async () => ({ tenantId: "tenant-one", ownerUserId: owner }),
    readHistory: async () => ({ messages: [], nextCursor: null, windowOpenUntil: null }),
    stageUpload: async () => { throw new Error("expected bounded parts"); },
    sendReply: async () => ({ status: "pending" }),
    stageUploadPart: async (scope, part, total, filename, bytes) => {
      expect(scope).toEqual({ tenantId: "tenant-one", contactId: "33", userId: "44", uploadId });
      expect(total).toBe(length + 1);
      expect(filename).toBe("file.pdf");
      expect(bytes.length).toBe(part === 0 ? length : 1);
      accepted++;
      return part === 0 ? "stored" : "complete";
    },
  });
  try {
    const pick = path + "&pick=" + uploadId;
    const issued = await app.inject({ url: pick, headers: signed(pick) });
    const grant = new URL(issued.json().url);
    const upload = (part: number, size: number) => app.inject({
      method: "POST", url: grant.pathname + grant.search + "&filename=file.pdf&totalBytes=524289&part=" + part,
      headers: { "content-type": "application/octet-stream" }, payload: Buffer.alloc(size),
    });
    expect((await upload(0, length + 1)).statusCode).toBe(400);
    expect((await upload(0, length)).json()).toEqual({ status: "stored" });
    owner = "55";
    expect((await upload(1, 1)).statusCode).toBe(403);
    owner = "44";
    expect((await upload(1, 1)).json()).toEqual({ status: "complete" });
    expect(accepted).toBe(2);
  } finally {
    await app.close();
  }
});

it("lists and sends a previewed template only for authorized users even with a closed window", async () => {
  const app = Fastify();
  registerRawBodyCapture(app);
  const ref = { id: "123", name: "retomar_atendimento", language: "pt_BR", previewHash: "a".repeat(64) };
  const listTemplates = vi.fn(async () => ({
    templates: [{ ...ref, text: "Olá! Podemos retomar o atendimento?" }],
    canSend: true,
  }));
  const sendTemplate = vi.fn(async () => ({ status: "sent" as const }));
  let owner = "44";
  registerContactWhatsAppCard(app, {
    origin, clientSecret, appId: "22", managers: new Set(),
    resolveContact: async () => ({ tenantId: "tenant-one", ownerUserId: owner }),
    readHistory: async () => ({ messages: [], nextCursor: null, windowOpenUntil: null }),
    listTemplates, sendTemplate,
  });
  try {
    const history = await app.inject({ url: path, headers: signed(path) });
    expect(history.json()).toMatchObject({ canUseTemplates: true, windowOpen: false });
    const url = path + "&templates=1";
    expect((await app.inject({ url })).statusCode).toBe(401);
    const catalog = await app.inject({ url, headers: signed(url) });
    expect(catalog.json()).toMatchObject({
      canSend: true, templates: [{ ...ref, text: "Olá! Podemos retomar o atendimento?" }],
    });
    const id = "41575bae-3a27-4e44-8ab9-9a2488850017";
    const send = (payload: object) => {
      const body = JSON.stringify(payload);
      return app.inject({ method: "POST", url, payload: body, headers: {
        ...signed(url, String(Date.now()), "POST", body), "content-type": "application/json",
      } });
    };
    expect((await send({ requestId: id, template: ref, text: "forjado" })).statusCode).toBe(400);
    owner = "55";
    expect((await send({ requestId: id, template: ref })).statusCode).toBe(403);
    expect(sendTemplate).not.toHaveBeenCalled();
    owner = "44";
    expect((await send({ requestId: id, template: ref })).json()).toEqual({ status: "sent" });
    expect(sendTemplate).toHaveBeenCalledWith({
      tenantId: "tenant-one", contactId: "33", userId: "44", requestId: id, template: ref,
    });
  } finally {
    await app.close();
  }
});

it("records consent only for the current CRM phone and authorized card user", async () => {
  const app = Fastify();
  registerRawBodyCapture(app);
  const registerTemplateConsent = vi.fn(async () => "recorded" as const);
  const sendTemplate = vi.fn(async () => ({ status: "sent" as const }));
  let ownerUserId = "44";
  registerContactWhatsAppCard(app, {
    origin, clientSecret, appId: "22", managers: new Set(),
    resolveContact: async () => ({ tenantId: "tenant-one", ownerUserId, crmPhone: "+16505551010" }),
    readHistory: async () => ({ messages: [], nextCursor: null, windowOpenUntil: null }),
    listTemplates: async () => ({ templates: [], canSend: false }),
    sendTemplate, registerTemplateConsent,
  });
  const url = path + "&templates=1";
  const register = (phone: string, authenticated = true) => {
    const payload = JSON.stringify({ confirmConsentFor: phone });
    return app.inject({ method: "POST", url, payload, headers: {
      ...(authenticated ? signed(url, String(Date.now()), "POST", payload) : {}),
      "content-type": "application/json",
    } });
  };
  try {
    expect((await register("+16505551010", false)).statusCode).toBe(401);
    ownerUserId = "55";
    expect((await register("+16505551010")).statusCode).toBe(403);
    ownerUserId = "44";
    expect((await register("+16505551011")).json()).toEqual({ status: "phone_changed" });
    expect(registerTemplateConsent).not.toHaveBeenCalled();
    expect((await register("+16505551010")).json()).toEqual({ status: "recorded" });
    expect(registerTemplateConsent).toHaveBeenCalledTimes(1);
    expect(registerTemplateConsent).toHaveBeenCalledWith({
      tenantId: "tenant-one", contactId: "33", userId: "44", crmPhone: "+16505551010",
    });
    expect(sendTemplate).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});
