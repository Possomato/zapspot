import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyMetaSignature } from "../../src/security/verify-meta-signature.js";

const APP_SECRET = "test-app-secret";

function signatureFor(body: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

describe("verifyMetaSignature", () => {
  it("accepts a signature computed with the correct app secret", () => {
    const body = JSON.stringify({ object: "whatsapp_business_account" });
    const header = signatureFor(body, APP_SECRET);

    expect(verifyMetaSignature(Buffer.from(body), header, APP_SECRET)).toBe(true);
  });

  it("rejects a signature computed with a different secret", () => {
    const body = JSON.stringify({ object: "whatsapp_business_account" });
    const header = signatureFor(body, "wrong-secret");

    expect(verifyMetaSignature(Buffer.from(body), header, APP_SECRET)).toBe(false);
  });

  it("rejects when the body was tampered with after signing", () => {
    const originalBody = JSON.stringify({ amount: 10 });
    const header = signatureFor(originalBody, APP_SECRET);
    const tamperedBody = JSON.stringify({ amount: 999 });

    expect(verifyMetaSignature(Buffer.from(tamperedBody), header, APP_SECRET)).toBe(false);
  });

  it("rejects when the header is missing", () => {
    expect(verifyMetaSignature(Buffer.from("{}"), undefined, APP_SECRET)).toBe(false);
  });

  it("rejects when the header has no sha256= prefix", () => {
    expect(verifyMetaSignature(Buffer.from("{}"), "deadbeef", APP_SECRET)).toBe(false);
  });
});
