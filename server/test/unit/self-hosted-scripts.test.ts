import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const project = fileURLToPath(new URL("../../../hubspot-project", import.meta.url));

function runScript(script: string, cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [
    "--import", createRequire(import.meta.url).resolve("tsx"),
    fileURLToPath(new URL(`../../scripts/${script}.ts`, import.meta.url)),
    ...args,
  ], { cwd, encoding: "utf8" });
}

function withProject(check: (directory: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), "zapspot-configure-"));
  try {
    cpSync(join(project, "src/app"), join(directory, "hubspot-project/src/app"), {
      recursive: true,
      filter: (source) => !source.endsWith("node_modules"),
    });
    check(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("configures every HubSpot URL and can change the origin again", () => {
  withProject((directory) => {
    const first = runScript("configure-hubspot", directory, "https://first.example.com");
    expect(first.status, first.stderr).toBe(0);
    const origin = "https://inbox.example.net:8443";
    const result = runScript("configure-hubspot", directory, origin + "/");
    expect(result.status, result.stderr).toBe(0);

    const read = (path: string) => JSON.parse(
      readFileSync(join(directory, "hubspot-project/src/app", path), "utf8"),
    );
    const { auth, permittedUrls, support } = read("app-hsmeta.json").config;
    expect(auth.redirectUrls).toContain(origin + "/oauth/callback");
    expect(auth.redirectUrls).toContain("http://localhost:3000/oauth/callback");
    expect(auth.redirectUrls).not.toContain("https://first.example.com/oauth/callback");
    expect(permittedUrls).toEqual({
      fetch: ["https://api.hubapi.com", origin], iframe: [origin], img: [origin],
    });
    expect(support).toMatchObject({
      documentationUrl: origin + "/ajuda/instalacao",
      supportUrl: origin + "/ajuda/suporte",
    });
    expect(read("cards/contact-card-config.json").apiOrigin).toBe(origin);
    expect(read("workflow-actions/send-whatsapp-text-hsmeta.json").config.actionUrl)
      .toBe(origin + "/workflow-actions/send-free-text");
    const template = JSON.stringify(read("workflow-actions/send-whatsapp-template-hsmeta.json"));
    expect(template).toContain(origin + "/workflow-actions/send-template");
    expect(template).toContain(origin + "/workflow-actions/template-options");
  });
});

test.each([
  "http://example.com", "https://user:password@example.com", "https://@example.com",
  "https://example.com/path", "https://example.com/path/..", "https://example.com?",
  "https://example.com#fragment", "https://example.com\\", "https://example.com/?a=1",
])("rejects invalid origin %s without editing the manifest", (origin) => {
  withProject((directory) => {
    const manifest = join(directory, "hubspot-project/src/app/app-hsmeta.json");
    const before = readFileSync(manifest, "utf8");
    const result = runScript("configure-hubspot", directory, origin);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe("Informe uma origem HTTPS, sem credenciais, caminho, query ou fragmento.\n");
    expect(readFileSync(manifest, "utf8")).toBe(before);
  });
});

test("issues an individual random Inbox key and a matching configuration entry", () => {
  const run = () => runScript("generate-inbox-key", tmpdir(), "123");
  const first = run();
  expect(first.status, first.stderr).toBe(0);
  const [secret, entry] = first.stdout.trim().split("\n");
  expect(secret).toMatch(/^[a-f0-9]{64}$/);
  expect(entry).toBe("123:" + createHash("sha256").update(secret!).digest("hex"));
  expect(run().stdout.split("\n")[0]).not.toBe(secret);
});

test("rejects an invalid HubSpot user ID without issuing a key", () => {
  const result = runScript("generate-inbox-key", tmpdir(), "001");
  expect(result.status).toBe(1);
  expect(result.stderr).toBe("Informe um ID de usuário HubSpot válido.\n");
  expect(result.stdout).toBe("");
});
