import type { JobQueue } from "../../ports/job-queue.js";
import type { QueueTopic } from "../../queue/topics.js";

export interface PublishedJob {
  topic: QueueTopic;
  data: Record<string, unknown>;
}

export class InMemoryJobQueue implements JobQueue {
  public readonly published: PublishedJob[] = [];

  async publish(topic: QueueTopic, data: Record<string, unknown>): Promise<void> {
    this.published.push({ topic, data });
  }
}
