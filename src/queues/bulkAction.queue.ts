import { Queue } from "bullmq";
import { connection } from "../config/redis";
import { QUEUE_NAMES } from "./queue.constants";

const defaultJobOptions = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 5000 },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 5000 },
};

// Stage 1: resolves a bulk action's target entities and fans them out as batches.
export const dispatchQueue = new Queue(QUEUE_NAMES.DISPATCH, { connection, defaultJobOptions });

// Stage 2: applies the action to one batch of entities.
export const processQueue = new Queue(QUEUE_NAMES.PROCESS, { connection, defaultJobOptions });
