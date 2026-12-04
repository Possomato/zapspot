import { describe, expect, it } from "vitest";
import { FakeMetaClient } from "../../src/adapters/meta/fake-meta-client.js";

describe("FakeMetaClient", () => {
  it("records sent messages and returns a fake wamid", async () => {
    const client = new FakeMetaClient();

    const result = await client.sendTextMessage({
      phoneNumberId: "106540352242922",
      to: "16505551234",
      body: "Hello!",
    });

    expect(result.wamid).toMatch(/^wamid\.fake-/);
    expect(client.sentMessages).toHaveLength(1);
    expect(client.sentMessages[0]?.body).toBe("Hello!");
  });
});
