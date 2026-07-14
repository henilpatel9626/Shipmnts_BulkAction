# API Reference — Bulk Action Platform

Base URL (local dev): `http://localhost:4000/api`

All responses are JSON. All successful responses include `"success": true`;
all error responses include `"success": false` and a `message`. There is no
authentication layer in this scope — `accountId` is a plain request field,
not derived from a token.

## Conventions

**Pagination** — endpoints that return lists accept `page` (default `1`)
and `limit` (default varies, capped per-endpoint) and respond with:

```json
{ "success": true, "data": [ ... ], "total": 42, "page": 1, "limit": 20 }
```

**Errors** — all errors share one shape:

```json
{ "success": false, "message": "human-readable reason", "details": { /* optional, e.g. Zod field errors */ } }
```

| Status | Meaning |
|---|---|
| `400` | Validation failure (bad body shape, invalid id, unsupported field) |
| `404` | Resource not found |
| `500` | Unexpected server error (logged server-side; details not leaked to the client) |

---

## `GET /health`

Liveness check.

**Response `200`**
```json
{ "success": true, "status": "ok" }
```

---

## `POST /bulk-actions`

Creates a bulk action. Returns immediately — the action is processed
asynchronously by the worker tier.

### Request body

| Field | Type | Required | Notes |
|---|---|---|---|
| `accountId` | string | ✅ | Tenant identifier; drives rate limiting |
| `entityType` | string | ✅ | Must have a registered handler, e.g. `"Contact"` |
| `actionType` | string | ✅ | Must have a registered handler, e.g. `"update"` |
| `filter` | object | one of `filter`/`ids` | Mongo-style filter, merged with `accountId` scoping |
| `ids` | string[] | one of `filter`/`ids` | Explicit target entity ids |
| `updateFields` | object | ✅ (for `update` actions) | Validated against the handler's allow-list |
| `scheduledAt` | ISO datetime string | optional | If in the future, the action starts as `scheduled` and fires automatically at that time |

### Example — bulk update by filter

```bash
curl -X POST http://localhost:4000/api/bulk-actions \
  -H "Content-Type: application/json" \
  -d '{
    "accountId": "acc_demo",
    "entityType": "Contact",
    "actionType": "update",
    "filter": { "status": "lead" },
    "updateFields": { "status": "customer" }
  }'
```

### Example — bulk update by explicit ids, scheduled

```json
{
  "accountId": "acc_demo",
  "entityType": "Contact",
  "actionType": "update",
  "ids": ["66f1...", "66f2..."],
  "updateFields": { "status": "inactive" },
  "scheduledAt": "2026-11-22T23:15:00.000Z"
}
```

### Response `201`

```json
{
  "success": true,
  "data": {
    "_id": "66f0c1...",
    "accountId": "acc_demo",
    "entityType": "Contact",
    "actionType": "update",
    "status": "queued",
    "filter": { "status": "lead" },
    "ids": [],
    "updateFields": { "status": "customer" },
    "totalEntities": 0,
    "processedCount": 0,
    "successCount": 0,
    "failureCount": 0,
    "skippedCount": 0,
    "createdAt": "2026-07-13T11:14:43.736Z",
    "updatedAt": "2026-07-13T11:14:43.736Z"
  }
}
```

`totalEntities` is `0` at creation time — it's populated once the dispatch
worker resolves the filter (typically within milliseconds).

### Errors

- `400` — missing `accountId`/`entityType`/`actionType`, neither `filter`
  nor `ids` provided, `updateFields` empty, an update field not on the
  handler's allow-list, or `scheduledAt` not a valid ISO datetime.

---

## `GET /bulk-actions`

Lists bulk actions, most recent first.

### Query params

| Param | Notes |
|---|---|
| `accountId` | filter by tenant |
| `status` | `scheduled\|queued\|processing\|completed\|failed\|cancelled` |
| `entityType` | e.g. `Contact` |
| `page`, `limit` | pagination (`limit` capped at 100) |

### Example

```bash
curl "http://localhost:4000/api/bulk-actions?accountId=acc_demo&status=completed&page=1&limit=20"
```

Response shape matches the [pagination convention](#conventions), `data`
being an array of `BulkAction` objects (same shape as the create response).

---

## `GET /bulk-actions/{actionId}`

Full detail for one bulk action.

```bash
curl http://localhost:4000/api/bulk-actions/66f0c1...
```

**Response `200`** — `{ "success": true, "data": <BulkAction> }`

**Errors**: `400` if `actionId` isn't a valid ObjectId, `404` if not found.

---

## `GET /bulk-actions/{actionId}/stats`

Summary counts and progress — the primary endpoint for polling an
in-flight action.

```bash
curl http://localhost:4000/api/bulk-actions/66f0c1.../stats
```

**Response `200`**
```json
{
  "success": true,
  "data": {
    "actionId": "66f0c1...",
    "status": "completed",
    "totalEntities": 20000,
    "processedCount": 20000,
    "successCount": 20000,
    "failureCount": 0,
    "skippedCount": 0,
    "progressPercent": 100,
    "startedAt": "2026-07-13T13:14:15.758Z",
    "completedAt": "2026-07-13T13:15:08.275Z"
  }
}
```

---

## `GET /bulk-actions/{actionId}/logs`

Per-entity outcome log, filterable and paginated — backs the "log
retrieval" requirement.

### Query params

| Param | Notes |
|---|---|
| `status` | `success\|failed\|skipped` |
| `page`, `limit` | pagination (`limit` capped at 200) |

```bash
curl "http://localhost:4000/api/bulk-actions/66f0c1.../logs?status=skipped"
```

**Response `200`**
```json
{
  "success": true,
  "data": [
    {
      "_id": "66f0c2...",
      "bulkActionId": "66f0c1...",
      "entityId": "66f0a1...",
      "identifier": "alice.johnson@example.com",
      "status": "skipped",
      "message": "Duplicate email",
      "createdAt": "2026-07-13T11:14:43.956Z"
    }
  ],
  "total": 2,
  "page": 1,
  "limit": 50
}
```

---

## `GET /contacts`

Read-only helper for inspecting/verifying seeded data — not part of the
core bulk-action surface, but useful for confirming updates actually
landed.

### Query params

`accountId`, `status` (`lead|customer|inactive`), `page`, `limit` (capped
at 100).

```bash
curl "http://localhost:4000/api/contacts?accountId=acc_demo&status=customer&limit=20"
```

**Response `200`** — paginated array of `{ _id, accountId, name, email, age, status, createdAt, updatedAt }`.

---

## Rate limiting behavior

Not a separate endpoint, but observable behavior: if the account submits
enough entities to exceed `RATE_LIMIT_PER_MINUTE` (default 10,000/min)
within the same 60-second window, excess batches are transparently
re-queued rather than rejected — the client never sees a `429`; the action
simply takes longer to reach `completed`, visible via the `/stats`
endpoint's `processedCount` stalling and then resuming.

