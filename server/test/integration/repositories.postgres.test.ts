import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PostgresChannelRoutingDirectory } from "../../src/adapters/db/postgres-channel-routing-directory.js";
import { PostgresContactRepository } from "../../src/adapters/db/postgres-contact-repository.js";
import { PostgresConversationRepository } from "../../src/adapters/db/postgres-conversation-repository.js";
import { PostgresMessageRepository } from "../../src/adapters/db/postgres-message-repository.js";
import { PostgresContactCardHistory } from "../../src/adapters/db/postgres-contact-card-history.js";
import { PostgresContactCardReplies } from "../../src/adapters/db/postgres-contact-card-replies.js";
import { PostgresInboundMediaStore } from "../../src/adapters/db/postgres-inbound-media-store.js";
import { PostgresCardMedia } from "../../src/adapters/db/postgres-card-media.js";
import { HubSpotOutboundMirror } from "../../src/workers/hubspot-outbound-mirror.js";
import { PostgresTenantSetup } from "../../src/adapters/db/postgres-tenant-setup.js";
import { createInboxConnection } from "../../src/application/connect-channel-account.js";
import type PgBoss from "pg-boss";

/**
 * Same rationale as webhook-event-store.postgres.test.ts: the joins and upsert-with-RETURNING
 * trick here are exactly the kind of SQL that looks right and silently isn't. Skipped (not
 * failed) without TEST_DATABASE_URL — see that file for how to run it.
 */
