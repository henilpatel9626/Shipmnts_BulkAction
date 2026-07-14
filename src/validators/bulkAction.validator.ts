import { z } from "zod";

export const createBulkActionSchema = z
  .object({
    accountId: z.string().min(1),
    entityType: z.string().min(1),
    actionType: z.string().min(1),
    filter: z.record(z.unknown()).optional(),
    ids: z.array(z.string()).optional(),
    updateFields: z.record(z.unknown()).optional(),
    scheduledAt: z.string().datetime().optional(),
  })
  .refine((data) => !!data.filter || (data.ids && data.ids.length > 0), {
    message: "Either 'filter' or 'ids' must be provided",
    path: ["filter"],
  });

export type CreateBulkActionBody = z.infer<typeof createBulkActionSchema>;
