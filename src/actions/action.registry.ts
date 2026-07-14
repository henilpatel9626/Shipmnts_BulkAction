import { ApiError } from "../utils/apiError";
import { BulkActionHandler } from "./action.interface";

class ActionRegistry {
  private handlers = new Map<string, BulkActionHandler<any>>();

  private key(entityType: string, actionType: string): string {
    return `${entityType.toLowerCase()}:${actionType.toLowerCase()}`;
  }

  register(handler: BulkActionHandler<any>): void {
    const key = this.key(handler.entityType, handler.actionType);
    if (this.handlers.has(key)) {
      throw new Error(`A handler for '${key}' is already registered`);
    }
    this.handlers.set(key, handler);
  }

  get(entityType: string, actionType: string): BulkActionHandler<any> {
    const handler = this.handlers.get(this.key(entityType, actionType));
    if (!handler) {
      throw new ApiError(
        400,
        `No bulk action handler registered for entityType='${entityType}' actionType='${actionType}'`
      );
    }
    return handler;
  }

  list(): Array<{ entityType: string; actionType: string }> {
    return Array.from(this.handlers.values()).map((h) => ({
      entityType: h.entityType,
      actionType: h.actionType,
    }));
  }
}

export const actionRegistry = new ActionRegistry();
