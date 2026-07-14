import { Schema, model, Document } from "mongoose";

export interface IContact extends Document {
  accountId: string;
  name: string;
  email: string;
  age?: number;
  status: "lead" | "customer" | "inactive";
  createdAt: Date;
  updatedAt: Date;
}

const contactSchema = new Schema<IContact>(
  {
    accountId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    age: { type: Number, min: 0, max: 150 },
    status: { type: String, enum: ["lead", "customer", "inactive"], default: "lead" },
  },
  { timestamps: true }
);

// Every bulk scan is scoped by accountId; email lookups back it for dedup/update flows.
contactSchema.index({ accountId: 1, email: 1 });
contactSchema.index({ accountId: 1, status: 1 });

export const Contact = model<IContact>("Contact", contactSchema);
