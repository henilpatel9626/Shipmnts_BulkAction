import { FilterQuery } from "mongoose";
import { Contact, IContact } from "../../models/contact.model";
import { CreateBulkActionInput } from "../../types";
import { ApiError } from "../../utils/apiError";
import { BulkActionHandler } from "../action.interface";

const UPDATABLE_FIELDS = ["name", "email", "age", "status"] as const;

/**
 * Bulk Update for the "Contact" entity. This is the reference implementation
 * for the extensibility model: a new handler (e.g. Contact "delete", or
 * Company "update") is just another file like this one, registered once.
 */
export class ContactBulkUpdateAction implements BulkActionHandler<IContact> {
  readonly entityType = "Contact";
  readonly actionType = "update";
  readonly model = Contact;
  readonly dedupField = "email" as const;

  validatePayload(input: CreateBulkActionInput): void {
    if (!input.accountId) {
      throw new ApiError(400, "accountId is required");
    }
    if (!input.updateFields || Object.keys(input.updateFields).length === 0) {
      throw new ApiError(400, "updateFields must contain at least one field to update");
    }
    if (!input.filter && !(input.ids && input.ids.length > 0)) {
      throw new ApiError(400, "Either 'filter' or 'ids' must be provided to select target entities");
    }

    for (const field of Object.keys(input.updateFields)) {
      if (!UPDATABLE_FIELDS.includes(field as (typeof UPDATABLE_FIELDS)[number])) {
        throw new ApiError(400, `Field '${field}' is not updatable on Contact`);
      }
    }

    const age = input.updateFields.age;
    if (age !== undefined && (typeof age !== "number" || age < 0 || age > 150)) {
      throw new ApiError(400, "'age' must be a number between 0 and 150");
    }
  }

  buildFilter(input: CreateBulkActionInput): FilterQuery<IContact> {
    if (input.ids && input.ids.length > 0) {
      return { _id: { $in: input.ids }, accountId: input.accountId };
    }
    return { accountId: input.accountId, ...(input.filter ?? {}) };
  }

  async processEntity(doc: IContact, input: CreateBulkActionInput): Promise<void> {
    Object.assign(doc, input.updateFields);
    await doc.save();
  }
}
