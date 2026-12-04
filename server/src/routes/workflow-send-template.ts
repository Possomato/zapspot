import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { verifyHubSpotChannelSignatureV3 } from "../security/verify-hubspot-channel-signature.js";

const id = z.union([z.string(), z.number().int().positive().max(Number.MAX_SAFE_INTEGER)])
  .transform(String).pipe(z.string().regex(/^[1-9]\d{0,19}$/));
const originSchema = z.object({ portalId: id });
const optionsSchema = z.object({
  origin: originSchema, objectTypeId: z.literal("0-1"),
  fetchOptions: z.object({ q: z.string().max(300).optional(), after: z.string().max(2048).optional() }).optional(),
});
const executionSchema = z.object({
  callbackId: z.string().regex(/^[\w-]{1,200}$/),
  origin: originSchema,
  context: z.object({ source: z.literal("WORKFLOWS") }),
  object: z.object({ objectId: id, objectType: z.literal("CONTACT") }),
});
const templateExecutionSchema = executionSchema.extend({ inputFields: z.object({
  template: z.string().regex(/^\d+:[a-z0-9_]+:[A-Za-z_]+$/).max(600),
}) });
const textExecutionSchema = executionSchema.extend({ inputFields: z.object({
  text: z.string().trim().min(1).refine(text => [...text].length <= 4096),
}) });
export type WorkflowSendExecution = z.infer<typeof templateExecutionSchema> | z.infer<typeof textExecutionSchema>;

export type WorkflowTemplateRoutes = {
  origin: string;
  secret: string;
  options: (portalId: string, query?: string, after?: string) => Promise<{
    options: { label: string; value: string; description: string }[]; after?: string; searchable: boolean;
  }>;
  enqueue: (execution: WorkflowSendExecution) => Promise<void>;
};

function header(request: FastifyRequest, key: string) {
  const value = request.headers[key];
  return typeof value === "string" ? value : undefined;
}

function signed(request: FastifyRequest, deps: WorkflowTemplateRoutes) {
  const url = deps.origin + request.url;
  const body = request.rawBody?.toString("utf8") ?? "";
  const v3 = header(request, "x-hubspot-signature-v3");
  if (v3) return verifyHubSpotChannelSignatureV3({
    method: request.method, fullUrl: url, rawBody: body, clientSecret: deps.secret,
    timestampHeader: header(request, "x-hubspot-request-timestamp"), signatureHeader: v3,
  });
  const signature = header(request, "x-hubspot-signature");
  if (header(request, "x-hubspot-signature-version") !== "v2" || !signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHash("sha256").update(deps.secret + request.method + url + body).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export function registerWorkflowSendTemplate(app: FastifyInstance, deps: WorkflowTemplateRoutes) {
  app.post("/workflow-actions/template-options", async (request, reply) => {
    if (!signed(request, deps)) return reply.code(401).send({ error: "invalid_signature" });
    const input = optionsSchema.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: "invalid_options_request" });
    try {
      return await deps.options(input.data.origin.portalId, input.data.fetchOptions?.q, input.data.fetchOptions?.after);
    } catch {
      return reply.code(503).send({ error: "catalog_unavailable" });
    }
  });
  const registerExecution = (path: string, schema: typeof templateExecutionSchema | typeof textExecutionSchema) => {
    app.post(path, async (request, reply) => {
      if (!signed(request, deps)) return reply.code(401).send({ error: "invalid_signature" });
      const execution = schema.safeParse(request.body);
      if (!execution.success) return reply.code(400).send({ error: "invalid_execution" });
      try {
        await deps.enqueue(execution.data);
        return { outputFields: { hs_execution_state: "BLOCK", hs_expiration_duration: "PT1H" } };
      } catch {
        return reply.code(503).send({ error: "queue_unavailable" });
      }
    });
  };
  registerExecution("/workflow-actions/send-template", templateExecutionSchema);
  registerExecution("/workflow-actions/send-free-text", textExecutionSchema);
}
