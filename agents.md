# agents.md - AI Agent Guidelines for BTC Stacker

Context and guidelines for AI agents working on this codebase.

BTC Stacker is a Next.js + Convex app that places **real money** Bitcoin buy orders on the
Bitaroo exchange (AUD) on a schedule. Read the Safety Invariants section before changing
anything in the execution path - several of them look like ordinary code smells and have
been reintroduced by well-meaning refactors.

**Key principle:** buy-only. Never add sell or withdraw functionality.

**Runtime:** Bun (not Node.js/npm).

> **Auth status (verified 2026-08-10).** The app is behind **WorkOS AuthKit** and fails closed:
> dashboard pages 307 to the IdP, human API routes 401, and `POST /api/settings`,
> `/api/strategies/sync`, `/api/strategies/execute` and `/api/bitaroo/orders` are 405-locked pending
> Phase 2. `/api/cron` stays bearer-authenticated with `CRON_SECRET` and is deliberately **excluded**
> from the AuthKit proxy matcher, so a cookie misconfiguration can never block the scheduler.
> `/api/health` is intentionally open.
>
> Access is an **invite allowlist keyed on the stable WorkOS user id**, never on email. It fails
> closed on unset, empty, malformed or multi-id configuration.
>
> It is still effectively **single-tenant**: one production user exists, `users.getFirst()` survives
> on the legacy credential path, and Phase 3 adoption has not run. Public Convex functions exist now
> (in `convex/tenantQueries.ts`) — they are built with the authenticated builders in
> `convex/tenantAuth.ts`, take no client-supplied user id, and resolve the tenant from
> `ctx.auth.getUserIdentity()`.
>
> See [`MULTI-TENANT-PLAN.md`](./MULTI-TENANT-PLAN.md) before touching auth, credentials or anything
> user-scoped, and do not re-litigate the decisions recorded there without new information.

---

## Safety Invariants

These are load-bearing. Each one exists because its absence caused, or nearly caused, a real
financial loss. Do not "clean up" any of them without understanding why it is there.

### 1. Order placement is NOT idempotent - never retry it

The Bitaroo API accepts **no client order id and no idempotency key** (verified against their
OpenAPI spec: `POST /v1/orders` takes only `orderType, side, price, amount, hidden, tif`).
A re-sent order is a second real purchase, and exchange-side deduplication is impossible.

`BitarooClient.request()` retries idempotent **reads** on 429/502/503/504, timeouts and dropped
connections. `createOrder` passes `{ idempotent: false }`, which narrows retries to **429 only** -
a rate-limited request was provably never executed. Every ambiguous outcome (5xx, client timeout,
dropped connection) surfaces as an error instead of being re-sent, because the exchange may
already have filled the order.

- Never wrap order placement in a generic retrier, workpool, or action-retrier.
- Never widen `isRetryableStatus` for non-idempotent requests.
- Tests guarding this: `tests/order-safety.test.ts`.

### 2. Claim before the side effect - execution is at-most-once

`convex/scheduledJobs.ts:claimDue` is a **mutation** (Convex mutations are transactional and
exactly-once). In one transaction it selects due jobs, advances each `nextRun`, and stamps a
deterministic `attemptKey` of `<jobId>:<previous nextRun>` - all **before** any order is placed.
A concurrent or repeated run therefore sees nothing due and cannot re-place the order.

Consequences to preserve:
- A crash after the exchange accepts an order but before it is recorded yields a **missing
  history row, never a duplicate purchase**. Reconcile from the exchange; do not re-run the job.
- `/cron/record-execution` may move `nextRun` **earlier only** (the `rearmAt` field). If it could
  push `nextRun` forward, a late or duplicated report could postpone or skip a scheduled buy.
- The executor claims **one job at a time** under a 45s budget (`EXECUTION_BUDGET_MS`), inside the
  60s function limit. Claiming a batch would forfeit every unexecuted job in it on a timeout.
- `rearmAt` is only sent for failures that provably happened **before** the order request was sent.

### 3. Exactly one scheduler

Scheduling lives in `convex/crons.ts` (hourly, `minuteUTC: 17`) → `convex/cronTrigger.ts` →
`fetch(APP_URL + "/api/cron")`. `vercel.json` deliberately has **no `crons` block**: two
schedulers would place duplicate orders.

