# Welcome to your Convex functions directory!

Write your Convex functions here.
See https://docs.convex.dev/functions for more.

## HTTP actions in this deployment

`http.ts` exposes the endpoints the Next.js server calls. They are served on the deployment's `.convex.site` domain (not `.convex.cloud`, which serves the client SDK), and every request must send `Authorization: Bearer <CRON_SECRET>` with a JSON body.

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/strategies/sync` | POST | Upsert strategies by type and their scheduled jobs |
| `/purchases/list` | GET | List purchases, newest first (`?limit=`, default 50) |
| `/purchases/record` | POST | Insert a purchase |
| `/cron/claim-due` | POST | **Claims** due jobs: advances each `nextRun` and stamps an `attemptKey` in one transaction, then returns them hydrated with user and strategy. Optional body `{ limit }` (default 25; the executor passes 1). |
| `/cron/record-execution` | POST | Records the outcome of a claimed attempt. Body `{ attemptKey, strategyId?, purchase? }` - `attemptKey` is **required**; it no longer takes `jobId` or `nextRun`, because the claim already advanced them. Repeating the same `attemptKey` is a no-op. |
| `/ath` | GET | Read the stored all-time high (`{ athAUD: number \| null }`) |
| `/ath` | POST | Raise the stored all-time high; rejects candidates more than 50% above the stored value unless `force: true` |
| `/ath` | DELETE | Reset the stored all-time high: no query string clears it, `?athAUD=183000` sets an exact value |

Set the Next.js `CONVEX_URL` env var to the `.convex.site` URL. `lib/convex-http.ts` rewrites a `.convex.cloud` value to `.convex.site` as a fallback.

Scheduling lives in `crons.ts` (hourly at minute 17 UTC) and calls `cronTrigger.ts`, which invokes `/api/cron` on the app named by the `APP_URL` Convex env var. `CRON_SECRET` and `APP_URL` must both be set on the deployment (`bunx convex env set --prod ...`); if either is missing the trigger logs an error and executes nothing. There is deliberately no Vercel cron - two schedulers would place duplicate orders.

Note that `claimDue` advances `nextRun` **before** any order is placed. That is what makes execution at-most-once, and it is why a claimed-but-unexecuted job is skipped rather than retried: re-running it could place a duplicate order, since the Bitaroo API has no idempotency key.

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
