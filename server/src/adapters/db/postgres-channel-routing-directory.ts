import type { Pool } from "pg";
import type { ChannelRouting, ChannelRoutingDirectory } from "../../ports/channel-routing-directory.js";

const SELECT = `
  select
    ca.tenant_id as tenant_id,
    ca.id as channel_account_id,
    cc.hubspot_channel_id as hubspot_channel_id,
    ca.hubspot_channel_account_id as hubspot_channel_account_id,
    mwc.phone_number_id as phone_number_id,
    case when ca.delivery_identifier_type = 'HS_PHONE_NUMBER'
      then ca.delivery_identifier_value end as hubspot_delivery_phone
  from channel_accounts ca
  join custom_channels cc on cc.id = ca.custom_channel_id
  join meta_waba_connections mwc on mwc.id = ca.meta_waba_connection_id and mwc.tenant_id = ca.tenant_id
    and mwc.status = 'active'
  join tenants t on t.id = ca.tenant_id and t.status = 'active'
`;

interface Row {
  tenant_id: string;
  channel_account_id: string;
  hubspot_channel_id: string;
  hubspot_channel_account_id: string;
  phone_number_id: string;
  hubspot_delivery_phone: string | null;
}

function toRouting(row: Row): ChannelRouting {
  return {
    tenantId: row.tenant_id,
    channelAccountId: row.channel_account_id,
    hubspotChannelId: row.hubspot_channel_id,
    hubspotChannelAccountId: row.hubspot_channel_account_id,
    phoneNumberId: row.phone_number_id,
    hubspotDeliveryPhone: row.hubspot_delivery_phone ?? undefined,
  };
}

export class PostgresChannelRoutingDirectory implements ChannelRoutingDirectory {
  constructor(
    private readonly pool: Pool,
    private readonly billingAllowed?: (tenantId: string) => Promise<boolean>,
  ) {}

  private async entitledRouting(row: Row | undefined): Promise<ChannelRouting | null> {
    if (!row || (this.billingAllowed && !await this.billingAllowed(row.tenant_id))) return null;
    return toRouting(row);
  }

  async findByPhoneNumberId(phoneNumberId: string): Promise<ChannelRouting | null> {
    const result = await this.pool.query<Row>(`${SELECT} where mwc.phone_number_id = $1`, [phoneNumberId]);
    return this.entitledRouting(result.rows[0]);
  }

  async findByHubSpotChannelAccountId(hubspotChannelAccountId: string, tenantId?: string): Promise<ChannelRouting | null> {
    const result = await this.pool.query<Row>(
      `${SELECT} where ca.hubspot_channel_account_id = $1 and ($2::uuid is null or ca.tenant_id = $2) limit 2`,
      [hubspotChannelAccountId, tenantId ?? null],
    );
    return result.rows.length === 1 ? this.entitledRouting(result.rows[0]) : null;
  }
}
