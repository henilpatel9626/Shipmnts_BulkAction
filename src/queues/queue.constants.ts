import { env } from "../config/env";

export const QUEUE_NAMES = {
  DISPATCH: "bulk-action-dispatch",
  PROCESS: "bulk-action-process",
} as const;

export const BATCH_SIZE = env.BATCH_SIZE;
