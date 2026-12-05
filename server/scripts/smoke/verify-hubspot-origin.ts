import { readFileSync } from "node:fs";

const root = new URL("../../../hubspot-project/src/app/", import.meta.url);
const readJson = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, root), "utf8")) as T;
const expected = process.argv[2];

if (!expected) throw new Error("Pass the public HTTPS origin used by this release");
const origin = new URL(expected);
if (origin.protocol !== "https:" || origin.origin !== expected || origin.hostname.endsWith(".trycloudflare.com")) {
  throw new Error("Pass the stable HTTPS origin, without a path or trailing slash");
}

const mismatches: string[] = [];
function requireUrl(label: string, actual: string, path = "") {
  if (actual !== expected + path) mismatches.push(label);
}

const app = readJson<{ config: {
  auth: { redirectUrls: string[] };
  support: { documentationUrl: string; supportUrl: string };
  permittedUrls: { fetch: string[]; iframe: string[]; img: string[] };
} }>("app-hsmeta.json").config;
for (const [key, urls] of Object.entries(app.permittedUrls)) {
  const publicUrls = urls.filter(url => key !== "fetch" || url !== "https://api.hubapi.com");
  if (publicUrls.length !== 1 || publicUrls[0] !== expected) mismatches.push(`permittedUrls.${key}`);
}
const publicRedirects = app.auth.redirectUrls.filter(url => new URL(url).protocol === "https:");
if (publicRedirects.length !== 1 || publicRedirects[0] !== expected + "/oauth/callback") {
  mismatches.push("OAuth callback");
}
requireUrl("installation guide", app.support.documentationUrl, "/ajuda/instalacao");
requireUrl("support page", app.support.supportUrl, "/ajuda/suporte");
requireUrl("card API", readJson<{ apiOrigin: string }>("cards/contact-card-config.json").apiOrigin);

const text = readJson<{ config: { actionUrl: string } }>("workflow-actions/send-whatsapp-text-hsmeta.json");
requireUrl("text workflow", text.config.actionUrl, "/workflow-actions/send-free-text");

const template = readJson<{ config: {
  actionUrl: string;
  inputFields: { typeDefinition: { optionsUrl?: string } }[];
} }>("workflow-actions/send-whatsapp-template-hsmeta.json");
requireUrl("template workflow", template.config.actionUrl, "/workflow-actions/send-template");
const options = template.config.inputFields.flatMap(({ typeDefinition }) => typeDefinition.optionsUrl ?? []);
if (options.length !== 1 || options[0] !== expected + "/workflow-actions/template-options") {
  mismatches.push("template options");
}

if (mismatches.length) throw new Error(`HubSpot origin mismatch: ${mismatches.join(", ")}`);
console.log("HubSpot release URLs agree with the expected stable origin");
