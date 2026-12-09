import type { Pool, PoolClient } from "pg";
import type { HubSpotChannelAdmin } from "../adapters/hubspot/hubspot-channel-admin.js";
import type { RealHubSpotClient } from "../adapters/hubspot/real-hubspot-client.js";
import { normalizeCrmPhone } from "../domain/phone.js";

export function createInboxConnection(deps: {
  pool: Pool;
  appId: string;
  token: (tenantId: string) => Promise<string>;
  hubSpot: Pick<RealHubSpotClient, "listInboxes" | "findExistingChannelAccount">;
  admin: Pick<HubSpotChannelAdmin, "connectChannelAccount">;
}) {
  async function target(db: Pool | PoolClient, portalId: string, connectionId?: string) {
    const { rows: [connection] } = await db.query<{
      id: string; tenant_id: string; display_phone_number: string; inbox_id: string | null;
    }>(
      `select w.id, t.id as tenant_id, w.display_phone_number,
              (select ca.hubspot_inbox_id from channel_accounts ca
               where ca.tenant_id = t.id and ca.meta_waba_connection_id = w.id
               order by ca.created_at limit 1) as inbox_id
       from tenants t join meta_waba_connections w on w.tenant_id = t.id and w.status = 'active'
       where t.hubspot_portal_id = $1 and t.hubspot_app_id = $2 and t.status = 'active'
         and ($3::uuid is null or w.id = $3)
       order by w.created_at desc, w.id limit 1`, [portalId, deps.appId, connectionId ?? null],
    );
    return connection;
  }

  return {
    async options(portalId: string) {
      const connection = await target(deps.pool, portalId);
      if (!connection) return null;
      const inboxes = connection.inbox_id ? [] : await deps.hubSpot.listInboxes(connection.tenant_id);
      return { connectionId: connection.id, connected: Boolean(connection.inbox_id), inboxes };
    },
    async connect(portalId: string, connectionId: string, inboxId: string) {
      const beforeLock = await target(deps.pool, portalId, connectionId);
      if (!beforeLock) return "no_whatsapp";
      if (beforeLock.inbox_id) return beforeLock.inbox_id === inboxId ? "connected" : "other_inbox";
      // OAuth refresh can acquire its own connection, so resolve it before taking the lock.
      const token = await deps.token(beforeLock.tenant_id);
      const db = await deps.pool.connect();
      try {
        await db.query("begin");
        const lock = await db.query<{ locked: boolean }>(
          "select pg_try_advisory_xact_lock(hashtextextended($1, 0)) as locked", [`hubspot-inbox:${connectionId}`],
        );
        if (!lock.rows[0]?.locked) throw new Error("Inbox setup is already in progress");
        const connection = await target(db, portalId, connectionId);
        if (!connection) return "no_whatsapp";
        if (connection.inbox_id) return connection.inbox_id === inboxId ? "connected" : "other_inbox";

        const phone = normalizeCrmPhone(connection.display_phone_number);
        if (!phone) throw new Error("WhatsApp connection has no valid delivery phone");
        const channel = await db.query<{ id: string; hubspot_channel_id: string }>(
          "select id, hubspot_channel_id from custom_channels limit 2",
        );
        if (channel.rowCount !== 1) throw new Error("ZapSpot requires one registered custom channel");
        const channelRow = channel.rows[0]!;
        const inboxes = await deps.hubSpot.listInboxes(connection.tenant_id, token);
        if (!inboxes.some(inbox => inbox.id === inboxId)) return "invalid_inbox";

        const existing = await deps.hubSpot.findExistingChannelAccount(connection.tenant_id, channelRow.hubspot_channel_id, phone, token);
        if (existing && existing.inboxId !== inboxId) return "other_inbox";
        const account = existing?.id ?? (await deps.admin.connectChannelAccount(channelRow.hubspot_channel_id, {
          tenantId: connection.tenant_id, inboxId, name: `WhatsApp ${phone}`,
          deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: phone },
        }, token)).channelAccountId;

        await db.query(
          `insert into channel_accounts
             (tenant_id, custom_channel_id, hubspot_channel_account_id, hubspot_inbox_id, meta_waba_connection_id,
              delivery_identifier_type, delivery_identifier_value)
           values ($1, $2, $3, $4, $5, 'HS_PHONE_NUMBER', $6)`,
          [connection.tenant_id, channelRow.id, account, inboxId, connection.id, phone],
        );
        await db.query("commit");
        return "connected";
      } finally {
        try {
          await db.query("rollback");
          db.release();
        } catch {
          db.release(true);
        }
      }
    },
  };
}
