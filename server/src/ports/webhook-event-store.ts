export type MetaItemType = "message" | "status";
export type MetaMessageStatus = "sent" | "delivered" | "read" | "played" | "failed";

export interface MetaWebhookEventInput {
  tenantId?: string;
  itemType: MetaItemType;
  wamid: string;
  messageStatus?: MetaMessageStatus;
  rawPayload: unknown;
  signatureValid: boolean;
}

export interface HubSpotWebhookEventInput {
  tenantId: string;
  eventType: string;
  eventId?: string;
  messageId?: string;
  rawPayload: unknown;
  /** null = not checked (HUBSPOT_CHANNEL_SIGNATURE_VALIDATION_ENABLED was off), not "invalid". */
  signatureValid: boolean | null;
}

export interface StalePendingEvent {
  id: string;
  receivedAt: Date;
}

/** `null` return means the row was a duplicate under the item's unique key (ON CONFLICT DO
 * NOTHING) — it was NOT inserted again, and callers must not enqueue a second job for it. */
export type SaveEventResult = { id: string } | null;

export interface WebhookEventStore {
  saveMetaEvent(event: MetaWebhookEventInput): Promise<SaveEventResult>;
  saveHubSpotEvent(event: HubSpotWebhookEventInput): Promise<SaveEventResult>;

  /** For the pending-events sweeper: rows still `pending` after `olderThanMs`. */
  findStalePendingMetaEvents(olderThanMs: number): Promise<StalePendingEvent[]>;
  findStalePendingHubSpotEvents(olderThanMs: number): Promise<StalePendingEvent[]>;

  /**
   * Workers call these after handling a job so the row stops showing up as `pending` in the
   * sweep above. Items deliberately out of scope for the current phase (status updates,
   * media, BSUID, CHANNEL_ACCOUNT_* lifecycle events) are marked `processed` too — from the
   * pipeline's point of view "we looked at this and decided not to act on it yet" is a
   * completed outcome, not a stuck one, so it must not keep tripping the stale-pending sweep
   * (see docs/architecture.md, "Fase 2 — correções", item 5).
   */
  markMetaEventProcessed(id: string): Promise<void>;
  markMetaEventError(id: string, error: string): Promise<void>;
  markHubSpotEventProcessed(id: string): Promise<void>;
  markHubSpotEventError(id: string, error: string): Promise<void>;
}
