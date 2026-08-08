# Welcome to your Convex functions directory!

Write your Convex functions here.
See https://docs.convex.dev/functions for more.

## HTTP actions in this deployment

`http.ts` exposes the endpoints the Next.js server calls. They are served on the deployment's `.convex.site` domain (not `.convex.cloud`, which serves the client SDK), and every request must send `Authorization: Bearer <CRON_SECRET>` with a JSON body.

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/strategies/sync` | POST | Upsert strategies by type and their scheduled jobs |
| `/strategies/config` | GET | Read back the first user's strategies as `{ strategies: [{ type, enabled, config, cronExpression, nextRun, lastRun, lastError, lastErrorAt }] }`, one entry per strategy row, with the scheduled-job fields `null` when a strategy has no job. `404 { error: "No user configured" }` when no user exists. |
| `/purchases/list` | GET | List purchases, newest first (`?limit=`, default 50) |
| `/purchases/record` | POST | Insert a purchase |
| `/cron/claim-due` | POST | **Claims** due jobs: advances each `nextRun` and stamps an `attemptKey` in one transaction, then returns them hydrated with user and strategy. Optional body `{ limit }` (default 25; the executor passes 1). |
| `/cron/record-execution` | POST | Atomically records one claimed attempt. Body `{ jobId, attemptKey, finalize?, purchase?, failure?, rearmAt? }`; `jobId` and `attemptKey` are required. Tenant and strategy IDs are derived from the claimed job. Repeating the same attempt never inserts a second purchase row, and an exchange order ID cannot change within an attempt. |
| `/ath` | GET | Read the stored all-time high (`{ athAUD: number \| null }`) |
| `/ath` | POST | Raise the stored all-time high; rejects candidates more than 50% above the stored value unless `force: true` |
| `/ath` | DELETE | Reset the stored all-time high: no query string clears it, `?athAUD=183000` sets an exact value |

Set the Next.js `CONVEX_URL` env var to the `.convex.site` URL. `lib/convex-http.ts` rewrites a `.convex.cloud` value to `.convex.site` as a fallback.

Scheduling lives in `crons.ts` (hourly at minute 17 UTC) and calls `cronTrigger.ts`, which invokes `/api/cron` on the app named by the `APP_URL` Convex env var. `CRON_SECRET` and `APP_URL` must both be set on the deployment (`bunx convex env set --prod ...`); if either is missing the trigger logs an error and executes nothing. There is deliberately no Vercel cron - two schedulers would place duplicate orders.

Note that `claimDue` advances `nextRun` **before** any order is placed. That is what makes execution at-most-once, and it is why a claimed-but-unexecuted job is skipped rather than retried: re-running it could place a duplicate order, since the Bitaroo API has no idempotency key.

### `record-execution` failure fields

Three optional fields make failures visible, finalize an attempt, and let a job be re-armed sooner than its next natural run. They exist because the claim advances `nextRun` immediately, so without them a run that failed before placing any order would silently wait a full interval and leave no trace of why.

- **`jobId`** - identifies the claimed job and is always required. The mutation loads this job,
  verifies its current `lastAttemptKey`, and derives purchase ownership from it.
- **`finalize`** - marks the second, post-reconciliation report terminal. Finalized attempts accept
  duplicate reports without changing data. A report with no purchase is terminal automatically.
- **`failure: { error }`** - patches `lastError` / `lastErrorAt` on that job, surfaced by `/strategies/config`. A successful execution **clears** both (sets them to `undefined`), so a stale error never outlives the run that fixed it.
- **`rearmAt`** - a timestamp to move `nextRun` back to. Applied only when it is a finite number, is greater than now, and is **strictly less than** the job's current `nextRun`. `recordOutcome` additionally caps consecutive re-arms at 3 within a 6-hour window (`rearmCount` / `lastRearmAt` on the job, cleared by a successful run), so a failure that cannot heal cannot loop on the hourly cron forever.

Once a purchase exists for the attempt, `rearmAt` is ignored regardless of the caller's failure
claim: that row proves the exchange request was sent. Purchase refinement is monotonic (`pending`
may refine to a terminal status, and `partial` may refine to `filled`), so late reports cannot
downgrade a fill or replace its `orderId`.

The executor only sends `rearmAt` for failures that provably happened **before** the order request was sent; an ambiguous failure (timeout, dropped connection) may have left an order on the exchange and is never retried. Execution reporting itself is idempotent and has a bounded retry; order placement still has none.

Deploy this contract in order: **Convex first, then Next.js**. The new endpoint accepts the old
executor's extra tenant fields, but the old endpoint does not accept the new executor's tenant-free
payload. Roll back in the reverse application order: **Next.js first, then Convex**.

That last condition is the rule to preserve: **`nextRun` only ever moves earlier** here. `claimDue` is the sole path that advances it, inside the transaction that claims the attempt. If `record-execution` could also push `nextRun` forward, a late or duplicated report could postpone or skip a scheduled buy; clamping it to strictly-earlier means a bad `rearmAt` is ignored rather than acted on. Re-arming is safe because the job is only re-run once it is due again, and the claim still gates the order.

After adding or changing a function module or table (for example `athState.ts` and the `athState` table), run `bunx convex dev` or `bunx convex codegen` to regenerate `_generated/api.d.ts` and push the schema, and commit `_generated` - it is checked into the repo so a fresh clone and CI type-check without a Convex login. `/ath` and the `drawdown`/`volatility` strategy rows cannot be written until the schema is pushed, which is why deploys should run `bun run build:deploy` (`convex deploy --cmd 'bun run build'`) so the push happens before the Next app ships.

`/strategies/sync` applies each entry independently and returns `{ success, failed }`, where `failed` lists the strategy types whose writes threw. A type the deployed schema does not know about therefore fails on its own instead of aborting the whole sync and leaving the other strategies half-applied.

A query function that takes two arguments looks like:

```ts
// convex/myFunctions.ts
import { query } from "./_generated/server";
import { v } from "convex/values";

