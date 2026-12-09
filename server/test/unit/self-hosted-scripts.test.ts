import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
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
    expect(auth.redirectUrls).toEqual([
      origin + "/oauth/callback", "http://localhost:3104/oauth/callback",
      "http://localhost:3000/oauth/callback", "http://localhost:3103/oauth/callback",
    ]);
    expect(permittedUrls).toEqual({
      fetch: ["https://api.hubapi.com", origin], iframe: [origin], img: [origin],
    });
    expect(support).toMatchObject({
      documentationUrl: "https://github.com/Possomato/zapspot/blob/main/guia-agents.md",
      supportUrl: "https://github.com/Possomato/zapspot/issues",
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
