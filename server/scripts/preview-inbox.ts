import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { CardHistory, CardUploadScope } from "../src/routes/contact-whatsapp-card.js";
import { registerWebInbox } from "../src/routes/web-inbox.js";
import { buildInboxPreviewCrm } from "./preview-inbox-crm.js";

const key = "a".repeat(64);
const template = {
  id: "1", name: "confirmar_reuniao", language: "pt_BR", previewHash: "c".repeat(64),
  text: "Olá! Confirmamos sua reunião de amanhã às 10h. Até lá!",
};

export function registerInboxPreview(app: FastifyInstance, port: number) {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
  const contacts = [
    { id: "101", name: "Marina Costa", lastAt: ago(4), preview: "Pode me explicar por áudio como funciona?" },
    { id: "102", name: "Bruno Almeida", lastAt: ago(37), preview: "Obrigado! Amanhã às 10h funciona." },
    { id: "103", name: "Camila Rocha", lastAt: ago(93), preview: "Vou separar os documentos." },
    { id: "104", name: "Diego Martins", lastAt: ago(1600), preview: "Perfeito. Vou aguardar o retorno." },
  ];
  const { crm, contactName } = buildInboxPreviewCrm(contacts);
  const history = new Map(contacts.map((contact) => [contact.id, [{
    id: randomUUID(), direction: "inbound", status: "received", text: contact.preview, createdAt: contact.lastAt,
  }] as CardHistory["messages"]]));
  history.get("101")!.push({
    id: randomUUID(), direction: "outbound", status: "read",
    text: "Oi, Marina! Consigo te passar os próximos passos por aqui.", createdAt: ago(9),
  }, {
    id: randomUUID(), direction: "inbound", status: "received",
    text: "Oi! Tenho uma dúvida sobre os documentos.", createdAt: ago(12),
  });
  const audio = new Map<string, { bytes: Buffer; mimeType: string; filename: string; contactId: string }>();
  const sent = new Set<string>();
  const scopeKey = (scope: Pick<CardUploadScope, "contactId" | "uploadId">) => scope.contactId + ":" + scope.uploadId;
  function append(contactId: string, id: string, text: string, audioId?: string) {
    const sendKey = contactId + ":" + id;
    if (!sent.has(sendKey)) {
      const messages = history.get(contactId)!;
      messages.unshift({
        id, direction: "outbound", status: "sent", text, createdAt: ago(0),
        ...(audioId ? { attachment: { id: audioId, kind: "audio" } } : {}),
      });
      sent.add(sendKey);
    }
    return { status: "sent" as const };
  }
  registerWebInbox(app, {
    crm, demo: true, portalId: "1", hashes: new Map([["1", createHash("sha256").update(key).digest("hex")]]),
    list: async () => ({ items: contacts.map((contact) => ({ ...contact, name: contactName(contact.id) })), nextAfter: null }),
    card: {
      origin: `http://127.0.0.1:${port}`, appId: "1", clientSecret: "local-synthetic-inbox-fixture",
      managers: new Set(["1:1"]),
      resolveContact: async (_identity, id) => {
        const found = contacts.find((entry) => entry.id === id);
        return found ? { tenantId: "demo", ownerUserId: "1", contactName: contactName(id) } : null;
      },
      readHistory: async ({ contactId }) => ({
        messages: history.get(contactId) ?? [], nextCursor: null,
        windowOpenUntil: contactId === "104" ? null : ago(-120),
      }),
      readAttachment: async ({ contactId, attachmentId }) => audio.get(scopeKey({ contactId, uploadId: attachmentId })) ?? null,
      stageUpload: async (scope, bytes, filename) => {
        audio.set(scopeKey(scope), { bytes, filename, contactId: scope.contactId,
          mimeType: filename.endsWith(".ogg") ? "audio/ogg" : "audio/webm" });
        return true;
      },
      readRecordedSend: async (scope) => sent.has(scopeKey(scope)) ? "sent" : null,
      sendReply: async (input) => input.contactId === "104" ? { status: "window_closed" }
        : append(input.contactId, input.requestId, input.text, input.uploadId),
      listTemplates: async () => ({ templates: [template], canSend: true }),
      sendTemplate: async (input) => append(input.contactId, input.requestId, template.text),
    },
  });
}
