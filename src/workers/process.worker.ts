import { Job, Worker } from "bullmq";
import { actionRegistry } from "../actions";
import { connection } from "../config/redis";
import { logger } from "../config/logger";
import { BulkAction } from "../models/bulkAction.model";
import { BulkActionLog, BulkActionLogStatus } from "../models/bulkActionLog.model";
import { processQueue } from "../queues/bulkAction.queue";
import { QUEUE_NAMES } from "../queues/queue.constants";
import { maybeCompleteAction } from "../services/bulkAction.service";
import { rateLimiter } from "../services/rateLimiter.service";

interface ProcessJobData {
  actionId: string;
  entityIds: string[];
}

const RATE_LIMIT_RETRY_DELAY_MS = 10_000;

/**
 * Applies the bulk action to one batch of entities. Rate limiting is
 * enforced per account, per batch: if the account is over budget for the
 * current window, the whole batch is re-queued with a delay rather than
 * partially processed or dropped.
 */
export function createProcessWorker(): Worker<ProcessJobData> {
  return new Worker<ProcessJobData>(
    QUEUE_NAMES.PROCESS,
    async (job: Job<ProcessJobData>) => {
      const { actionId, entityIds } = job.data;

      const action = await BulkAction.findById(actionId).lean();
      if (!action) throw new Error(`BulkAction '${actionId}' not found`);

      const allowed = await rateLimiter.consume(action.accountId, entityIds.length);
      if (!allowed) {
        await processQueue.add(
          "process-batch",
          { actionId, entityIds },
          { delay: RATE_LIMIT_RETRY_DELAY_MS }
        );
        logger.warn(
          { accountId: action.accountId, batchSize: entityIds.length },
          "Rate limit exceeded, batch re-queued"
        );
        return;
      }

      const handler = actionRegistry.get(action.entityType, action.actionType);
      const input = {
        accountId: action.accountId,
        entityType: action.entityType,
        actionType: action.actionType,
        filter: action.filter,
        ids: action.ids,
        updateFields: action.updateFields,
      };

      const docs = await handler.model.find({ _id: { $in: entityIds } });
      const foundIds = new Set(docs.map((d) => String(d._id)));

      const logs: Array<{
        bulkActionId: string;
        entityId: string;
        identifier?: string;
        status: BulkActionLogStatus;
        message?: string;
      }> = [];

      let successCount = 0;
      let failureCount = 0;
      let skippedCount = 0;

      for (const id of entityIds) {
        if (!foundIds.has(id)) {
          logs.push({ bulkActionId: actionId, entityId: id, status: "skipped", message: "Entity not found" });
          skippedCount++;
        }
      }

      for (const doc of docs) {
        const record = doc as unknown as Record<string, unknown>;
        try {
          await handler.processEntity(doc, input);
          logs.push({
            bulkActionId: actionId,
            entityId: String(record._id),
            identifier: typeof record.email === "string" ? record.email : undefined,
            status: "success",
          });
          successCount++;
        } catch (err) {
          logs.push({
            bulkActionId: actionId,
            entityId: String(record._id),
            identifier: typeof record.email === "string" ? record.email : undefined,
            status: "failed",
            message: (err as Error).message,
          });
          failureCount++;
        }
      }

      await BulkActionLog.insertMany(logs);
      await BulkAction.updateOne(
        { _id: actionId },
        {
          $inc: {
            processedCount: entityIds.length,
            successCount,
            failureCount,
            skippedCount,
          },
        }
      );

      await maybeCompleteAction(actionId);
    },
    { connection, concurrency: 10 }
  );
}
