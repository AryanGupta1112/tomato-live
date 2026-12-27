import { Queue } from "bullmq";
import { getConfig } from "../config";

export const DISPATCH_QUEUE = "dispatch";

export function createDispatchQueue() {
  const cfg = getConfig();
  return new Queue(DISPATCH_QUEUE, {
    prefix: cfg.BULL_PREFIX,
    connection: { url: cfg.REDIS_URL, maxRetriesPerRequest: null },
    defaultJobOptions: {
      attempts: 8,
      backoff: { type: "exponential", delay: 1000 },
      removeOnComplete: 2000,
      removeOnFail: 2000,
    },
  });
}
