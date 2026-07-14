import { Job, Worker } from "bullmq";
import { actionRegistry } from "../actions";
import { connection } from "../config/redis";
import { logger } from "../config/logger";
import { BulkAction } from "../models/bulkAction.model";
import { BulkActionLog } from "../models/bulkActionLog.model";
import { processQueue } from "../queues/bulkAction.queue";
import { BATCH_SIZE, QUEUE_NAMES } from "../queues/queue.constants";
import { maybeCompleteAction } from "../services/bulkAction.service";

interface DispatchJobData {
  actionId: string;
}

/**
 * Resolves a bulk action's filter into concrete entity ids via a Mongo
 * cursor (never loads the full result set into memory, so this scales to
 * millions of documents), de-duplicates on the handler's dedupField, and
 * fans the ids out as fixed-size batches onto the process queue.
 */
export function createDispatchWorker(): Worker<DispatchJobData> {
  return new Worker<DispatchJobData>(
    QUEUE_NAMES.DISPATCH,
    async (job: Job<DispatchJobData>) => {
      const { actionId } = job.data;

      const action = await BulkAction.findById(actionId);
      if (!action) throw new Error(`BulkAction '${actionId}' not found`);

      const handler = actionRegistry.get(action.entityType, action.actionType);
      const input = {
        accountId: action.accountId,
        entityType: action.entityType,
        actionType: action.actionType,
        filter: action.filter,
        ids: action.ids,
        updateFields: action.updateFields,
      };
      const filter = handler.buildFilter(input);

      const total = await handler.model.countDocuments(filter);
      action.totalEntities = total;
      action.status = "processing";
      action.startedAt = new Date();
      await action.save();

      if (total === 0) {
        action.status = "completed";
        action.completedAt = new Date();
        await action.save();
        return;
      }

      const dedupField = handler.dedupField;
      const seenKeys = dedupField ? new Set<string>() : null;
      const projection = dedupField ? `_id ${dedupField}` : "_id";
      const cursor = handler.model.find(filter).select(projection).lean().cursor();

      let batch: string[] = [];
      const skippedLogs: Array<{ bulkActionId: string; entityId: string; identifier?: string; status: "skipped"; message: string }> = [];

      const flushBatch = async () => {
        if (batch.length === 0) return;
        await processQueue.add("process-batch", { actionId, entityIds: batch });
        batch = [];
      };

      for await (const doc of cursor) {
        const record = doc as unknown as Record<string, unknown>;
        if (seenKeys && dedupField) {
          const key = record[dedupField];
          if (typeof key === "string" && key.length > 0) {
            if (seenKeys.has(key)) {
              skippedLogs.push({
                bulkActionId: actionId,
                entityId: String(record._id),
                identifier: key,
                status: "skipped",
                message: `Duplicate ${dedupField}`,
              });
              continue;
            }
            seenKeys.add(key);
          }
        }

        batch.push(String(record._id));
        if (batch.length >= BATCH_SIZE) await flushBatch();
      }
      await flushBatch();

      if (skippedLogs.length > 0) {
        await BulkActionLog.insertMany(skippedLogs);
        await BulkAction.updateOne(
          { _id: actionId },
          { $inc: { skippedCount: skippedLogs.length, processedCount: skippedLogs.length } }
        );
        await maybeCompleteAction(actionId);
      }

      logger.info(
        { actionId, total, skipped: skippedLogs.length },
        "Bulk action dispatched"
      );
    },
    { connection, concurrency: 5 }
  );
}
