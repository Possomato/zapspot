import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { waitForOAuthCallback } from "../../scripts/smoke/shared/oauth-callback-server.js";

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address && typeof address === "object") {
        const port = address.port;
        probe.close(() => resolve(port));
      } else {
        probe.close(() => reject(new Error("could not determine a free port")));
      }
    });
  });
}

describe("waitForOAuthCallback", () => {
  it("resolves with the code when the browser redirect includes ?code=", async () => {
    const port = await getFreePort();
    const resultPromise = waitForOAuthCallback({ port, timeoutMs: 2000 });

    await fetch(`http://127.0.0.1:${port}/oauth/callback?code=abc123`);

    await expect(resultPromise).resolves.toEqual({ code: "abc123" });
  });

  it("rejects with HubSpot's error_description when the redirect includes ?error=", async () => {
    const port = await getFreePort();
    const resultPromise = waitForOAuthCallback({ port, timeoutMs: 2000 });
    const assertion = expect(resultPromise).rejects.toThrow(/User denied access/);

    await fetch(`http://127.0.0.1:${port}/oauth/callback?error=access_denied&error_description=${encodeURIComponent("User denied access")}`);

    await assertion;
  });

  it("rejects after the timeout if no callback ever arrives", async () => {
    const port = await getFreePort();

    await expect(waitForOAuthCallback({ port, timeoutMs: 50 })).rejects.toThrow(/Timed out/);
  });

  it("rejects clearly when the port is already in use", async () => {
    const port = await getFreePort();
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(port, "127.0.0.1", resolve));

    await expect(waitForOAuthCallback({ port, timeoutMs: 2000 })).rejects.toThrow(/already in use/);

    await new Promise<void>((resolve) => blocker.close(() => resolve()));
  });
});
