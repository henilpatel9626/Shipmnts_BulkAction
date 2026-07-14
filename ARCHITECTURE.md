# System Architecture — Bulk Action Platform

## 1. Problem statement

CRM operators need to apply the same change — e.g. "set status to `customer`
for 50,000 contacts" — without the request blocking, without losing partial
progress on failure, and without one bad account starving the rest of the
system. The platform needs to:

- Accept a bulk action request and return immediately (never block on the
  actual work)
- Process potentially millions of entities without loading them all into
  memory
- Survive partial failures (a bad record shouldn't abort the whole batch)
- Be fair across tenants (one account can't monopolize throughput)
- Be trivial to extend to new entities and new action types

Everything below follows from those five constraints.

## 2. High-level architecture

```
                          ┌──────────────┐
   Client / Postman ────▶│  Express API  │──────┐
                          └──────────────┘      │ 1. persist BulkAction (status=queued/scheduled)
                                                 │ 2. enqueue "dispatch" job (delayed if scheduled)
                                                 ▼
                                          ┌─────────────┐
                                          │  MongoDB    │◀────────────────────┐
                                          └─────────────┘                     │
                                                 ▲                            │
                          ┌──────────────────────┴──────────┐                │
                          │         Redis (BullMQ)           │                │
                          │  ┌────────────┐  ┌─────────────┐│                │
                          │  │  dispatch  │  │   process   ││                │
                          │  │   queue    │  │    queue    ││                │
                          │  └────────────┘  └─────────────┘│                │
                          └──────────────────────┬───────────┘                │
                                                  │                            │
                    ┌─────────────────────────────┴────────────────────┐       │
                    ▼                                                  ▼       │
           ┌─────────────────┐                              ┌──────────────────┐
           │ Dispatch Worker  │                              │  Process Worker   │
           │ (N instances)    │                              │  (N instances)    │
           │                  │                              │                    │
           │ • cursor-stream  │                              │ • rate-limit check │
           │   matching docs  │                              │   (per accountId)  │
           │ • de-dup on the  │──── enqueue batches ────────▶│ • apply the action │
           │   fly            │                              │ • write logs ──────┼──▶ BulkActionLog
           │ • chunk into     │                              │ • $inc counters ───┼──▶ BulkAction
           │   batches         │                              │   on BulkAction    │
           └─────────────────┘                              └──────────────────┘
```

Two Node process *types* run this system:

| Process | Entry point | Responsibility | Scales by |
|---|---|---|---|
| API server | `src/server.ts` | Accept requests, read state, never does the work itself | adding more API instances behind a load balancer |
| Worker | `src/worker.ts` | Runs both the dispatch and process BullMQ workers | running more worker processes/containers |

Both connect to the same MongoDB and Redis, so they can be deployed,
restarted, and scaled completely independently.

## 3. Why a two-stage queue (dispatch → process)

A single-stage design — "enqueue one job per bulk action, let a worker loop
over all matching entities inside that job" — breaks down at scale: one job
holding a million entity IDs in memory is both a memory risk and a single
point of failure (if that worker crashes at entity 900,000, everything
restarts from zero).

Splitting into two stages fixes both problems:

1. **Dispatch** resolves the filter into concrete entity IDs using a MongoDB
   **cursor** (`Model.find(filter).lean().cursor()`), so memory usage stays
   flat regardless of result-set size. It de-duplicates as it streams, and
   emits fixed-size batches (`BATCH_SIZE`, default 500) as independent jobs.
2. **Process** handles exactly one batch. If a process job fails, BullMQ
   retries *only that batch* (3 attempts, exponential backoff) — the other
   399,500 entities already processed are untouched.

This is also what makes horizontal scaling straightforward: batches are
independent units of work, so adding more process-worker instances linearly
increases throughput with no coordination needed beyond what BullMQ/Redis
already provides.

## 4. Data model

### `BulkAction` (one document per bulk action request)

| Field | Type | Notes |
|---|---|---|
| `accountId` | string | Tenant identifier — drives rate limiting |
| `entityType` / `actionType` | string | Looked up in the action registry, e.g. `Contact` / `update` |
| `status` | enum | `scheduled → queued → processing → completed \| failed \| cancelled` |
| `filter` / `ids` | object / string[] | How target entities are selected (mutually exclusive in practice) |
| `updateFields` | object | Fields to apply, validated against an allow-list per handler |
| `scheduledAt` | Date? | If set and in the future, dispatch is delayed to this time |
| `totalEntities` | number | Set once by the dispatch worker after resolving the filter |
| `processedCount` / `successCount` / `failureCount` / `skippedCount` | number | Incremented atomically (`$inc`) as batches complete |
| `startedAt` / `completedAt` | Date? | Set by the dispatch/process workers |

### `BulkActionLog` (one document per entity outcome)

| Field | Type | Notes |
|---|---|---|
| `bulkActionId` | ObjectId | FK to `BulkAction` |
| `entityId` | string | The affected entity's `_id` |
| `identifier` | string? | Human-readable identifier (e.g. email) for quick scanning |
| `status` | enum | `success \| failed \| skipped` |
| `message` | string? | Error reason, or skip reason (e.g. `"Duplicate email"`) |

### `Contact` (the reference entity for this assignment)

`accountId`, `name`, `email`, `age`, `status (lead\|customer\|inactive)` —
intentionally minimal per the assignment's scope note; the architecture does
not assume anything Contact-specific outside `src/actions/contact/`.

## 5. Extensibility model

Every bulk action implements one interface
(`src/actions/action.interface.ts`):

```ts
interface BulkActionHandler<TDoc> {
  entityType: string;
  actionType: string;
  model: Model<TDoc>;
  dedupField?: string;
  validatePayload(input): void;
  buildFilter(input): FilterQuery<TDoc>;
  processEntity(doc, input): Promise<void>;
}
```

Handlers are registered once, at process startup
(`src/actions/index.ts`):

```ts
actionRegistry.register(new ContactBulkUpdateAction());
```

The queue layer, workers, controllers, and routes never reference a
concrete handler — they all resolve behavior via
`actionRegistry.get(entityType, actionType)`. Adding "Company bulk delete"
is: write `CompanyBulkDeleteAction implements BulkActionHandler`, register
it. No other file changes. This is the mechanism behind the "modular
design / code reusability" requirement.

## 6. Reliability & error handling

- **Per-entity isolation**: a `try/catch` around each entity inside a batch
  means one bad record becomes a `failed` log row, not a crashed batch.
- **Batch-level retries**: BullMQ retries a failed batch job up to 3 times
  with exponential backoff before it lands in the failed-job state (visible
  via BullMQ tooling) — transient DB/network errors self-heal without
  operator intervention.
- **No orphaned records**: if enqueueing the initial dispatch job fails
  (e.g. Redis hiccup), `createBulkAction` deletes the just-created
  `BulkAction` document rather than leaving a permanently-`queued` record
  with no job behind it.
- **Idempotent counters**: progress is tracked via MongoDB's atomic `$inc`,
  so concurrent batch completions from multiple worker processes never race
  or lose updates.
- **Validation boundary**: Zod validates the request shape at the API edge;
  each handler additionally validates its own semantics (e.g. Contact only
  allows updating `name/email/age/status`) before anything is queued.

## 7. Rate limiting design

**Algorithm**: fixed window counter in Redis, keyed
`ratelimit:{accountId}:{currentMinuteBucket}`.

- Before a process worker touches a batch, it calls
  `consume(accountId, batch.length)`, which does an atomic `INCRBY` against
  the current minute's key.
- If the result exceeds `RATE_LIMIT_PER_MINUTE` (default 10,000), the
  increment is rolled back (`DECRBY`) and the **entire batch** is
  re-queued with a 10s delay — never partially processed.
- Because the counter lives in Redis rather than in-process memory, the
  limit is enforced correctly across every horizontally-scaled worker
  instance, not per-instance.

**Why fixed window over sliding window / token bucket**: fixed window is
O(1) per check (one `INCRBY`), needs no background sweeper, and is
sufficiently accurate at the batch granularity this system operates at (the
worst case — a burst at a window boundary — is bounded by one batch size,
500 entities, which is an acceptable trade-off against the implementation
simplicity). A token-bucket or sliding-log approach would smooth that edge
case at the cost of more Redis round-trips per batch.

## 8. De-duplication design

Handlers optionally declare a `dedupField` (Contact's is `email`). The
**dispatch worker** keeps an in-memory `Set` of seen values *for the
duration of one dispatch run* while streaming the cursor: the first
occurrence of a value is queued for processing, every subsequent occurrence
is written directly to `BulkActionLog` with `status: "skipped"` and never
reaches the process queue at all — so a duplicate costs one log write, not
a wasted update.

This is intentionally scoped per-bulk-action, not global: re-running the
same bulk action later is expected to re-evaluate the current state of the
data, not remember prior runs.

## 9. Scheduling design

`scheduledAt` (ISO timestamp) on the create request causes the initial
dispatch job to be enqueued with BullMQ's native `delay` option
(`scheduledAt - now` in ms). Redis holds the delayed job and a worker picks
it up automatically once it becomes due — no polling loop, no cron job,
and it survives worker restarts because the job lives in Redis, not in
process memory.

## 10. Tech stack rationale

| Concern | Choice | Why |
|---|---|---|
| Language/runtime | TypeScript + Node.js | Type safety across a growing action registry; first-class support in both the HTTP and queueing ecosystems |
| API framework | Express | Minimal surface area, predictable behavior at scale |
| Database | MongoDB | Schema flexibility suits an entity-agnostic platform where each entity has different fields; native cursor streaming is a direct fit for the dispatch worker's memory constraint |
| Queue | BullMQ (Redis) | Batching, delayed jobs (→ scheduling), retries with backoff, and horizontal scaling across worker processes, all built in — reimplementing this on raw Redis would be redoing BullMQ |
| Validation | Zod | Typed schema validation with minimal boilerplate |
| Logging | Pino | Structured JSON logs, low overhead, production-appropriate |

## 11. Known trade-offs and what would change at larger scale

Being direct about the edges of this design, since a take-home is a poor
place to over-engineer:

- **Rate limiter precision**: the fixed-window approach allows a burst of
  up to ~2x the limit at a window boundary. At genuine production scale
  I'd move to a sliding-window log or a leaky-bucket implemented as a Redis
  Lua script for tighter guarantees.
- **De-dup is per-run, in-memory**: fine at the "thousands to low
  millions" scale this assignment targets. At much larger scale, a
  Bloom filter or a `$group` aggregation pass before dispatch would avoid
  holding a growing `Set` in the dispatch worker's memory.
- **No dead-letter queue surfacing**: BullMQ retries and eventually parks
  failed jobs, but this system doesn't yet expose a "failed batches" view
  beyond BullMQ's own tooling — a production version would want an
  endpoint/alert for that.
- **Single Mongo instance assumed**: horizontal scaling here is about the
  worker tier; genuinely massive entity counts would also want the entity
  collections sharded, which the cursor-based dispatch approach is
  compatible with but wasn't necessary to implement for this scope.
