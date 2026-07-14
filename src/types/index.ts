export interface CreateBulkActionInput {
  accountId: string;
  entityType: string;
  actionType: string;
  filter?: Record<string, unknown>;
  ids?: string[];
  updateFields?: Record<string, unknown>;
  scheduledAt?: string;
}

export interface PaginationQuery {
  page?: number;
  limit?: number;
}
