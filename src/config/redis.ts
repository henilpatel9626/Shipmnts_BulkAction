import IORedis from "ioredis";
import { env } from "./env";
import { logger } from "./logger";

/**
 * BullMQ requires maxRetriesPerRequest: null on the connection it manages.
 * This single connection is shared by queues/workers/rate limiter to keep
 * the connection pool bounded as we scale out worker processes.
 */
export const connection = new IORedis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

connection.on("error", (err) => logger.error({ err }, "Redis connection error"));
connection.on("connect", () => logger.info("Redis connected"));
