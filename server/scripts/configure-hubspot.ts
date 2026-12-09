import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [input, extra] = process.argv.slice(2);
const url = input && /^https:\/\/[^/\\?#@\s]+\/?$/.test(input) ? URL.parse(input) : null;
if (!url || extra !== undefined) {
  console.error("Informe uma origem HTTPS, sem credenciais, caminho, query ou fragmento.");
  process.exit(1);
}
const { origin } = url;
const appDirectory = "hubspot-project/src/app";
const appFile = "app-hsmeta.json";

try {
  const app: { config: { permittedUrls: { fetch: string[] } } } =
    JSON.parse(readFileSync(join(appDirectory, appFile), "utf8"));
  // Replace only the application API origin; OAuth retains local and public callbacks; support stays on GitHub.
  const previousOrigin = app.config.permittedUrls.fetch.find(value => value !== "https://api.hubapi.com");
  const callback = new URL(previousOrigin ?? "");
  if (callback.protocol !== "https:" || callback.origin !== previousOrigin) {
    throw new Error("Invalid API origin");
  }
  const updates = [
    appFile,
    "cards/contact-card-config.json",
    "workflow-actions/send-whatsapp-text-hsmeta.json",
    "workflow-actions/send-whatsapp-template-hsmeta.json",
  ].map((relativePath) => {
    const path = join(appDirectory, relativePath);
    const source = readFileSync(path, "utf8");
    const configured = source.replace(
      /"https:\/\/[^"\/]+(?=\/|")/g,
      (match) => match === `"${callback.origin}` ? `"${origin}` : match,
    );
    JSON.parse(configured);
    return { path, configured };
  });
  for (const { path, configured } of updates) writeFileSync(path, configured);
  console.log("Projeto HubSpot configurado localmente. Confira o diff e o e-mail de suporte.");
} catch {
  console.error("Falha ao atualizar o projeto. Execute na raiz do ZapSpot com os manifestos originais ou previamente configurados.");
  process.exitCode = 1;
}
