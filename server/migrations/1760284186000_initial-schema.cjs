/* eslint-disable camelcase */

exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    create extension if not exists pgcrypto;

    create table tenants (
      id uuid primary key default gen_random_uuid(),
      hubspot_portal_id bigint not null unique,
      hubspot_app_id bigint not null,
      status text not null default 'active' check (status in ('active', 'suspended')),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );

    create table hubspot_oauth_tokens (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null unique references tenants(id) on delete cascade,
      access_token_enc text not null,
      refresh_token_enc text not null,
      expires_at timestamptz not null,
      scopes text[] not null default '{}',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );

    create table meta_waba_connections (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      waba_id text not null,
      business_id text not null,
      phone_number_id text not null,
      display_phone_number text not null,
      access_token_enc text not null,
      status text not null default 'active' check (status in ('active', 'suspended')),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );

    -- Um telefone da Meta só pode apontar para uma conexão/tenant por vez. Também é a chave
    -- usada pela rota do webhook da Meta para resolver o tenant a partir de metadata.phone_number_id.
    create unique index meta_waba_connections_phone_number_id_uq
      on meta_waba_connections (phone_number_id);

    -- Canal global: a HubSpot registra UM custom channel por app (não por tenant/portal).
    -- Quem é por tenant é o channel account (uma conta conectada por portal instalado).
    create table custom_channels (
      id uuid primary key default gen_random_uuid(),
      hubspot_channel_id text not null unique,
      webhook_url text not null,
      capabilities_json jsonb not null default '{}',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );

    create table channel_accounts (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      custom_channel_id uuid not null references custom_channels(id) on delete cascade,
      hubspot_channel_account_id text not null,
      hubspot_inbox_id text not null,
      meta_waba_connection_id uuid not null references meta_waba_connections(id) on delete restrict,
      delivery_identifier_type text not null check (delivery_identifier_type in ('HS_PHONE_NUMBER', 'CHANNEL_SPECIFIC_OPAQUE_ID')),
      delivery_identifier_value text not null,
      created_at timestamptz not null default now()
    );

    create table contacts_map (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      hubspot_contact_id text not null,
      phone_e164 text,
      wa_bsuid text,
      opt_in boolean not null default false,
      opt_in_updated_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );

    create unique index contacts_map_tenant_phone_uq
      on contacts_map (tenant_id, phone_e164) where phone_e164 is not null;
    create unique index contacts_map_tenant_bsuid_uq
      on contacts_map (tenant_id, wa_bsuid) where wa_bsuid is not null;

    -- Estado de janela/thread por conversa (channel_account, contact), fora de contacts_map
    -- porque é estado por canal, não do contato em si (o mesmo contato pode ter conversas em
    -- mais de um channel_account no futuro). threadingModel escolhido: DELIVERY_IDENTIFIER
    -- (ver docs/architecture.md) — por isso hubspot_conversation_thread_id é só o id interno
    -- que a HubSpot retorna para exibição/correlação, nunca algo que nós geramos ou enviamos
    -- como integrationThreadId (que deve ir null nesse modelo).
    create table conversations (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      channel_account_id uuid not null references channel_accounts(id) on delete cascade,
      contact_id uuid not null references contacts_map(id) on delete cascade,
      hubspot_conversation_thread_id text,
      last_inbound_at timestamptz,
      window_open_until timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );

    create unique index conversations_channel_account_contact_uq
      on conversations (channel_account_id, contact_id);

    create table messages (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      channel_account_id uuid not null references channel_accounts(id) on delete restrict,
      contact_id uuid not null references contacts_map(id) on delete restrict,
      direction text not null check (direction in ('inbound', 'outbound')),
      status text not null default 'queued' check (status in ('queued', 'sent', 'delivered', 'read', 'played', 'failed')),
      wamid text,
      hubspot_message_id text,
      integration_idempotency_id text not null,
      integration_thread_id text,
      in_reply_to_wamid text,
      content_type text not null check (content_type in ('text', 'image', 'document', 'video', 'audio', 'template', 'interactive', 'unsupported')),
      text_body text,
      template_name text,
      template_language text,
      error_json jsonb,
      created_at timestamptz not null default now(),
      sent_at timestamptz,
      delivered_at timestamptz,
      read_at timestamptz,
      played_at timestamptz,
      failed_at timestamptz
    );

    create unique index messages_tenant_wamid_uq
      on messages (tenant_id, wamid) where wamid is not null;
    create unique index messages_channel_account_idempotency_uq
      on messages (channel_account_id, integration_idempotency_id);

    comment on column messages.status is
      'queued|sent|delivered|read|played|failed. Same value, different meaning depending on '
      '"direction": for an INBOUND message, "delivered" means we published it into the '
      'HubSpot inbox (there is no WhatsApp delivery receipt for a message WE received). For '
      'an OUTBOUND message, "sent" means the Cloud API accepted the send request; '
      '"delivered"/"read"/"played" mean Meta confirmed delivery/read/playback to the end '
      'customer, reported via the statuses webhook (item_type=status in '
      'webhook_events_meta) — not set by any worker yet in this phase, reserved for when '
      'that reflection is implemented.';

    create table message_attachments (
      id uuid primary key default gen_random_uuid(),
      message_id uuid not null references messages(id) on delete cascade,
      kind text not null check (kind in ('image', 'document', 'video', 'audio', 'sticker')),
      mime_type text not null,
      meta_media_id text,
      hubspot_file_id text,
      size_bytes bigint,
      duration_ms integer,
      transcoded boolean not null default false,
      created_at timestamptz not null default now()
    );

    -- Uma linha por ITEM do payload da Meta (uma entry pode ter várias changes, e cada
    -- change pode ter várias messages/statuses — ver docs/architecture.md item d/5).
    -- item_type distingue mensagem recebida de atualização de status. message_status só é
    -- preenchido para item_type = 'status' (sent/delivered/read/played/failed) — não confundir
    -- com a coluna "status" abaixo, que é o status de PROCESSAMENTO do nosso pipeline
    -- (pending/processed/error).
    create table webhook_events_meta (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid references tenants(id) on delete set null,
      item_type text not null check (item_type in ('message', 'status')),
      wamid text not null,
      message_status text check (message_status in ('sent', 'delivered', 'read', 'played', 'failed')),
      raw_payload jsonb not null,
      signature_valid boolean not null,
      received_at timestamptz not null default now(),
      processed_at timestamptz,
      status text not null default 'pending' check (status in ('pending', 'processed', 'error')),
      error text
    );

    create unique index webhook_events_meta_message_wamid_uq
      on webhook_events_meta (wamid) where item_type = 'message';
    create unique index webhook_events_meta_status_wamid_status_uq
      on webhook_events_meta (wamid, message_status) where item_type = 'status';
    create index webhook_events_meta_status_received_at_idx
      on webhook_events_meta (status, received_at);

    -- Uma linha por evento recebido no webhookUrl do custom channel. message_id é o id da
    -- mensagem dentro do payload (payload.message.id para OUTGOING_CHANNEL_MESSAGE_CREATED);
    -- é null para eventos CHANNEL_ACCOUNT_* (que não têm mensagem). signature_valid é
    -- nullable: null significa "não verificado" (HUBSPOT_CHANNEL_SIGNATURE_VALIDATION_ENABLED
    -- estava desligada no momento em que o evento chegou), não "inválido".
    create table webhook_events_hubspot (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      event_type text not null,
      event_id text,
      message_id text,
      raw_payload jsonb not null,
      signature_valid boolean,
      received_at timestamptz not null default now(),
      processed_at timestamptz,
      status text not null default 'pending' check (status in ('pending', 'processed', 'error')),
      error text
    );

    create unique index webhook_events_hubspot_message_id_uq
      on webhook_events_hubspot (message_id) where message_id is not null;
    create index webhook_events_hubspot_status_received_at_idx
      on webhook_events_hubspot (status, received_at);

    create table templates (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      meta_template_name text not null,
      language text not null,
      category text,
      status text,
      components_json jsonb,
      last_synced_at timestamptz,
      created_at timestamptz not null default now()
    );

    create table workflow_action_callbacks (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      callback_id text not null unique,
      contact_id uuid not null references contacts_map(id) on delete restrict,
      status text not null default 'pending' check (status in ('pending', 'completed', 'expired')),
      expires_at timestamptz not null,
      created_at timestamptz not null default now(),
      completed_at timestamptz,
      result_json jsonb
    );
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    drop table if exists workflow_action_callbacks;
    drop table if exists templates;
    drop table if exists webhook_events_hubspot;
    drop table if exists webhook_events_meta;
    drop table if exists message_attachments;
    drop table if exists messages;
    drop table if exists conversations;
    drop table if exists contacts_map;
    drop table if exists channel_accounts;
    drop table if exists custom_channels;
    drop table if exists meta_waba_connections;
    drop table if exists hubspot_oauth_tokens;
    drop table if exists tenants;
  `);
};
