import { Model, FilterQuery, Document } from "mongoose";
import { CreateBulkActionInput } from "../types";

/**
 * Every bulk action (update, delete, email, ...) implements this contract.
 * The queue/worker layer only ever talks to this interface, so adding a new
 * bulk action is: implement + register a handler, nothing else changes.
 */
export interface BulkActionHandler<TDoc extends Document = Document> {
  readonly entityType: string;
  readonly actionType: string;
  readonly model: Model<TDoc>;

  /** Field used to detect duplicate entities within one bulk action, e.g. "email". */
  readonly dedupField?: keyof TDoc & string;

  /** Throws ApiError(400, ...) on invalid payload. */
  validatePayload(input: CreateBulkActionInput): void;

  /** Resolves the request payload into a Mongo filter scoped to the account. */
  buildFilter(input: CreateBulkActionInput): FilterQuery<TDoc>;

  /** Applies the action to a single entity. Throw to mark the entity as failed. */
  processEntity(doc: TDoc, input: CreateBulkActionInput): Promise<void>;
}
