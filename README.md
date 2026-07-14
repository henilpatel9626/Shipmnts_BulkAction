# Bulk Action Platform

A scalable, extensible bulk-action platform for CRM entities. Ships with a
reference **Bulk Update** action for the **Contact** entity; new entities and
actions plug in without touching existing code.

**Full documentation:**
- [ARCHITECTURE.md](ARCHITECTURE.md) — system design, data flow, extensibility model, rate-limiting/dedup/scheduling internals, and known trade-offs
- [API.md](API.md) — complete endpoint reference with request/response examples
- [postman/Bulk-Action-Platform.postman_collection.json](postman/Bulk-Action-Platform.postman_collection.json) — importable collection covering every endpoint

## Architecture

```
Client
  │  POST /api/bulk-actions
  ▼
API (Express)  ──creates BulkAction doc, status=queued/scheduled──▶ MongoDB
  │
  │  enqueues "dispatch" job (delayed if scheduledAt is in the future)
  ▼
Redis (BullMQ)
  │
  ▼
Dispatch Worker
  - resolves the action's filter/ids into a Mongo cursor (never loads
    the full result set into memory → scales to millions of docs)
  - de-dupes on the handler's dedupField (e.g. Contact.email), logging
    duplicates as "skipped"
  - chunks remaining ids into fixed-size batches (BATCH_SIZE, default 500)
  - pushes one "process-batch" job per batch
  ▼
Process Worker (N instances, horizontally scalable)
  - checks the account's rate limit budget for the batch as a whole
  - if over budget: re-queues the entire batch with a delay (no partial
    processing, no dropped entities)
  - otherwise: loads the batch's documents, applies the registered
    action's processEntity() to each, writes one BulkActionLog row per
    entity (success/failed/skipped), and atomically increments the
    BulkAction's counters
  - once processedCount reaches totalEntities, marks the action "completed"
```

**Two-stage queue design** (dispatch → process) is what makes this handle a
million-row action without blocking the API request or loading a million
ids into one process's memory: the API only ever creates a document and
enqueues a small "go resolve this" job.

**Horizontal scaling**: run as many `npm run start:worker` processes as you
want (separate containers/machines). BullMQ workers pull from the same
Redis-backed queues, so throughput scales linearly with worker count. The
API process and worker process are already split (`server.ts` vs
`worker.ts`) so they scale independently.

### Extensibility (adding a new bulk action)

Every action implements `BulkActionHandler` ([src/actions/action.interface.ts](src/actions/action.interface.ts)):

```ts
interface BulkActionHandler<TDoc> {
  entityType: string;        // e.g. "Contact"
  actionType: string;        // e.g. "update", "delete"
  model: Model<TDoc>;
  dedupField?: string;       // optional, drives de-duplication
  validatePayload(input): void;
  buildFilter(input): FilterQuery<TDoc>;
  processEntity(doc, input): Promise<void>;
}
```

To add, say, a "Company bulk delete":

1. Create `src/actions/company/companyBulkDelete.action.ts` implementing the
   interface above (`entityType = "Company"`, `actionType = "delete"`).
2. Register it in [src/actions/index.ts](src/actions/index.ts):
   `actionRegistry.register(new CompanyBulkDeleteAction())`.

Nothing in the queue, worker, controller, or route layer changes — they all
talk to `actionRegistry.get(entityType, actionType)`, not to concrete
handlers. This is the "modular design / code reusability" requirement.

## Tech stack

| Concern            | Choice                     | Why |
|---------------------|----------------------------|-----|
| Language / runtime  | TypeScript + Node.js       | Type safety on a growing action registry; huge ecosystem for both HTTP and queueing |
| API framework       | Express                    | Minimal, unopinionated, easy to reason about at scale |
| Database             | MongoDB (Mongoose)         | Schema-flexible — plays well with an entity-agnostic platform where each entity has different fields; cursors stream millions of docs without loading them into memory |
| Queue / batching     | BullMQ (Redis)             | Built-in batching via job payloads, delayed jobs (→ scheduling), retries with backoff, and horizontal scaling across worker processes for free |
| Validation           | Zod                        | Typed request validation with minimal boilerplate |
| Logging              | Pino                       | Structured, low-overhead JSON logging suitable for aggregation in production |

## Setup

```bash
# 1. Start MongoDB + Redis
docker compose up -d

# 2. Install dependencies
npm install

# 3. Configure environment
cp .env.example .env

# 4. Seed demo data (imports data/sample-contacts.csv, incl. 2 duplicate
#    emails to exercise de-duplication)
npm run seed -- --accountId=acc_demo

#    Or generate synthetic data for load testing:
npm run seed -- --accountId=acc_demo --count=5000 --reset

# 5. Run the API and the worker in separate terminals
npm run dev            # API on http://localhost:4000
npm run dev:worker     # dispatch + process workers
```