export const myQueryFunction = query({
  // Validators for arguments.
  args: {
    first: v.number(),
    second: v.string(),
  },

  // Function implementation.
  handler: async (ctx, args) => {
    // Read the database as many times as you need here.
    // See https://docs.convex.dev/database/reading-data.
    const documents = await ctx.db.query("tablename").collect();

    // Arguments passed from the client are properties of the args object.
    console.log(args.first, args.second);

    // Write arbitrary JavaScript here: filter, aggregate, build derived data,
    // remove non-public properties, or create new objects.
    return documents;
  },
});
```

Using this query function in a React component looks like:

```ts
const data = useQuery(api.myFunctions.myQueryFunction, {
  first: 10,
  second: "hello",
});
```

A mutation function looks like:

```ts
// convex/myFunctions.ts
import { mutation } from "./_generated/server";
import { v } from "convex/values";

export const myMutationFunction = mutation({
  // Validators for arguments.
  args: {
    first: v.string(),
    second: v.string(),
  },

  // Function implementation.
  handler: async (ctx, args) => {
    // Insert or modify documents in the database here.
    // Mutations can also read from the database like queries.
    // See https://docs.convex.dev/database/writing-data.
    const message = { body: args.first, author: args.second };
    const id = await ctx.db.insert("messages", message);

    // Optionally, return a value from your mutation.
    return await ctx.db.get("messages", id);
  },
});
```

Using this mutation function in a React component looks like:

```ts
const mutation = useMutation(api.myFunctions.myMutationFunction);
function handleButtonPress() {
  // fire and forget, the most common way to use mutations
  mutation({ first: "Hello!", second: "me" });
  // OR
  // use the result once the mutation has completed
  mutation({ first: "Hello!", second: "me" }).then((result) =>
    console.log(result),
  );
}
```

Use the Convex CLI to push your functions to a deployment. See everything
the Convex CLI can do by running `bunx convex -h` in your project root
directory. To learn more, launch the docs with `bunx convex docs`.
