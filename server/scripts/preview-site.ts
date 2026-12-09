import Fastify from "fastify";
import { registerInboxPreview } from "./preview-inbox.js";
import { buildSiteOnboarding } from "../src/adapters/hubspot/site-onboarding.js";
import { loadEnv } from "../src/config/env.js";
import { createPool } from "../src/db/client.js";
import { registerZapSpotSite } from "../src/routes/zapspot-site.js";

const inbox = process.argv.includes("--inbox");
const testingOAuth = process.argv.includes("--oauth-test");
const app = Fastify();
let port = 4173;

if (testingOAuth) {
  const env = loadEnv();
  const redirect = new URL(env.HUBSPOT_OAUTH_REDIRECT_URI);
  if (redirect.protocol !== "http:" || redirect.hostname !== "localhost" || !redirect.port) {
    throw new Error("Use a registered localhost callback to test onboarding.");
  }
  const pool = createPool(env.DATABASE_URL);
  app.addHook("onClose", async () => { await pool.end(); });
  const onboarding = buildSiteOnboarding(env, pool);
  if (!onboarding) throw new Error("Enable the HubSpot onboarding for a single test portal first.");
  registerZapSpotSite(app, onboarding, undefined, undefined, { operatorName: env.ZAPSPOT_OPERATOR_NAME });
  port = Number(redirect.port);
} else {
  registerZapSpotSite(app, undefined, undefined, undefined, { webInboxEnabled: inbox });
  if (inbox) {
    port = 4174;
    registerInboxPreview(app, port);
  }
}

await app.listen({ host: "127.0.0.1", port });
console.log(testingOAuth ? `http://localhost:${port}/onboarding` : `http://127.0.0.1:${port}/${inbox ? "inbox" : ""}`);
