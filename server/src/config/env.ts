import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.string().default("info"),

  DATABASE_URL: z.string().min(1),
  ENCRYPTION_KEY: z.string().min(1),

  // Used to build the exact string HubSpot signed for v3 webhook validation (method + full
  // URL + body + timestamp). Never derived from request.protocol/hostname — those come from
  // headers (X-Forwarded-Proto/Host) an untrusted client can set.
  PUBLIC_BASE_URL: z.string().min(1),

  META_GRAPH_API_VERSION: z.string().regex(/^v[1-9]\d*\.\d+$/),
  HUBSPOT_CUSTOM_CHANNELS_API_VERSION: z.string().min(1),
  HUBSPOT_OAUTH_API_VERSION: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  HUBSPOT_CONVERSATIONS_API_VERSION: z.string().min(1).optional(),
  HUBSPOT_AUTOMATION_API_VERSION: z.string().min(1),
  HUBSPOT_FILES_API_VERSION: z.string().min(1),
  // Confirmed current version for /crm/objects/{version}/contacts/search (RealHubSpotClient's
  // findOrCreateContactByPhone) at developers.hubspot.com/docs/api-reference/search/guide.
  HUBSPOT_CRM_API_VERSION: z.string().min(1),

  META_APP_ID: z.string().regex(/^(?:[1-9]\d{0,29})?$/).default(""),
  META_APP_SECRET: z.string().min(1),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(1),

  HUBSPOT_CLIENT_ID: z.string().min(1),
  HUBSPOT_CLIENT_SECRET: z.string().min(1),
  HUBSPOT_OAUTH_REDIRECT_URI: z.string().min(1),
  HUBSPOT_SITE_ONBOARDING_ENABLED: z.enum(["true", "false"]).default("false"),
  HUBSPOT_SITE_ALLOWED_PORTALS: z.string().regex(/^(?:[1-9]\d{0,18})?$/).default(""),
  ZAPSPOT_ADMIN_PASSWORD: z.string().default(""),
  ZAPSPOT_OPERATOR_NAME: z.string().trim().max(200).default(""),
  ZAPSPOT_INBOX_PORTAL: z.string().regex(/^(?:[1-9]\d{0,18})?$/).default(""),
  ZAPSPOT_INBOX_USERS: z.string().regex(/^(?:[1-9]\d{0,18}:[a-f0-9]{64}(?:,[1-9]\d{0,18}:[a-f0-9]{64})*)?$/).default(""),
  ZAPSPOT_INBOX_AUDIO_MIRROR_PORTAL: z.string().regex(/^(?:[1-9]\d{0,18})?$/).default(""),
  ZAPSPOT_INBOX_AUDIO_MIRROR_FOLDER_ID: z.string().regex(/^(?:[1-9]\d{0,18})?$/).default(""),
  HUBSPOT_APP_ID: z.string().optional(),
  HUBSPOT_OUTBOUND_MIRROR_CONTACT: z.string().regex(/^(?:[1-9]\d*:[1-9]\d*)?$/).default(""),
  HUBSPOT_REOPEN_THREAD_CONTACT: z.string().regex(/^(?:[1-9]\d*:[1-9]\d*)?$/).default(""),
  HUBSPOT_ZAPSPOT_PROPERTY_CONTACT: z.string().regex(/^(?:[1-9]\d*:[1-9]\d*)?$/).default(""),
  HUBSPOT_ZAPSPOT_PROPERTY_INCLUDE_TEXT: z.enum(["true", "false"]).default("false"),
  HUBSPOT_WORKFLOW_TEMPLATE_PILOT_PORTAL: z.string().regex(/^(?:[1-9]\d*)?$/).default(""),
  HUBSPOT_CONTACT_CARD_ENABLED: z.enum(["true", "false"]).default("false"),
  WHATSAPP_MEDIA_ENABLED: z.enum(["true", "false"]).default("false"),
  HUBSPOT_CONTACT_CARD_MANAGERS: z.string().regex(/^(?:[1-9]\d*:[1-9]\d*(?:,[1-9]\d*:[1-9]\d*)*)?$/).default(""),

  // Which adapter implementation the workers use. Defaults to "fake" — flipping to "real"
  // must be an explicit, deliberate choice (see docs/architecture.md, "Fase 3").
  META_CLIENT_MODE: z.enum(["fake", "real"]).default("fake"),
  HUBSPOT_CLIENT_MODE: z.enum(["fake", "real"]).default("fake"),

  // Single app-level secret carried in the custom channel's webhookUrl path. The channel is
  // global (one per app, not per tenant/portal), so there is one secret, not one per tenant.
  HUBSPOT_CHANNEL_WEBHOOK_SECRET: z.string().min(1),

  HUBSPOT_CHANNEL_SIGNATURE_VALIDATION_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse({ ...source, DATABASE_URL: source.ZAPSPOT_DATABASE_URL ?? source.DATABASE_URL });
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  const env = result.data;
  if (env.HUBSPOT_SITE_ONBOARDING_ENABLED === "true") {
    if (env.ZAPSPOT_ADMIN_PASSWORD.trim().length < 24) {
      throw new Error("ZAPSPOT_ADMIN_PASSWORD must have at least 24 characters when onboarding is enabled");
    }
    if (!env.HUBSPOT_SITE_ALLOWED_PORTALS) {
      throw new Error("HUBSPOT_SITE_ALLOWED_PORTALS must identify one portal when onboarding is enabled");
    }
    if (env.ZAPSPOT_INBOX_PORTAL && env.ZAPSPOT_INBOX_PORTAL !== env.HUBSPOT_SITE_ALLOWED_PORTALS) {
      throw new Error("ZAPSPOT_INBOX_PORTAL must match the onboarding portal");
    }
  }
  return env;
}