- Never use `crons.interval` here - interval crons also fire **on every deployment**, which would
  place real orders on deploy. Use `crons.hourly` / `crons.daily` / `crons.cron`.
- Minute 17 rather than 0 follows Convex guidance to avoid top-of-hour peak load.

### 4. Money values: 0 and unset both mean "do not buy"

Never write `config.amountAUD || 100`. A falsy fallback treats a deliberate `0` as "unset". This
shipped once and left an enabled DCA strategy that would have placed an unintended $100 order.

- Config fallbacks use `??`, and `executeStrategy` forces `shouldBuy: false` when the resolved
  amount is not a positive finite number.
- An **unset** amount does not invent a default either - it means do not buy.
- The same rule applies in the UI: never `value={x || default}` in an input, and never
  `parseFloat(v) || 0` in an onChange. Both make a stored `0` display as the default and silently
  write `0` when a field is cleared. Keep a raw string draft per field instead.

### 5. Balance checks must include the exchange fee

Required AUD is `amountAUD * (1 + TAKER_FEE_RATE + BALANCE_SAFETY_MARGIN)` (exported from
`lib/bitaroo.ts`). A bare `available < amountAUD` check passes locally and is then rejected by the
exchange. Both `app/api/cron/route.ts` and `app/api/strategies/execute/route.ts` use the constants.

### 6. Never log or expose secrets

Never log decrypted API keys, `CRON_SECRET`, or `ENCRYPTION_KEY`. Sanitize exchange error bodies
before returning them (`sanitizeErrorMessage` in `lib/bitaroo.ts`).

---

## Architecture

### Frontend (Next.js 16 App Router, Turbopack)
- `app/` - pages and API routes
- `components/` - dashboard components and UI primitives
- The browser holds an **encrypted** full API key in `localStorage` under `encryptedApiKey` and
  sends it as the `X-Encrypted-Api-Key` header. Routes decrypt via `decryptApiKeyHeader()` and
  echo key rotations back in `X-Encrypted-Api-Key-Rotated`, which the client must write back.
  **This is legacy and slated for deletion in Phase 2** — it is a bearer capability with no binding
  to an account, so anyone holding the ciphertext can use it. It is no longer reachable anonymously
  (every route now requires a session first), but do not build anything new on it. The replacement
  is `lib/server-credentials.ts`, which resolves credentials server-side from the session identity.

### API routes (`app/api/`)
| Route | Purpose |
|---|---|
| `bitaroo/balance`, `bitaroo/market`, `bitaroo/orders`, `bitaroo/trades` | Bitaroo proxies |
| `strategies/execute` | Run one strategy now (supports `dryRun`) |
| `strategies/sync` | Push strategy configs + schedules to Convex |
| `strategies/config` | Read strategies + live schedule back from Convex |
| `purchases` | GET history / POST record a purchase |
| `cron` | Strategy executor, invoked hourly by the Convex cron |
| `settings` | Validate, encrypt and store exchange credentials |
| `health` | Uptime probe |

### Core libraries (`lib/`)
| File | Purpose |
|---|---|
| `bitaroo.ts` | Typed exchange client, retry policy, fee constants |
| `crypto.ts` | AES-256-GCM with a key ring and ciphertext rotation |
| `market-data.ts` | Price + indicators (SMA, RSI, realized volatility) |
| `ath.ts` | All-time-high resolution, ratcheting, Convex-backed |
| `order-reconciliation.ts` | Derives real fill price/amount/status from trades |
| `scheduler.ts` | Cron parsing and frequency → cron expression |
| `convex-http.ts` | Resolves the Convex **HTTP actions** URL (`.convex.site`) |
| `strategies/*` | Six pure strategy implementations + orchestrator |

### Convex (`convex/`)
`schema.ts`, `http.ts` (HTTP actions), `crons.ts`, `cronTrigger.ts`, `strategies.ts`,
`scheduledJobs.ts`, `purchases.ts`, `users.ts`, `athState.ts`, `validators.ts`, `marketSnapshots.ts`.

- HTTP actions are served on the **`.convex.site`** domain, not `.convex.cloud` (which serves the
  client SDK). Use `getConvexHttpActionsUrl()`; it rewrites `.cloud` → `.site` as a fallback.
