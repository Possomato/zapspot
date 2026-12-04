import { pino } from "pino";

export function createLogger(level: string) {
  return pino({
    level,
    redact: {
      paths: [
        "*.token",
        "*.accessToken",
        "*.refreshToken",
        "*.secret",
        "*.appSecret",
        "*.signature",
        "*.password",
        "req.headers.authorization",
        "req.headers[\"x-hub-signature-256\"]",
        "req.headers[\"x-hubspot-signature-v3\"]",
      ],
      censor: "[REDACTED]",
    },
  });
}
