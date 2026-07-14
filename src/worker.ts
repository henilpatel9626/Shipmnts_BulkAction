import { connectDatabase } from "./config/database";
import { logger } from "./config/logger";
import { createDispatchWorker } from "./workers/dispatch.worker";
import { createProcessWorker } from "./workers/process.worker";

/**
 * Standalone worker process. Run as many instances of this as you need
 * (`npm run start:worker` on N machines/containers) to scale processing
 * throughput horizontally — BullMQ workers across processes safely pull
 * from the same Redis-backed queues without double-processing jobs.
 */
async function main(): Promise<void> {
  await connectDatabase();

  const dispatchWorker = createDispatchWorker();
  const processWorker = createProcessWorker();

  logger.info("Bulk action workers started");

  const shutdown = async (signal: string) => {
    logger.info(`${signal} received, shutting down workers`);
    await Promise.all([dispatchWorker.close(), processWorker.close()]);
    process.exit(0);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  logger.error({ err }, "Failed to start workers");
  process.exit(1);
});
