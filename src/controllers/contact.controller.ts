import { Request, Response } from "express";
import { Contact } from "../models/contact.model";

/**
 * Demo/testing convenience endpoints — not part of the core bulk-action
 * platform, but useful for inspecting seeded data and verifying bulk
 * updates actually landed.
 */
export async function list(req: Request, res: Response): Promise<void> {
  const { accountId, status, page = "1", limit = "20" } = req.query;

  const filter: Record<string, unknown> = {};
  if (accountId) filter.accountId = accountId;
  if (status) filter.status = status;

  const pageNum = Math.max(1, Number(page));
  const limitNum = Math.min(100, Math.max(1, Number(limit)));

  const [data, total] = await Promise.all([
    Contact.find(filter)
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum),
    Contact.countDocuments(filter),
  ]);

  res.status(200).json({ success: true, data, total, page: pageNum, limit: limitNum });
}
