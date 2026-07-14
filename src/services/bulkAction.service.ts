import { FilterQuery, Types } from "mongoose";
import { actionRegistry } from "../actions";
import { BulkAction, IBulkAction } from "../models/bulkAction.model";
import { BulkActionLog, BulkActionLogStatus } from "../models/bulkActionLog.model";
import { dispatchQueue } from "../queues/bulkAction.queue";
import { CreateBulkActionInput, PaginationQuery } from "../types";
import { ApiError } from "../utils/apiError";

export async function createBulkAction(input: CreateBulkActionInput): Promise<IBulkAction> {
  const handler = actionRegistry.get(input.entityType, input.actionType);
  handler.validatePayload(input);

  let scheduledAt: Date | undefined;
  if (input.scheduledAt) {
    scheduledAt = new Date(input.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime())) {
      throw new ApiError(400, "scheduledAt must be a valid ISO date string");
    }
  }

  const isFuture = !!scheduledAt && scheduledAt.getTime() > Date.now();

  const action = await BulkAction.create({
    accountId: input.accountId,
    entityType: input.entityType,
    actionType: input.actionType,
    filter: input.filter,
    ids: input.ids,
    updateFields: input.updateFields,
    scheduledAt,
    status: isFuture ? "scheduled" : "queued",
  });

  const delay = isFuture ? scheduledAt!.getTime() - Date.now() : 0;
  try {
    await dispatchQueue.add(
      "dispatch",
      { actionId: String(action._id) },
      { delay, jobId: `dispatch-${action._id}` }
    );
  } catch (err) {
    // Don't leave a BulkAction stuck in "queued"/"scheduled" with no job behind it.
    await BulkAction.deleteOne({ _id: action._id });
    throw err;
  }

  return action;
}

export async function getBulkAction(actionId: string): Promise<IBulkAction> {
  if (!Types.ObjectId.isValid(actionId)) {
    throw new ApiError(400, `'${actionId}' is not a valid bulk action id`);
  }
  const action = await BulkAction.findById(actionId);
  if (!action) throw new ApiError(404, `Bulk action '${actionId}' not found`);
  return action;
}

export async function listBulkActions(
  query: PaginationQuery & { accountId?: string; status?: string; entityType?: string }
): Promise<{ data: IBulkAction[]; total: number; page: number; limit: number }> {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));

  const filter: FilterQuery<IBulkAction> = {};
  if (query.accountId) filter.accountId = query.accountId;
  if (query.status) filter.status = query.status;
  if (query.entityType) filter.entityType = query.entityType;

  const [data, total] = await Promise.all([
    BulkAction.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    BulkAction.countDocuments(filter),
  ]);

  return { data, total, page, limit };
}

export async function getBulkActionStats(actionId: string) {
  const action = await getBulkAction(actionId);
  const progress = action.totalEntities > 0 ? Math.round((action.processedCount / action.totalEntities) * 100) : 0;

  return {
    actionId: String(action._id),
    status: action.status,
    totalEntities: action.totalEntities,
    processedCount: action.processedCount,
    successCount: action.successCount,
    failureCount: action.failureCount,
    skippedCount: action.skippedCount,
    progressPercent: progress,
    startedAt: action.startedAt,
    completedAt: action.completedAt,
  };
}

export async function getBulkActionLogs(
  actionId: string,
  query: PaginationQuery & { status?: BulkActionLogStatus }
) {
  await getBulkAction(actionId); // 404s if the action doesn't exist

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));

  const filter: FilterQuery<{ bulkActionId: string; status?: string }> = { bulkActionId: actionId };
  if (query.status) filter.status = query.status;

  const [data, total] = await Promise.all([
    BulkActionLog.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    BulkActionLog.countDocuments(filter),
  ]);

  return { data, total, page, limit };
}

/**
 * Flips a bulk action to "completed" once every discovered entity has been
 * accounted for. Called after both dedup-skip bookkeeping (dispatch worker)
 * and batch processing (process worker), since either can be the last
 * piece of work for a given action.
 */
export async function maybeCompleteAction(actionId: string): Promise<void> {
  const action = await BulkAction.findById(actionId);
  if (!action || action.status === "completed") return;

  if (action.totalEntities > 0 && action.processedCount >= action.totalEntities) {
    action.status = "completed";
    action.completedAt = new Date();
    await action.save();
  }
}