## API

Base path: `/api`

| Method | Path                          | Description |
|--------|--------------------------------|--------------|
| POST   | `/bulk-actions`                | Create a bulk action (see body below) |
| GET    | `/bulk-actions`                | List bulk actions (`?accountId=&status=&entityType=&page=&limit=`) |
| GET    | `/bulk-actions/:actionId`      | Get one bulk action's details/status |
| GET    | `/bulk-actions/:actionId/stats`| Summary: total/processed/success/failure/skipped + progress % |
| GET    | `/bulk-actions/:actionId/logs` | Per-entity logs (`?status=success\|failed\|skipped&page=&limit=`) |
| GET    | `/contacts`                    | List seeded contacts (demo/verification helper) |

**Create a bulk action (filter-based):**

```json
POST /api/bulk-actions
{
  "accountId": "acc_demo",
  "entityType": "Contact",
  "actionType": "update",
  "filter": { "status": "lead" },
  "updateFields": { "status": "customer" }
}
```

**Or target explicit ids:**

```json
{
  "accountId": "acc_demo",
  "entityType": "Contact",
  "actionType": "update",
  "ids": ["<contactId1>", "<contactId2>"],
  "updateFields": { "status": "inactive" }
}
```

**Or schedule it for later** (bonus — see below) by adding:

```json
{ "scheduledAt": "2026-11-22T23:15:00.000Z" }
```

A ready-to-import Postman collection covering every endpoint (including a
test script that captures `actionId` for chained requests) is at
[postman/Bulk-Action-Platform.postman_collection.json](postman/Bulk-Action-Platform.postman_collection.json).

## Optional enhancements — status & design

All three are **implemented**, not just documented:

### Rate limiting

- Each `BulkAction` carries an `accountId`. [src/services/rateLimiter.service.ts](src/services/rateLimiter.service.ts)
  implements a **Redis fixed-window counter** keyed
  `ratelimit:{accountId}:{currentMinuteBucket}`.
- The process worker calls `consume(accountId, batch.length)` **before**
  touching a batch. If the account is over its budget
  (`RATE_LIMIT_PER_MINUTE`, default 10,000/min), the increment is rolled
  back and the *entire batch* is re-queued with a 10s delay — no partial
  processing, no entity silently dropped.
- Because the counter lives in Redis, the limit holds globally across every
  horizontally-scaled worker process, not per-instance.

### De-duplication

- Handlers declare an optional `dedupField` (Contact's is `"email"`).
- The **dispatch worker** streams matching documents via a Mongo cursor and
  keeps an in-memory `Set` of seen values for that field *within a single
  bulk action*. The first occurrence of an email is queued for processing;
  every subsequent occurrence is written straight to `BulkActionLog` with
  `status: "skipped"` and `message: "Duplicate email"` — it never reaches
  the process queue.
- `GET /bulk-actions/:actionId/logs?status=skipped` surfaces exactly which
  entities were skipped and why.

### Scheduling

- `POST /bulk-actions` accepts an optional `scheduledAt` ISO timestamp.
- If it's in the future, the `BulkAction` is created with `status:
  "scheduled"` and the initial "dispatch" job is enqueued with BullMQ's
  native `delay` option (`scheduledAt - now` ms) — Redis holds the job and
  releases it to a worker at the right time, no polling/cron needed.
- If `scheduledAt` is omitted or in the past, the action runs immediately
  (`status: "queued"`).

## Logging & statistics

- Every processed entity gets exactly one `BulkActionLog` row
  (`success` / `failed` / `skipped`, with an error `message` on failure).
- `BulkAction` keeps running counters (`processedCount`, `successCount`,
  `failureCount`, `skippedCount`) updated atomically (`$inc`) as each batch
  finishes, so `GET /bulk-actions/:actionId/stats` reflects real-time
  progress while the action is still running — this is what backs "ongoing
  / completed / queued" status and progress-tracking in the UI requirements.

## Error handling

- Per-entity failures are caught inside the process worker and logged —
  they never abort the batch or the action.
- Batch-level failures (e.g. a transient DB error) are retried by BullMQ
  (`attempts: 3`, exponential backoff) before landing in the dead-letter
  state, visible via BullMQ's own tooling.
- Request validation errors return `400` with field-level details (Zod);
  unknown routes return `404`; unexpected errors are logged and return a
  generic `500` (no internal details leaked to clients).

## Load testing

```bash
npm run seed -- --accountId=acc_load --count=50000 --reset
# then fire a bulk update against acc_load and watch:
# GET /api/bulk-actions/:actionId/stats
```

Scale throughput by running more worker processes: `npm run start:worker`
in additional terminals/containers — they share the same Redis queues.
