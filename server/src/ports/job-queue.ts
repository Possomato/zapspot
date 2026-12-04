import type { QueueTopic } from "../queue/topics.js";

export interface JobQueue {
  publish(topic: QueueTopic, data: Record<string, unknown>): Promise<void>;
}
