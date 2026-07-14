import { Schema, model, Document, Types } from "mongoose";

export type BulkActionStatus = "scheduled" | "queued" | "processing" | "completed" | "failed" | "cancelled";

export interface IBulkAction extends Document {
  _id: Types.ObjectId;
  accountId: string;
  entityType: string;
  actionType: string;
  status: BulkActionStatus;
  filter?: Record<string, unknown>;
  ids?: string[];
  updateFields?: Record<string, unknown>;
  scheduledAt?: Date;
  totalEntities: number;
  processedCount: number;
  successCount: number;
  failureCount: number;
  skippedCount: number;
  startedAt?: Date;
  completedAt?: Date;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const bulkActionSchema = new Schema<IBulkAction>(
  {
    accountId: { type: String, required: true, index: true },
    entityType: { type: String, required: true, index: true },
    actionType: { type: String, required: true, index: true },
    status: {
      type: String,
      enum: ["scheduled", "queued", "processing", "completed", "failed", "cancelled"],
      default: "queued",
      index: true,
    },
    filter: { type: Schema.Types.Mixed },
    ids: [{ type: String }],
    updateFields: { type: Schema.Types.Mixed },
    scheduledAt: { type: Date },
    totalEntities: { type: Number, default: 0 },
    processedCount: { type: Number, default: 0 },
    successCount: { type: Number, default: 0 },
    failureCount: { type: Number, default: 0 },
    skippedCount: { type: Number, default: 0 },
    startedAt: { type: Date },
    completedAt: { type: Date },
    error: { type: String },
  },
  { timestamps: true }
);

bulkActionSchema.index({ accountId: 1, createdAt: -1 });

export const BulkAction = model<IBulkAction>("BulkAction", bulkActionSchema);
