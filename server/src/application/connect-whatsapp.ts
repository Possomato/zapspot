import { randomInt } from "node:crypto";
import type { Pool } from "pg";
import type { MetaDirectSetup } from "../adapters/meta/meta-direct-setup.js";
import { decrypt, encrypt } from "../crypto/aes-gcm.js";
import { normalizeCrmPhone } from "../domain/phone.js";

export interface WhatsAppCredentials {
  token: string;
  pin?: string;
  wabaId: string;
  phoneNumberId: string;
  businessId: string;
}

export function createConnectWhatsApp(deps: {
  pool: Pool;
  appId: string;
  encryptionKey: string;
  meta: Pick<MetaDirectSetup, "verify" | "subscribeApp">;
  register: (phoneNumberId: string, pin: string, token: string) => Promise<void>;
}) {
  return async (portalId: string, input: WhatsAppCredentials): Promise<"connected" | "phone_in_use" | "number_already_connected" | "no_installation"> => {
    const db = await deps.pool.connect();
    const acquiredLocks: string[] = [];
    try {
      const { rows: [tenant] } = await db.query<{ id: string }>(
        `select t.id from tenants t join hubspot_oauth_tokens o on o.tenant_id = t.id
         where t.hubspot_portal_id = $1 and t.hubspot_app_id = $2 and t.status = 'active'`, [portalId, deps.appId],
      );
      if (!tenant) return "no_installation";

      // Hold both locks across the committed PIN reservation and the remote registration.
      for (const key of [`whatsapp-tenant:${tenant.id}`, `whatsapp-phone:${input.phoneNumberId}`]) {
        const lock = await db.query<{ locked: boolean }>(
          "select pg_try_advisory_lock(hashtextextended($1, 0)) as locked", [key],
        );
        if (!lock.rows[0]?.locked) throw new Error("WhatsApp registration is already in progress");
        acquiredLocks.push(key);
      }
      const { rows: [current] } = await db.query<{
        tenant_id: string; waba_id: string; business_id: string; two_step_pin_enc: string | null; registration_pending: boolean;
      }>(
        `select tenant_id, waba_id, business_id, two_step_pin_enc, registration_pending
         from meta_waba_connections where phone_number_id = $1`, [input.phoneNumberId],
      );
      if (current && (current.tenant_id !== tenant.id || current.waba_id !== input.wabaId ||
          current.business_id !== input.businessId)) return "phone_in_use";

      if (!current) {
        const another = await db.query("select 1 from meta_waba_connections where tenant_id = $1 limit 1", [tenant.id]);
        if (another.rowCount) return "number_already_connected";
      }
      const { token } = input;
      const display = normalizeCrmPhone(await deps.meta.verify(input));
      if (!display) throw new Error("The Meta account does not include a valid phone number");

      const encryptedToken = encrypt(token, deps.encryptionKey);
      let pin: string | undefined;
      if (!current) {
        pin = input.pin ?? randomInt(0, 1_000_000).toString().padStart(6, "0");
        const reserve = await db.query(
          `insert into meta_waba_connections
             (tenant_id, waba_id, business_id, phone_number_id, display_phone_number, access_token_enc,
              two_step_pin_enc, status, registration_pending)
           values ($1, $2, $3, $4, $5, $6, $7, 'suspended', true)
           on conflict (phone_number_id) do nothing`,
          [tenant.id, input.wabaId, input.businessId, input.phoneNumberId, display, encryptedToken,
            encrypt(pin, deps.encryptionKey)],
        );
        if (!reserve.rowCount) return "phone_in_use";
      } else if (current.registration_pending) {
        if (!current.two_step_pin_enc) throw new Error("Pending registration is missing its PIN");
        pin = input.pin ?? decrypt(current.two_step_pin_enc, deps.encryptionKey);
        if (input.pin) {
          await db.query("update meta_waba_connections set two_step_pin_enc = $2 where phone_number_id = $1",
            [input.phoneNumberId, encrypt(pin, deps.encryptionKey)]);
        }
      }

      await deps.meta.subscribeApp(input.wabaId, token);
      if (pin) await deps.register(input.phoneNumberId, pin, token);
      const result = await db.query(
        `update meta_waba_connections w set display_phone_number = $3, access_token_enc = $4,
           status = 'active', registration_pending = false, updated_at = now()
         from tenants t
         where w.tenant_id = $1 and w.phone_number_id = $2 and t.id = w.tenant_id and t.status = 'active'`,
        [tenant.id, input.phoneNumberId, display, encryptedToken],
      );
      return result.rowCount ? "connected" : "no_installation";
    } catch {
      throw new Error("WhatsApp registration could not be completed");
    } finally {
      let releaseError = false;
      try {
        for (const key of acquiredLocks) {
          await db.query("select pg_advisory_unlock(hashtextextended($1, 0))", [key]);
        }
      } catch {
        releaseError = true;
      }
      db.release(releaseError);
    }
  };
}
