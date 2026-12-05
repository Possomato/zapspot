import { randomInt } from "node:crypto";
import { Pool } from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createConnectWhatsApp } from "../../src/application/connect-whatsapp.js";
import { decrypt } from "../../src/crypto/aes-gcm.js";

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("Embedded Signup persistence", () => {
  const pool = new Pool({ connectionString: databaseUrl });
  const encryptionKey = Buffer.alloc(32).toString("base64");
  afterAll(() => pool.end());

  it("stores encrypted credentials, safely reconnects and rejects another tenant before calling Meta", async () => {
    const { rows } = await pool.query<{ id: string; hubspot_portal_id: string }>(
      `insert into tenants (hubspot_app_id, hubspot_portal_id) values (1, $1), (1, $2)
       returning id, hubspot_portal_id`,
      [randomInt(1_000_000_000_000, 1_500_000_000_000), randomInt(1_500_000_000_000, 2_000_000_000_000)],
    );
    const [first, second] = rows;
    const signup = { exchangeCode: vi.fn().mockResolvedValue("fixture-token"),
      findPhone: vi.fn().mockResolvedValue("+1 650 555 1234"), subscribeApp: vi.fn() };
    const register = vi.fn();
    const connect = createConnectWhatsApp({ pool, appId: "1", encryptionKey, signup, register });
    const input = { code: "fixture-code", wabaId: "10", businessId: "11",
      phoneNumberId: String(randomInt(2_000_000_000_000, 3_000_000_000_000)) };
    try {
      await pool.query(
        `insert into hubspot_oauth_tokens (tenant_id, access_token_enc, refresh_token_enc, expires_at)
         select id, 'fixture', 'fixture', now() from tenants where id = any($1::uuid[])`, [rows.map(row => row.id)],
      );
      register.mockRejectedValueOnce(new Error("some untrusted upstream error"));
      await expect(connect(first!.hubspot_portal_id, input)).rejects.toThrow(/^WhatsApp registration could not be completed$/);
      const saved = () => pool.query("select * from meta_waba_connections where phone_number_id = $1", [input.phoneNumberId]);
      const [pending] = (await saved()).rows;
      expect(pending).toMatchObject({ status: "suspended", registration_pending: true });
      const pinned = decrypt(pending.two_step_pin_enc, encryptionKey);

      await expect(connect(first!.hubspot_portal_id, input)).resolves.toBe("connected");
      const [row] = (await saved()).rows;
      expect(row).toMatchObject({ tenant_id: first!.id, status: "active", registration_pending: false });
      expect(row.display_phone_number).toBe("+16505551234");
      expect(row.access_token_enc).not.toBe("fixture-token");
      expect(decrypt(row.access_token_enc, encryptionKey)).toBe("fixture-token");
      const pin = decrypt(row.two_step_pin_enc, encryptionKey);
      expect(pin).toMatch(/^\d{6}$/);
      expect(pin).toBe(pinned);
      expect(register).toHaveBeenLastCalledWith(input.phoneNumberId, pin, "fixture-token");

      signup.exchangeCode.mockResolvedValueOnce("new-fixture-token");
      await expect(connect(first!.hubspot_portal_id, input)).resolves.toBe("connected");
      expect(register).toHaveBeenCalledTimes(2);
      const [reconnected] = (await saved()).rows;
      expect(reconnected.two_step_pin_enc).toBe(row.two_step_pin_enc);
      expect(decrypt(reconnected.access_token_enc, encryptionKey)).toBe("new-fixture-token");
      await expect(connect(second!.hubspot_portal_id, input)).resolves.toBe("phone_in_use");
      await expect(connect(first!.hubspot_portal_id, { ...input, phoneNumberId: input.phoneNumberId + "2" }))
        .resolves.toBe("number_already_connected");
      expect(signup.exchangeCode).toHaveBeenCalledTimes(3);
    } finally {
      await pool.query("delete from tenants where id = any($1::uuid[])", [rows.map(row => row.id)]);
    }
  });
});
