import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import { contactPropertyValues, syncZapspotContactProperties, zapspotProperties } from "../../src/adapters/hubspot/zapspot-contact-properties.js";

const message = (minute: number, direction: "inbound" | "outbound", content_type = "text") => ({
  direction, content_type, text_body: content_type === "text" ? "teste" : null,
  happened_at: new Date(Date.UTC(2026, 10, 29, 12, minute)),
});

describe("ZapSpot contact properties", () => {
  it("separates first outbound from first reply and preserves the start of an unanswered turn", () => {
    const values = contactPropertyValues([
      message(0, "outbound"), message(3, "inbound"), message(8, "outbound"),
      message(10, "inbound"), message(11, "inbound", "audio"),
    ], null, true);
    expect(values).toMatchObject({
      zapspot_first_outbound_at: message(0, "outbound").happened_at.toISOString(),
      zapspot_first_reply_minutes: "5",
      zapspot_waiting_since: message(10, "inbound").happened_at.toISOString(),
      zapspot_conversation_status: "waiting_for_team",
    });
    expect(values.zapspot_recent_messages?.split("\n").at(-1)).toContain("[Áudio]");
  });

  it("keeps the transcript opt-in and limits it to ten messages", () => {
    const messages = Array.from({ length: 11 }, (_, index) => message(index, "inbound"));
    expect(contactPropertyValues(messages, null, false)).not.toHaveProperty("zapspot_recent_messages");
    expect(contactPropertyValues(messages, null, true).zapspot_recent_messages?.split("\n")).toHaveLength(10);
    expect(zapspotProperties).toHaveLength(9);
  });
  it("writes changes after a simulated message and reply and skips equivalent datetime values", async () => {
    const messages = [message(0, "inbound")];
    const pool = { query: async (sql: string) => ({ rows: sql.includes("from messages") ? messages : [] }) } as unknown as Pool;
    let stored: Record<string, string> = {};
    const request = vi.fn(async (_url: string, options: RequestInit) => {
      if (options.method === "GET") return Response.json({ properties: stored });
      stored = { ...stored, ...JSON.parse(String(options.body)).properties };
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal("fetch", request);
    try {
      const input = { pool, tenantId: "tenant", contactId: "1", token: "fake", version: "2026-09", includeText: true };
      await syncZapspotContactProperties(input);
      expect(stored.zapspot_conversation_status).toBe("waiting_for_team");
      expect(stored.zapspot_waiting_since).toBe("2026-11-29T12:00:00.000Z");
      stored.zapspot_waiting_since = "2026-11-29T12:00:00Z";
      expect(await syncZapspotContactProperties(input)).toBe(0);

      messages.push(message(3, "outbound"));
      await syncZapspotContactProperties(input);
      expect(stored.zapspot_conversation_status).toBe("waiting_for_customer");
      expect(stored.zapspot_waiting_since).toBe("");
      expect(stored.zapspot_first_reply_minutes).toBe("3");
      expect(stored.zapspot_recent_messages?.split("\n")).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

});
