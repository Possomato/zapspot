import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decrypt, encrypt } from "../../src/crypto/aes-gcm.js";

const KEY = randomBytes(32).toString("base64");

describe("aes-gcm", () => {
  it("round-trips a plaintext value", () => {
    const plaintext = "super-secret-oauth-token";
    const ciphertext = encrypt(plaintext, KEY);

    expect(ciphertext).not.toContain(plaintext);
    expect(decrypt(ciphertext, KEY)).toBe(plaintext);
  });

  it("produces a different ciphertext each time (random IV)", () => {
    const plaintext = "same-plaintext";
    expect(encrypt(plaintext, KEY)).not.toBe(encrypt(plaintext, KEY));
  });

  it("fails to decrypt with the wrong key", () => {
    const ciphertext = encrypt("some-token", KEY);
    const wrongKey = randomBytes(32).toString("base64");
    expect(() => decrypt(ciphertext, wrongKey)).toThrow();
  });

  it("rejects keys that are not 32 bytes", () => {
    expect(() => encrypt("x", Buffer.from("too-short").toString("base64"))).toThrow();
  });
});
