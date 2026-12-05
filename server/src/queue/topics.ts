export const QUEUE_TOPICS = {
  META_INBOUND_EVENT: "meta-inbound-event",
  HUBSPOT_CHANNEL_EVENT: "hubspot-channel-event",
  WORKFLOW_TEMPLATE_SEND: "workflow-template-send",
  TENANT_PROVISION: "tenant-provision",
  CARD_MEDIA_SEND: "card-media-send",
} as const;

export type QueueTopic = (typeof QUEUE_TOPICS)[keyof typeof QUEUE_TOPICS];