const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("Postgres repositories (real Postgres)", () => {
  const pool = new Pool({ connectionString: databaseUrl });
  const channelRouting = new PostgresChannelRoutingDirectory(pool);
  const contacts = new PostgresContactRepository(pool);
  const conversations = new PostgresConversationRepository(pool);
  const messages = new PostgresMessageRepository(pool);

  let tenantId: string;
  let channelAccountId: string;
  let customChannelId: string;
  const hubspotChannelAccountId = `account-${randomUUID()}`;
  const phoneNumberId = BigInt(`0x${randomUUID().replaceAll("-", "").slice(0, 15)}`).toString();

  beforeAll(async () => {
    const tenant = await pool.query<{ id: string }>(
      `insert into tenants (hubspot_portal_id, hubspot_app_id) values ($1, 1) returning id`,
      [Math.floor(Math.random() * 1_000_000_000)],
    );
    tenantId = tenant.rows[0]!.id;

    const waba = await pool.query<{ id: string }>(
      `insert into meta_waba_connections
         (tenant_id, waba_id, business_id, phone_number_id, display_phone_number, access_token_enc)
       values ($1, 'waba-1', 'biz-1', $2, '+15550783881', 'enc')
       returning id`,
      [tenantId, phoneNumberId],
    );

    // custom_channels is global (no tenant_id, see docs/architecture.md), so it isn't cleaned
    // up by deleting the tenant — afterAll below deletes it explicitly by id.
    const channel = await pool.query<{ id: string }>(
      `insert into custom_channels (hubspot_channel_id, webhook_url) values ($1, 'https://example.com') returning id`,
      [`channel-${randomUUID()}`],
    );
    customChannelId = channel.rows[0]!.id;

    const channelAccount = await pool.query<{ id: string }>(
      `insert into channel_accounts
         (tenant_id, custom_channel_id, hubspot_channel_account_id, hubspot_inbox_id,
          meta_waba_connection_id, delivery_identifier_type, delivery_identifier_value)
       values ($1, $2, $3, 'inbox-1', $4, 'HS_PHONE_NUMBER', '+15550783881')
       returning id`,
      [tenantId, customChannelId, hubspotChannelAccountId, waba.rows[0]!.id],
    );
    channelAccountId = channelAccount.rows[0]!.id;
  });

  afterAll(async () => {
    // tenants cascades into channel_accounts/messages/etc; custom_channels has no tenant_id
    // (it's global) and must be deleted separately, after channel_accounts is gone.
    await pool.query(`delete from tenants where id = $1`, [tenantId]);
    await pool.query(`delete from custom_channels where id = $1`, [customChannelId]);
    await pool.end();
  });

  it("validates the selected Inbox and recovers an existing HubSpot channel account", async () => {
    const { rows: [tenant] } = await pool.query<{ hubspot_portal_id: string }>(
      "select hubspot_portal_id from tenants where id = $1", [tenantId],
    );
    const { rows: [connection] } = await pool.query<{ id: string }>(
      `insert into meta_waba_connections
         (tenant_id, waba_id, business_id, phone_number_id, display_phone_number, access_token_enc)
       values ($1, 'waba-two', 'biz-two', $2, '+15550101234', 'fixture') returning id`,
      [tenantId, `${phoneNumberId}1`],
    );
    const listInboxes = vi.fn().mockResolvedValue([{ id: "123", name: "Comercial" }]);
    const findExistingChannelAccount = vi.fn().mockResolvedValue({ id: "remote-account", inboxId: "123" })
      .mockResolvedValueOnce(undefined);
    const connectChannelAccount = vi.fn().mockResolvedValue({ channelAccountId: "remote-account" });
    const service = createInboxConnection({ pool, appId: "1", token: async () => "fixture-token", hubSpot: { listInboxes, findExistingChannelAccount },
      admin: { connectChannelAccount } });
    try {
      expect(await service.options(tenant!.hubspot_portal_id)).toMatchObject({
        connectionId: connection!.id, connected: false, inboxes: [{ id: "123", name: "Comercial" }],
      });
      await expect(service.connect("0", connection!.id, "123")).resolves.toBe("no_whatsapp");
      await expect(service.connect(tenant!.hubspot_portal_id, connection!.id, "777")).resolves.toBe("invalid_inbox");
      expect(findExistingChannelAccount).not.toHaveBeenCalled();
      await expect(service.connect(tenant!.hubspot_portal_id, connection!.id, "123")).resolves.toBe("connected");
      await expect(service.connect(tenant!.hubspot_portal_id, connection!.id, "123")).resolves.toBe("connected");
      expect(findExistingChannelAccount).toHaveBeenCalledTimes(1);
      expect(connectChannelAccount).toHaveBeenCalledWith(expect.any(String), {
        tenantId, inboxId: "123", name: "WhatsApp +15550101234",
        deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+15550101234" },
      }, "fixture-token");
      await pool.query("delete from channel_accounts where meta_waba_connection_id = $1", [connection!.id]);
      await expect(service.connect(tenant!.hubspot_portal_id, connection!.id, "123")).resolves.toBe("connected");
      expect(connectChannelAccount).toHaveBeenCalledTimes(1);
      const { rows } = await pool.query(
        "select hubspot_channel_account_id, hubspot_inbox_id from channel_accounts where meta_waba_connection_id = $1",
        [connection!.id],
      );
      expect(rows).toEqual([{ hubspot_channel_account_id: "remote-account", hubspot_inbox_id: "123" }]);
    } finally {
      await pool.query("delete from channel_accounts where meta_waba_connection_id = $1", [connection!.id]);
      await pool.query("delete from meta_waba_connections where id = $1", [connection!.id]);
    }
  });

  it("persists setup progress and isolates the pilot media folder", async () => {
    const setup = new PostgresTenantSetup(pool, "1");
    const { rows: [tenant] } = await pool.query<{ hubspot_portal_id: string }>(
      "select hubspot_portal_id from tenants where id = $1", [tenantId],
    );
    await pool.query(
      `insert into hubspot_oauth_tokens (tenant_id, access_token_enc, refresh_token_enc, expires_at, scopes)
       values ($1, 'fixture', 'fixture', now(), array['files.write'])`, [tenantId],
    );
    try {
      expect(await setup.get(tenantId)).toEqual({ propertiesReady: false, folderId: null, filesAllowed: false });
      expect(await setup.mirrorFolder(tenantId, tenant!.hubspot_portal_id, "123")).toBe("123");
      expect(await setup.mirrorFolder(tenantId, "", "123")).toBeUndefined();

      await pool.query("update hubspot_oauth_tokens set scopes = array['files.read', 'files.write'] where tenant_id = $1",
        [tenantId]);
      await setup.recordError(tenantId, "files provisioning failed");
      await setup.markProperties(tenantId);
      await setup.recordFolder(tenantId, "321");
      await setup.clearError(tenantId);
      expect(await setup.get(tenantId)).toEqual({ propertiesReady: true, folderId: "321", filesAllowed: true });
      expect(await setup.mirrorFolder(tenantId, tenant!.hubspot_portal_id, "123")).toBe("321");
      const { rows } = await pool.query("select last_error from tenant_setup where tenant_id = $1", [tenantId]);
      expect(rows).toEqual([{ last_error: null }]);
    } finally {
      await pool.query("delete from tenant_setup where tenant_id = $1", [tenantId]);
      await pool.query("delete from hubspot_oauth_tokens where tenant_id = $1", [tenantId]);
    }
  });

  it("resolves channel routing by phone_number_id and by hubspot_channel_account_id", async () => {
    const byPhone = await channelRouting.findByPhoneNumberId(phoneNumberId);
    expect(byPhone?.channelAccountId).toBe(channelAccountId);
    expect(byPhone?.tenantId).toBe(tenantId);
    expect(byPhone?.hubspotDeliveryPhone).toBe("+15550783881");

    const byAccount = await channelRouting.findByHubSpotChannelAccountId(hubspotChannelAccountId);
    expect(byAccount?.phoneNumberId).toBe(phoneNumberId);

    expect(await channelRouting.findByPhoneNumberId("does-not-exist")).toBeNull();
  });

  it("retries only the Inbox publication and holds an echo until its HubSpot ID is recorded", async () => {
    const phone = "+15555550123";
    const contactId = "hs-mirror-contact";
    const contact = await contacts.upsert(tenantId, phone, contactId);
    const conversation = await conversations.getOrCreate(tenantId, channelAccountId, contact.id);
    await conversations.recordInboundOpensWindow(conversation.id, new Date(), "321");
    const { rows: [message] } = await pool.query<{ id: string }>(
      `insert into messages (tenant_id, channel_account_id, contact_id, direction, status,
         integration_idempotency_id, content_type, text_body, wamid, sent_at)
       values ($1, $2, $3, 'outbound', 'sent', 'card:42:100:retry', 'text', 'hello', $4, now())
       returning id`, [tenantId, channelAccountId, contact.id, randomUUID()],
    );

    const publish = vi.fn()
      .mockResolvedValueOnce({ httpStatus: 400 })
      .mockRejectedValueOnce(new Error("HTTP result unknown"))
      .mockResolvedValueOnce({ id: "hs-mirror-message" });
    const reopenThread = vi.fn(async () => {});
    const mirror = new HubSpotOutboundMirror(pool, { publishOutboundText: publish }, reopenThread);
    const isEcho = () => mirror.disposition(tenantId, hubspotChannelAccountId, "hs-mirror-message", phone);
    const expireLease = () => pool.query(
      "update messages set hubspot_mirror_due_at = now() where id = $1", [message!.id],
    );

    await expect(mirror.publishNext(tenantId, "another-contact")).resolves.toBe(false);
    await expect(mirror.publishNext(tenantId, contactId)).rejects.toThrow("HTTP 400");
    await expect(isEcho()).resolves.toBe("native");
    await expect(mirror.publishNext(tenantId, contactId)).resolves.toBe(false);
    await expireLease();
    await expect(mirror.publishNext(tenantId, contactId)).rejects.toThrow("result unknown");
    await expect(isEcho()).resolves.toBe("pending");
    await expect(mirror.disposition(tenantId, hubspotChannelAccountId, "another-message", "+15555550124")).resolves.toBe("native");

    await expireLease();
    const claims = await Promise.all([mirror.publishNext(tenantId, contactId), mirror.publishNext(tenantId, contactId)]);
    expect(claims.sort()).toEqual([false, true]);
    await expect(isEcho()).resolves.toBe("mirrored");
    await expect(mirror.disposition(tenantId, hubspotChannelAccountId, "ordinary-inbox-message", phone)).resolves.toBe("native");
    expect(publish).toHaveBeenCalledTimes(3);
    expect(reopenThread).toHaveBeenCalledWith({
      tenantId, threadId: "321", hubspotContactId: contactId, channelAccountId: hubspotChannelAccountId,
    });
    expect(reopenThread.mock.invocationCallOrder[0]).toBeLessThan(publish.mock.invocationCallOrder[0]!);
    for (const [input] of publish.mock.calls) {
      expect(input).toMatchObject({ messageId: message!.id, senderActorId: "A-42", text: "hello" });
    }
  });

  it("mirrors an accepted template for the configured pilot contact only once", async () => {
    const contactId = "hs-template-mirror-contact";
    const contact = await contacts.upsert(tenantId, "+15555550225", contactId);
    const { rows: [message] } = await pool.query<{ id: string }>(
      `insert into messages (tenant_id, channel_account_id, contact_id, direction, status,
         integration_idempotency_id, content_type, text_body, wamid, sent_at)
       values ($1, $2, $3, 'outbound', 'sent', $4, 'template', 'Approved template', $5, now())
       returning id`, [tenantId, channelAccountId, contact.id, `card:42:1:${randomUUID()}`, randomUUID()],
    );
    const publish = vi.fn(async () => ({ id: "hs-template-message" }));
    const mirror = new HubSpotOutboundMirror(pool, { publishOutboundText: publish });

    await expect(mirror.publishNext(tenantId, "another-contact")).resolves.toBe(false);
    await expect(mirror.publishNext(tenantId, contactId)).resolves.toBe(true);
    await expect(mirror.publishNext(tenantId, contactId)).resolves.toBe(false);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({
      messageId: message!.id, text: "Approved template",
    }));
  });

  it("publishes a private voice attachment and reuses the file when posting is retried", async () => {
    const phone = "+15555550224";
    const contact = await contacts.upsert(tenantId, phone, "hs-voice-contact");
    const { rows: [message] } = await pool.query<{ id: string }>(
      `insert into messages (tenant_id, channel_account_id, contact_id, direction, status,
         integration_idempotency_id, content_type, text_body, wamid, sent_at)
       values ($1, $2, $3, 'outbound', 'sent', $4, 'audio', '', $5, now())
       returning id`, [tenantId, channelAccountId, contact.id, `card:42:1:${randomUUID()}`, randomUUID()],
    );
    const bytes = Buffer.from("synthetic voice");
    await pool.query(
      `insert into message_attachments (message_id, kind, mime_type, private_bytes, is_voice)
       values ($1, 'audio', 'audio/ogg', $2, true)`, [message!.id, bytes],
    );
    const publish = vi.fn().mockResolvedValueOnce({ httpStatus: 429 }).mockResolvedValueOnce({ id: "hs-voice-message" });
    const upload = vi.fn(async () => "1234");
    const mirror = new HubSpotOutboundMirror(pool, { publishOutboundText: publish }, undefined, async () => upload);
    await expect(mirror.publishNext(tenantId)).rejects.toThrow("HTTP 429");
    await pool.query("update messages set hubspot_mirror_due_at = now() where id = $1", [message!.id]);
    await expect(mirror.publishNext(tenantId)).resolves.toBe(true);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledWith({ tenantId, bytes, mimeType: "audio/ogg", name: `zapspot-${message!.id}.ogg` });
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({
      text: "", attachment: { fileId: "1234", fileUsageType: "VOICE_RECORDING" },
    }));
    await expect(mirror.disposition(tenantId, hubspotChannelAccountId, "hs-voice-message", phone)).resolves.toBe("mirrored");
  });

  it("mirrors a card PDF to the Inbox as a file attachment with its original name", async () => {
    const phone = "+15555550225";
    const contact = await contacts.upsert(tenantId, phone, "hs-pdf-contact");
    const { rows: [message] } = await pool.query<{ id: string }>(
      `insert into messages (tenant_id, channel_account_id, contact_id, direction, status,
         integration_idempotency_id, content_type, text_body, wamid, sent_at)
       values ($1, $2, $3, 'outbound', 'sent', $4, 'document', 'Segue o PDF', $5, now())
       returning id`, [tenantId, channelAccountId, contact.id, `card:42:1:${randomUUID()}`, randomUUID()],
    );
    const bytes = Buffer.from("%PDF-1.4 synthetic");
    await pool.query(
      `insert into message_attachments (message_id, kind, mime_type, filename, private_bytes, is_voice)
       values ($1, 'document', 'application/pdf', 'proposta.pdf', $2, false)`, [message!.id, bytes],
    );
    const publish = vi.fn().mockResolvedValue({ id: "hs-pdf-message" });
    const upload = vi.fn(async () => "5678");
    const mirror = new HubSpotOutboundMirror(pool, { publishOutboundText: publish }, undefined, async () => upload);
    while (await mirror.publishNext(tenantId)) { /* drain earlier fixtures */ }
    expect(upload).toHaveBeenCalledWith({ tenantId, bytes, mimeType: "application/pdf", name: "proposta.pdf" });
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({
      text: "Segue o PDF", attachment: { fileId: "5678", fileUsageType: "OTHER" },
    }));
    await expect(mirror.disposition(tenantId, hubspotChannelAccountId, "hs-pdf-message", phone)).resolves.toBe("mirrored");
  });

  it("returns saved inbound media until it is published to the Inbox", async () => {
    const contact = await contacts.upsert(tenantId, "+5511999998871", "hs-inbox-media-contact");
    const store = new PostgresInboundMediaStore(pool);
    const wamid = `wamid.${randomUUID()}`;
    const bytes = Buffer.from("\x89PNG synthetic");
    await store.save({
      tenantId, channelAccountId, contactId: contact.id, id: wamid, mediaId: "synthetic-image",
      from: "5511999998871", type: "image", mimeType: "image/png", caption: "foto", receivedAt: new Date(), bytes,
    });
    const pending = await store.pendingInbox(tenantId, wamid);
    expect(pending).toMatchObject({ hubspotFileId: null, mimeType: "image/png", caption: "foto", bytes });
    await store.recordFileId(pending!.attachmentId, "999");
    expect(await store.pendingInbox(tenantId, wamid)).toMatchObject({ hubspotFileId: "999" });
    await store.markPublished(pending!.messageId, "hs-inbound-media");
    expect(await store.pendingInbox(tenantId, wamid)).toBeNull();
    const { rows: [row] } = await pool.query("select status, hubspot_message_id from messages where id = $1", [pending!.messageId]);
    expect(row).toEqual({ status: "delivered", hubspot_message_id: "hs-inbound-media" });
  });

  it("stores media once across concurrent retries and scopes the private bytes to the contact", async () => {
    const contact = await contacts.upsert(tenantId, "+5511999998887", "hs-media-contact");
    const store = new PostgresInboundMediaStore(pool);
    const history = new PostgresContactCardHistory(pool, true);
    const input = {
      tenantId, channelAccountId, contactId: contact.id, id: `wamid.${randomUUID()}`,
      mediaId: "synthetic-media", from: "5511999998887", type: "document" as const,
      mimeType: "application/pdf", filename: "teste.pdf", receivedAt: new Date(),
      bytes: Buffer.from("%PDF-1.4 synthetic"),
    };
    await Promise.all([store.save(input), store.save(input)]);
    expect(await store.exists(tenantId, input.id)).toBe(true);
    const page = await history.readHistory({ tenantId, contactId: "hs-media-contact" });
    expect(page.messages).toHaveLength(1);
    const attachment = page.messages[0]?.attachment;
    expect(attachment).toMatchObject({ kind: "document", filename: "teste.pdf" });
    expect(await history.readAttachment({ tenantId, contactId: "hs-media-contact", attachmentId: attachment!.id }))
      .toMatchObject({ mimeType: "application/pdf", bytes: input.bytes });
    expect(await history.readAttachment({ tenantId, contactId: "other", attachmentId: attachment!.id })).toBeNull();
    expect(await history.readAttachment({ tenantId: randomUUID(), contactId: "hs-media-contact", attachmentId: attachment!.id })).toBeNull();
  });

  it("stages a private upload, queues it once and sends it once", async () => {
    const contactId = "hs-outgoing-media";
    const contact = await contacts.upsert(tenantId, "+5511999998886", contactId);
    const conversation = await conversations.getOrCreate(tenantId, channelAccountId, contact.id);
    const queued: string[] = [];
    const sent: string[] = [];
    const boss = { send: async (_topic: string, job: { id: string }) => { queued.push(job.id); } } as unknown as PgBoss;
    const media = new PostgresCardMedia(pool, boss, () => ({
      uploadMedia: async (input) => {
        expect(input.filename).toBe("fixture.pdf");
        expect(input.file.type).toBe("application/pdf");
        return "fixture-media";
      },
      sendMediaMessage: async (input) => {
        expect(input).toMatchObject({ mediaId: "fixture-media", type: "document", caption: "Teste" });
        sent.push(input.to);
        return { wamid: `wamid.${randomUUID()}` };
      },
    }));
    const input = { tenantId, contactId, userId: "44", uploadId: randomUUID(), requestId: randomUUID(), text: "Teste" };
    expect(await media.stage(input, Buffer.from("not a PDF"), "fixture.pdf")).toBe(false);
    expect(await media.stage(input, Buffer.from("%PDF-1.4 fixture"), "fixture.pdf")).toBe(true);
    expect(await media.staged({ ...input, userId: "55" })).toBeNull();
    expect(await media.enqueue({ ...input, userId: "55" })).toEqual({ status: "conflict" });
    expect(await media.enqueue(input)).toEqual({ status: "window_closed" });
    await conversations.recordInboundOpensWindow(conversation.id, new Date());
    expect(await Promise.all([media.enqueue(input), media.enqueue(input)]))
      .toEqual([{ status: "pending" }, { status: "pending" }]);
    expect(queued).toHaveLength(1);
    await Promise.all([media.send(queued[0]!), media.send(queued[0]!)]);
    expect(sent).toEqual(["+5511999998886"]);
    expect(await media.enqueue(input)).toEqual({ status: "sent" });
  });

  it("assembles a PDF larger than one megabyte from privately scoped parts", async () => {
    const media = new PostgresCardMedia(pool, {} as PgBoss, () => { throw new Error("Unexpected Meta call"); });
    const scope = { tenantId, contactId: "contact-1", userId: "44", uploadId: randomUUID() };
    const bytes = Buffer.alloc(1_100_000, 32);
    bytes.write("%PDF-1.4");
    const first = bytes.subarray(0, 524288);
    const second = bytes.subarray(524288, 1048576);
    const last = bytes.subarray(1048576);
    expect(await media.stagePart(scope, 0, bytes.length, "fixture.pdf", first)).toBe("stored");
    expect(await media.stagePart(scope, 0, bytes.length, "fixture.pdf", first)).toBe("stored");
    expect(await media.stagePart({ ...scope, userId: "55" }, 2, bytes.length, "fixture.pdf", last)).toBe("invalid");
    expect(await media.stagePart(scope, 1, bytes.length, "fixture.pdf", second)).toBe("stored");
    expect(await media.stagePart(scope, 2, bytes.length, "fixture.pdf", last)).toBe("complete");
    expect(await media.stagePart(scope, 2, bytes.length, "fixture.pdf", last)).toBe("complete");
    expect(await media.staged({ ...scope, userId: "55" })).toBeNull();
    const result = await pool.query<{ bytes: Buffer }>("select bytes from staged_whatsapp_uploads where id=$1", [scope.uploadId]);
    expect(result.rows[0]?.bytes.equals(bytes)).toBe(true);
  });

  it("creates a contact and finds it again by any of several candidate phones", async () => {
    const created = await contacts.upsert(tenantId, "+5511999998888", "hs-contact-1");
    expect(created.id).toBeTruthy();

    const found = await contacts.findByAnyPhone(tenantId, ["+5500000000000", "+5511999998888"]);
    expect(found?.id).toBe(created.id);

    expect(await contacts.findByAnyPhone(tenantId, ["+5500000000000"])).toBeNull();
  });

  it("upsert collapses two genuinely concurrent inserts for the same phone into one row", async () => {
    // Two real connections from the pool racing on the exact same statement — this is the
    // scenario `InMemoryContactRepository` can't exercise (see its test for the
    // single-threaded-JS version of this same guarantee). The ON CONFLICT ... DO UPDATE ...
    // RETURNING is what makes both calls return the same row no matter which one's INSERT
    // physically commits first.
    const phone = `+1650555${Math.floor(Math.random() * 10000)}`;

    const [first, second] = await Promise.all([
      contacts.upsert(tenantId, phone, "hs-contact-race-a"),
      contacts.upsert(tenantId, phone, "hs-contact-race-b"),
    ]);

    expect(first.id).toBe(second.id);

    const { rows } = await pool.query(`select count(*)::int as count from contacts_map where phone_e164 = $1`, [
      phone,
    ]);
    expect(rows[0]?.count).toBe(1);
  });

  it("opens and reports the 24h conversation window, and getOrCreate is idempotent", async () => {
    const contact = await contacts.upsert(tenantId, "+16505551234", "hs-contact-2");

    const first = await conversations.getOrCreate(tenantId, channelAccountId, contact.id);
    const second = await conversations.getOrCreate(tenantId, channelAccountId, contact.id);
    expect(second.id).toBe(first.id);
    expect(first.windowOpenUntil).toBeNull();

    const openedAt = new Date("2026-10-12T10:00:00Z");
    await conversations.recordInboundOpensWindow(first.id, openedAt, "101");
    await conversations.recordInboundOpensWindow(first.id, new Date("2026-10-12T09:00:00Z"), "099");

    const third = await conversations.getOrCreate(tenantId, channelAccountId, contact.id);
    expect(third.windowOpenUntil?.toISOString()).toBe("2026-10-13T10:00:00.000Z");
    expect(third.hubspotThreadId).toBe("101");
  });

  it("claims then marks an inbound message delivered", async () => {
    const contact = await contacts.upsert(tenantId, "+16505559999", "hs-contact-3");
    const wamid = `wamid.${randomUUID()}`;

    const claim = await messages.claimInbound({ tenantId, channelAccountId, contactId: contact.id, wamid, text: "Oi" });
    expect(claim.status).toBe("queued");

    await messages.markInboundDelivered(claim.id, "hs-msg-1");

    const { rows } = await pool.query(`select status, hubspot_message_id from messages where id = $1`, [claim.id]);
    expect(rows[0]?.status).toBe("delivered");
    expect(rows[0]?.hubspot_message_id).toBe("hs-msg-1");
  });

  it("pages contact card history without exposing other contacts or accepting their cursor", async () => {
    const contact = await contacts.upsert(tenantId, "+16505551001", "card-contact");
    const other = await contacts.upsert(tenantId, "+16505551002", "other-card-contact");
    const history = new PostgresContactCardHistory(pool);
    await pool.query(
      `insert into messages (tenant_id, channel_account_id, contact_id, direction, status,
          integration_idempotency_id, content_type, text_body, created_at)
       select $1, $2, $3, 'inbound', 'delivered', 'card-message-' || i, 'text',
              'Message ' || i, '2026-11-28T00:00:00Z'::timestamptz + i * interval '1 minute'
       from generate_series(1, 26) i`,
      [tenantId, channelAccountId, contact.id],
    );
    const foreignCursor = await messages.claimInbound({
      tenantId, channelAccountId, contactId: other.id, wamid: "other-card-test", text: "Other contact",
    });
    const view = { tenantId, contactId: "card-contact" };
    const first = await history.readHistory(view);
    expect(first.messages).toHaveLength(25);
    expect(first.messages[0]?.text).toBe("Message 26");
    expect(first.messages.at(-1)?.text).toBe("Message 2");
    expect(first.nextCursor).toBe(first.messages.at(-1)?.id);
    const second = await history.readHistory({ ...view, cursor: first.nextCursor ?? undefined });
    expect(second.messages.map(({ text }) => text)).toEqual(["Message 1"]);
    expect(second.nextCursor).toBeNull();
    expect((await history.readHistory({ ...view, cursor: foreignCursor.id })).messages).toEqual([]);
    expect((await history.readHistory({ ...view, tenantId: randomUUID() })).messages).toEqual([]);
  });

  it("reserves one direct reply across concurrent calls, projects its receipt, and prevents closed-window sends", async () => {
    const contact = await contacts.upsert(tenantId, "+16505551010", "card-reply-contact");
    const conversation = await conversations.getOrCreate(tenantId, channelAccountId, contact.id);
    const wamid = `card-reply-${randomUUID()}`;
    let sends = 0;
    const replies = new PostgresContactCardReplies(pool, () => ({
      getPhoneNumber: async () => { throw new Error("Unexpected lookup"); },
      sendTextMessage: async ({ phoneNumberId: phone, to, body }) => {
        expect([phone, to, body]).toEqual([phoneNumberId, "+16505551010", "Olá do card"]);
        sends++;
        return { wamid };
      },
    }));
    const input = { tenantId, contactId: "card-reply-contact", userId: "123", requestId: randomUUID(), text: "Olá do card" };
    expect(await replies.sendReply(input)).toEqual({ status: "window_closed" });
    await conversations.recordInboundOpensWindow(conversation.id, new Date());
    const results = await Promise.all([replies.sendReply(input), replies.sendReply(input)]);
    expect(results.some(({ status }) => status === "sent")).toBe(true);
    expect(results.every(({ status }) => status === "sent" || status === "pending")).toBe(true);
    expect(await replies.sendReply(input)).toEqual({ status: "sent" });
    expect(await replies.sendReply({ ...input, text: "Outra mensagem" })).toEqual({ status: "conflict" });
    expect(sends).toBe(1);
    await pool.query(
      `insert into webhook_events_meta (tenant_id, item_type, wamid, message_status, raw_payload,
          signature_valid) values ($1, 'status', $2, 'delivered', '{}', true)`,
      [tenantId, wamid],
    );
    try {
      const page = await new PostgresContactCardHistory(pool).readHistory(input);
      expect(page.messages).toMatchObject([{ text: "Olá do card", direction: "outbound", status: "delivered" }]);
    } finally {
      await pool.query("delete from webhook_events_meta where tenant_id = $1 and wamid = $2", [tenantId, wamid]);
    }
  });

  it("sends only the reviewed template with consent and records an idempotent manual send with the window closed", async () => {
    const contact = await contacts.upsert(tenantId, "+16505555001", "card-template-contact");
    const body = "Olá! Podemos retomar o atendimento?";
    const template = { id: "123", name: "retomar_atendimento", language: "pt_BR", text: body };
    const ref = { id: template.id, name: template.name, language: template.language,
      previewHash: createHash("sha256").update(body).digest("hex") };
    const wamid = `template-card-${randomUUID()}`;
    let sends = 0;
    const replies = new PostgresContactCardReplies(pool, () => { throw new Error("Text adapter unavailable"); }, () => ({
      page: async () => ({ templates: [template], after: undefined }),
      find: async (wabaId, id, name, language) => {
        expect([wabaId, id, name, language]).toEqual(["waba-1", template.id, template.name, template.language]);
        return template;
      },
      send: async (phone, to) => {
        expect([phone, to]).toEqual([phoneNumberId, "+16505555001"]);
        sends++;
        return wamid;
      },
    }));
    const scope = { tenantId, contactId: "card-template-contact" };
    const input = { ...scope, userId: "123", requestId: randomUUID(), template: ref };
    expect(await replies.listTemplates(scope)).toMatchObject({ templates: [{ ...template, ...ref }], canSend: false });
    const unmapped = { tenantId, contactId: "unmapped-template-contact" };
    expect(await replies.listTemplates(unmapped)).toMatchObject({
      templates: [{ ...template, ...ref }], canSend: false, contactAvailable: false,
    });
    expect(await replies.sendTemplate({ ...input, ...unmapped })).toEqual({ status: "no_conversation" });
    expect(await replies.sendTemplate(input)).toEqual({ status: "consent_missing" });
    await pool.query("update contacts_map set opt_in = true where id = $1", [contact.id]);
    await conversations.getOrCreate(tenantId, channelAccountId, contact.id);
    expect(await replies.sendTemplate({ ...input, template: { ...ref, previewHash: "0".repeat(64) } }))
      .toEqual({ status: "template_changed" });
    const results = await Promise.all([replies.sendTemplate(input), replies.sendTemplate(input)]);
    expect(results.some(({ status }) => status === "sent")).toBe(true);
    expect(results.every(({ status }) => status === "sent" || status === "pending")).toBe(true);
    expect(sends).toBe(1);
    expect(await replies.sendTemplate(input)).toEqual({ status: "sent" });
    expect(await replies.sendTemplate({ ...input, template: { ...ref, language: "en_US" } }))
      .toEqual({ status: "conflict" });
    const history = await new PostgresContactCardHistory(pool).readHistory(scope);
    expect(history.windowOpenUntil).toBeNull();
    expect(history.messages).toMatchObject([{ text: body, direction: "outbound", status: "sent", authorUserId: "123" }]);
  });

  it("registers explicit consent for a new CRM number without opening the window or overriding opt-out", async () => {
    const template = { id: "123", name: "retomar_atendimento", language: "pt_BR", text: "Atualização do atendimento" };
    const ref = { ...template, previewHash: createHash("sha256").update(template.text).digest("hex") };
    const send = vi.fn(async () => "wamid." + randomUUID());
    const replies = new PostgresContactCardReplies(pool, () => { throw new Error("Unexpected text send"); }, () => ({
      page: async () => ({ templates: [template], after: undefined }),
      find: async () => template,
      send,
    }));
    const scope = { tenantId, contactId: "new-card-template-contact", crmPhone: "+16505555006" };
    const input = { ...scope, userId: "123", requestId: randomUUID(), template: ref };
    expect(await replies.listTemplates(scope)).toMatchObject({ canSend: false, consentPhone: scope.crmPhone });
    expect(await replies.sendTemplate(input)).toEqual({ status: "no_conversation" });
    expect(send).not.toHaveBeenCalled();

    const registration = { ...scope, userId: input.userId };
    expect(await Promise.all([replies.registerTemplateConsent(registration), replies.registerTemplateConsent(registration)]))
      .toEqual(["recorded", "recorded"]);
    expect(await replies.listTemplates(scope)).toMatchObject({ canSend: true, contactAvailable: true });
    expect(await replies.sendTemplate(input)).toEqual({ status: "sent" });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(phoneNumberId, scope.crmPhone, template);
    expect((await new PostgresContactCardHistory(pool).readHistory(scope)).windowOpenUntil).toBeNull();
    expect(await replies.listTemplates({ ...scope, crmPhone: "+16505555007" })).toMatchObject({
      canSend: false, contactAvailable: false,
    });
    const duplicate = { ...registration, contactId: "another-crm-contact" };
    expect(await replies.registerTemplateConsent(duplicate)).toBe("phone_conflict");
    const { rows } = await pool.query(
      "select opt_in_by_user_id from contacts_map where tenant_id = $1 and phone_e164 = $2",
      [tenantId, scope.crmPhone],
    );
    expect(rows).toEqual([{ opt_in_by_user_id: "123" }]);
    await pool.query(
      "update contacts_map set opt_in = false, opt_in_updated_at = now() where tenant_id = $1 and phone_e164 = $2",
      [tenantId, scope.crmPhone],
    );
    expect(await replies.registerTemplateConsent(registration)).toBe("opted_out");
    expect(await replies.listTemplates(scope)).toMatchObject({ canSend: false, optedOut: true });
    expect(await replies.sendTemplate({ ...input, requestId: randomUUID() })).toEqual({ status: "consent_missing" });
  });

  it("a redelivered wamid claims the SAME row, already 'delivered' — the retried worker must not republish", async () => {
    const contact = await contacts.upsert(tenantId, "+16505559998", "hs-contact-redelivery");
    const wamid = `wamid.${randomUUID()}`;

    const first = await messages.claimInbound({ tenantId, channelAccountId, contactId: contact.id, wamid, text: "Oi" });
    await messages.markInboundDelivered(first.id, "hs-msg-redelivery");

    const second = await messages.claimInbound({ tenantId, channelAccountId, contactId: contact.id, wamid, text: "Oi" });

    expect(second.id).toBe(first.id);
    expect(second.status).toBe("delivered");
    expect(second.hubspotMessageId).toBe("hs-msg-redelivery");

    const { rows } = await pool.query(`select count(*)::int as count from messages where wamid = $1`, [wamid]);
    expect(rows[0]?.count).toBe(1);
  });

  it("claims then marks an outbound message sent", async () => {
    const contact = await contacts.upsert(tenantId, "+16505559997", "hs-contact-4");
    const idempotencyId = `msg-${randomUUID()}`;

    const claim = await messages.claimOutbound({
      tenantId,
      channelAccountId,
      contactId: contact.id,
      integrationIdempotencyId: idempotencyId,
      text: "Olá!",
    });
    expect(claim.status).toBe("queued");

    await messages.markOutboundSent(claim.id, `wamid.out.${randomUUID()}`);

    const { rows } = await pool.query(`select status, wamid from messages where id = $1`, [claim.id]);
    expect(rows[0]?.status).toBe("sent");
    expect(rows[0]?.wamid).toBeTruthy();
  });

  it("claims then marks an outbound message failed, recording the reason", async () => {
    const contact = await contacts.upsert(tenantId, "+16505559996", "hs-contact-5");
    const idempotencyId = `msg-failed-${randomUUID()}`;

    const claim = await messages.claimOutbound({
      tenantId,
      channelAccountId,
      contactId: contact.id,
      integrationIdempotencyId: idempotencyId,
      text: "Depois da janela",
    });

    await messages.markOutboundFailed(claim.id, "window_closed");

    const { rows } = await pool.query(`select status, error_json from messages where id = $1`, [claim.id]);
    expect(rows[0]?.status).toBe("failed");
    expect(rows[0]?.error_json).toEqual({ reason: "window_closed" });
  });

  it("claimOutbound retried after 'sent' returns the same row without a second claim", async () => {
    const contact = await contacts.upsert(tenantId, "+16505559995", "hs-contact-6");
    const idempotencyId = `msg-sent-retry-${randomUUID()}`;

    const first = await messages.claimOutbound({
      tenantId,
      channelAccountId,
      contactId: contact.id,
      integrationIdempotencyId: idempotencyId,
      text: "Oi de novo",
    });
    await messages.markOutboundSent(first.id, `wamid.${randomUUID()}`);

    const second = await messages.claimOutbound({
      tenantId,
      channelAccountId,
      contactId: contact.id,
      integrationIdempotencyId: idempotencyId,
      text: "Oi de novo",
    });

    expect(second.id).toBe(first.id);
    expect(second.status).toBe("sent");
    expect(second.wamid).toBeTruthy();
  });
});
