import { Schema, model, Document, Types } from "mongoose";

export type BulkActionLogStatus = "success" | "failed" | "skipped";

export interface IBulkActionLog extends Document {
  bulkActionId: Types.ObjectId;
  entityId?: string;
  identifier?: string;
  status: BulkActionLogStatus;
  message?: string;
  createdAt: Date;
}

const bulkActionLogSchema = new Schema<IBulkActionLog>(
  {
    bulkActionId: { type: Schema.Types.ObjectId, ref: "BulkAction", required: true, index: true },
    entityId: { type: String },
    identifier: { type: String },
    status: { type: String, enum: ["success", "failed", "skipped"], required: true, index: true },
    message: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

bulkActionLogSchema.index({ bulkActionId: 1, status: 1 });

export const BulkActionLog = model<IBulkActionLog>("BulkActionLog", bulkActionLogSchema);
