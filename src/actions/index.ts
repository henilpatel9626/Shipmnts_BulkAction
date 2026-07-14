import { actionRegistry } from "./action.registry";
import { ContactBulkUpdateAction } from "./contact/contactBulkUpdate.action";

/**
 * Central registration point. Import this module once at process startup
 * (server.ts and worker.ts both do) so every handler is known to the
 * registry before any request or job is handled.
 *
 * To add a new bulk action:
 *   1. Implement BulkActionHandler in actions/<entity>/<entity><Action>.action.ts
 *   2. Register it below.
 * No other file needs to change.
 */
actionRegistry.register(new ContactBulkUpdateAction());

export { actionRegistry };