- Every HTTP action is authenticated with `Authorization: Bearer $CRON_SECRET`.
- Public Convex functions exist, but ONLY via the authenticated builders in `convex/tenantAuth.ts`
  (see `convex/tenantQueries.ts`). They resolve the tenant from `ctx.auth.getUserIdentity()`, take no
  client-supplied user id, and fail closed on missing identity or an unprovisioned tenant. Everything
  else is `internal*` / `httpAction`. **Never** build a public function with the raw `query` /
  `mutation` / `action` builders — including their `queryGeneric` aliases from `convex/server` or a
  `./_generated/server.js` import path, which an ESLint rule alone does not catch.
- `convex/_generated` **is committed**, so a fresh clone and CI type-check without a Convex login.
  Run `bunx convex codegen` after adding a module, table, or schema field, and commit the result.
- `convex/` is excluded from the root `tsconfig.json`; type-check it separately with
  `bunx tsc -p convex --noEmit`.

### Execution flow
```
convex/crons.ts (hourly :17 UTC)
  └─ internal.cronTrigger.run           fails closed if APP_URL/CRON_SECRET unset
      └─ GET  {APP_URL}/api/cron        Bearer CRON_SECRET
          └─ POST /cron/claim-due       claims 1 job: advances nextRun + stamps attemptKey
              ├─ executeStrategy(...)   pure decision
              ├─ balance check          fee-aware
              ├─ buyWithAUD(...)        REAL ORDER - not retried on ambiguous failure
              ├─ POST /cron/record-execution   purchase recorded immediately (status pending)
              ├─ reconcileOrder(...)    real fill data from /trades
              └─ POST /cron/record-execution   same attemptKey -> upserts the refined row
```

---

## Convex best practices enforced here

- **Never call `Date.now()` inside a query.** Queries are cached and are not re-run as time
  advances, so time-dependent results go stale. Pass `now` as an argument (see `claimDue`), or use
  a status field. `Date.now()` in a **mutation** or **action** is fine.
- Prefer `.withIndex()` over `.collect()` + JS filter for anything on a hot path; a full scan bills
  every document and maximises OCC conflicts. `scheduledJobs.by_enabled_and_nextRun` exists for this.
- `.filter()` on a query buys nothing over filtering in TypeScript - use an index or filter in code.
- Convex `v.object` **rejects unknown keys**. Anything forwarded into a `config` object must be
  filtered to the declared fields first (`sanitizeStrategyConfig` / `convex/validators.ts`).
- Only schedule and `ctx.run*` **internal** functions.

---

## Common tasks

### Adding a strategy
A strategy type appears in more places than is obvious. Update all of them:
1. `lib/strategies/<name>.ts` - a pure `(config, marketData) => { amountAUD, reason, ... }`.
2. `lib/strategies/index.ts` - `StrategyType`, `StrategyConfig`, `executeStrategy` case, exports.
3. Zod enums + config schemas in `app/api/strategies/execute/route.ts` **and** `sync/route.ts`.
4. `convex/schema.ts` (type union + config validator) and `convex/strategies.ts` inline validators.
5. `convex/http.ts` - `STRATEGY_TYPES` and the config sanitizer.
6. `components/dashboard/strategy-card.tsx` and `app/dashboard/strategies/page.tsx` (type union,
   `defaultConfigs`, the saved-config deep merge).
7. `components/dashboard/purchase-history.tsx` label map, and the history page filter.
8. Tests, then `bunx convex codegen` and commit `convex/_generated`.

### Adding an API endpoint
Create `app/api/<path>/route.ts`, validate with Zod, read `X-Encrypted-Api-Key`, decrypt via
`decryptApiKeyHeader()` inside a try/catch (401 on failure), echo the rotation header, and set
`Cache-Control: no-store`.

### Changing the schema
Update `convex/schema.ts`, add functions, run `bunx convex codegen`, commit `_generated`, and
deploy Convex **before** the app ships code that depends on the new shape.

---

## Environment variables

**Next.js side** (Vercel / `.env.local`, see `env.example`):

