import { Request, Response } from "express";
import * as bulkActionService from "../services/bulkAction.service";
import { createBulkActionSchema } from "../validators/bulkAction.validator";
import { ApiError } from "../utils/apiError";

export async function create(req: Request, res: Response): Promise<void> {
  const parsed = createBulkActionSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new ApiError(400, "Invalid request body", parsed.error.flatten());
  }

  const action = await bulkActionService.createBulkAction(parsed.data);
  res.status(201).json({ success: true, data: action });
}

export async function list(req: Request, res: Response): Promise<void> {
  const { page, limit, accountId, status, entityType } = req.query;
  const result = await bulkActionService.listBulkActions({
    page: page ? Number(page) : undefined,
    limit: limit ? Number(limit) : undefined,
    accountId: accountId as string | undefined,
    status: status as string | undefined,
    entityType: entityType as string | undefined,
  });
  res.status(200).json({ success: true, ...result });
}

export async function getById(req: Request, res: Response): Promise<void> {
  const action = await bulkActionService.getBulkAction(req.params.actionId);
  res.status(200).json({ success: true, data: action });
}

export async function getStats(req: Request, res: Response): Promise<void> {
  const stats = await bulkActionService.getBulkActionStats(req.params.actionId);
  res.status(200).json({ success: true, data: stats });
}

export async function getLogs(req: Request, res: Response): Promise<void> {
  const { page, limit, status } = req.query;
  const result = await bulkActionService.getBulkActionLogs(req.params.actionId, {
    page: page ? Number(page) : undefined,
    limit: limit ? Number(limit) : undefined,
    status: status as "success" | "failed" | "skipped" | undefined,
  });
  res.status(200).json({ success: true, ...result });
}
