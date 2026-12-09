import { createServer, type Server } from "node:http";

export interface OAuthCallbackResult {
  code: string;
}

export interface WaitForOAuthCallbackOptions {
  port: number;
  expectedState?: string;
  onReady?: () => void;
  /** Defaults to "/oauth/callback". */
  path?: string;
  /** Defaults to 5 minutes. */
  timeoutMs?: number;
}

const DEFAULT_PATH = "/oauth/callback";
const DEFAULT_TIMEOUT_MS = 5 * 60_000;

/**
 * Starts a throwaway HTTP server that waits for the single browser redirect HubSpot sends
 * after a manual app install (`?code=...` on success, `?error=...` on denial/failure), then
 * closes itself. Never logs the code or any token.
 */
export function waitForOAuthCallback(options: WaitForOAuthCallbackOptions): Promise<OAuthCallbackResult> {
  const path = options.path ?? DEFAULT_PATH;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    let settled = false;
    let timeout: NodeJS.Timeout;

    const server: Server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${options.port}`);
      if (url.pathname !== path) {
        res.writeHead(404).end();
        return;
      }

      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      if (options.expectedState && url.searchParams.get("state") !== options.expectedState) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("Invalid OAuth state");
        return;
      }
      const error = url.searchParams.get("error");
      if (error) {
        const description = url.searchParams.get("error_description") ?? error;
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(
          `<html><body>Falhou: ${escapeHtml(description)}. Pode fechar.</body></html>`,
        );
        settle(() => reject(new Error(`HubSpot authorize callback returned an error: ${description}`)));
        return;
      }

      const code = url.searchParams.get("code");
      if (!code) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" }).end(
          "<html><body>Faltou o parâmetro code. Pode fechar.</body></html>",
        );
        return;
      }

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end("<html><body>Autorização recebida. Confira o resultado no terminal.</body></html>");
      settle(() => resolve({ code }));
    });

    function settle(action: () => void): void {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      server.close();
      action();
    }

    server.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        settle(() => reject(new Error(`Port ${options.port} is already in use — stop whatever is listening on it and try again.`)));
      } else {
        settle(() => reject(err));
      }
    });

    timeout = setTimeout(() => {
      settle(() => reject(new Error(`Timed out after ${timeoutMs}ms waiting for the OAuth callback on port ${options.port}.`)));
    }, timeoutMs);

    server.listen(options.port, "127.0.0.1", options.onReady);
  });
}

function escapeHtml(value: string): string {
  const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return value.replace(/[&<>"']/g, (char) => entities[char] ?? char);
}