| Variable | Purpose | Required |
|---|---|---|
| `ENCRYPTION_KEY` | 64-char hex, AES-256-GCM | Yes (or `ENCRYPTION_KEYS` + `ENCRYPTION_PRIMARY_KEY_ID`) |
| `CONVEX_URL` | Convex **HTTP actions** URL (`.convex.site`) | Yes |
| `NEXT_PUBLIC_CONVEX_URL` | Convex client SDK URL (`.convex.cloud`) | Yes |
| `CRON_SECRET` | Authenticates `/api/cron` and all Convex HTTP actions | Yes |
| `ATH_SEED_AUD` | Seeds the stored all-time high past CoinGecko's 365-day limit | Optional |

**Convex side** (`bunx convex env set --prod <NAME> <value>`) - these do **not** live in `.env.local`:

| Variable | Purpose |
|---|---|
| `CRON_SECRET` | Must match the Vercel value; authenticates the HTTP actions |
| `APP_URL` | The deployed app the hourly cron calls, e.g. `https://your-app.vercel.app` |

If either Convex variable is missing, `cronTrigger` logs an error and executes nothing - it fails
closed rather than placing orders.

---

## Testing

```bash
bun test                      # full suite
bun test tests/dca.test.ts    # one file
bun test --watch
```

Tests live in `tests/`: `dca`, `value-averaging`, `moving-average`, `rsi`, `drawdown`,
`volatility`, `strategies`, `market-data`, `crypto`, `bitaroo`, `ath`, `convex-http`,
`order-reconciliation`, `order-safety`, `strategies-config`.

`order-safety.test.ts` guards Safety Invariants 1 and 4 - if it fails, do not "fix" the test.

Mock `global.fetch` with `mock()` from `bun:test` and restore it in a `finally`. Convex handlers
and React components: Convex functions ARE testable via `convex-test` (a dev dependency — see
`tests/tenant-queries-convex.test.ts`), but there is still no React testing library, so component
behaviour is not directly testable. Do not add a test dependency without asking.

### Manual testing
The app talks to the **real** exchange. `dryRun: true` on `/api/strategies/execute` evaluates a
strategy without ordering. Never invoke `/api/cron` with a valid `CRON_SECRET` casually - it claims
jobs and can place real orders.

---

## Dependencies and tooling

- `convex`, `zod`, `cron-parser` (`CronExpressionParser.parse()`), `lucide-react`, `tailwind-merge`.
- `node-cron` and `recharts` were removed as unused - do not reintroduce them; scheduling is
  Convex-side and `cron-parser` does the expression math.
- **ESLint 10 and TypeScript 7 are deliberately held back.** Both are majors that could not be
  verified in the environment where the upgrade was done. Upgrade only where you can actually run
  `eslint` and `next build`.
- Use Bun only: `bun install`, `bun dev`, `bun run build`, `bun add <pkg>`, `bunx convex ...`.
  Do not use npm or yarn.

### Known environment quirks
- `bun install` can hang on a package postinstall script; `bun install --ignore-scripts` completes.
  Symptom: the process sits at ~0% CPU and `bun.lock` is never written.
- `eslint` and `tsc` can be pathologically slow on some machines. Prefix long commands with
  `caffeinate -dims`. If `eslint` cannot run, say so rather than assuming the code is clean.

---

## Deployment

Convex and the Next app deploy separately, and **Convex must go first** whenever the change adds a
table, index, function module, or schema field:

```bash
bunx convex deploy      # push schema + functions
git push                # Vercel builds the app
```

`vercel.json` sets `buildCommand: "bun run build"`, so Vercel does **not** deploy Convex. The
`build:deploy` script (`convex deploy --cmd 'bun run build'`) exists for a combined deploy but
requires `CONVEX_DEPLOY_KEY` in Vercel, which is not currently configured.

After deploying, verify the whole chain without spending money:

```bash
bunx convex run --prod cronTrigger:run '{}'   # returns { triggered, jobsProcessed }
```

---

## Security reminders

1. **Never** add sell or withdraw functionality.
2. **Never** log decrypted API keys or any secret value.
3. **Never** store unencrypted secrets.
4. **Always** validate input with Zod; use `error.issues` (not `error.errors`) for `ZodError`.
5. Treat every Convex HTTP action as internet-reachable - all of them check `CRON_SECRET`.
6. When investigating production, prefer read-only queries. Running a Convex **mutation** against
   `--prod` (for example `claimDue`) can consume a real scheduled run.
