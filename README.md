# BTC Stacker

Automated Bitcoin accumulation app for Bitaroo Exchange using six configurable strategies.

## Features

- **6 Accumulation Strategies:**
  - Dollar Cost Averaging (DCA) - Fixed amount at regular intervals
  - Value Averaging - Adjust purchases to meet target portfolio growth
  - 200-Day Moving Average - Buy more when price is below the MA
  - RSI Strategy - Increase purchases when oversold
  - Drawdown Buying - Buy more the further Bitcoin is below its all-time high
  - Volatility Scaling - Buy more when the market is unusually turbulent

- **Bitaroo Integration:** Direct API connection to Australia's Bitcoin exchange
- **Encrypted credentials:** Exchange credentials are AES-256-GCM encrypted at rest; the current
  production migration keeps credential writes locked while server-only tenant custody is reviewed
- **Buy-Only application:** BTC Stacker rejects sell and withdrawal operations, but a leaked Bitaroo
  key could still be used outside the app; use a withdrawal-disabled key
- **Scheduled execution:** Automated purchases continue; manual execution stays locked during the
  authentication and tenancy migration

## Quick Start

### 1. Install Bun (if not installed)

```bash
curl -fsSL https://bun.sh/install | bash
```

### 2. Install Dependencies

```bash
bun install
```

### 3. Configure Environment

Copy the example environment file and fill in your values:

```bash
cp env.example .env.local
```

Required environment variables (see `env.example` for details):

```bash
# Generate a 64-character hex key for encryption
ENCRYPTION_KEY=$(openssl rand -hex 32)

# Convex HTTP actions URL (server-side) - note the .convex.site domain
CONVEX_URL=https://your-project.convex.site

# Convex database URL (client-side SDK) - .convex.cloud domain
NEXT_PUBLIC_CONVEX_URL=https://your-project.convex.cloud

# Secret for cron job authentication
CRON_SECRET=$(openssl rand -hex 32)

# WorkOS AuthKit production/staging application values
WORKOS_CLIENT_ID=client_...
WORKOS_API_KEY=sk_...
WORKOS_COOKIE_PASSWORD=$(openssl rand -base64 32)
WORKOS_COOKIE_SAMESITE=strict
NEXT_PUBLIC_WORKOS_REDIRECT_URI=http://localhost:3000/callback

# Exactly one stable owner subject until tenant routing ships
WORKOS_ALLOWED_USER_IDS=user_...
```

Convex HTTP actions (the routes in `convex/http.ts`) are served on the deployment's `.convex.site` domain, while the client SDK uses `.convex.cloud`. If `CONVEX_URL` is set to a `.convex.cloud` URL the app auto-rewrites it to `.convex.site` as a fallback.

### 4. Set Up Convex Database

```bash
bunx convex dev
```

Follow the prompts to create a new Convex project or link an existing one. This also pushes the schema and regenerates `convex/_generated`, which is required after any new table, function module, or schema field (the most recent additions are `convex/validators.ts`, the loosened `strategies.config` validator, and the `lastError`/`lastErrorAt`/`rearmCount`/`lastRearmAt` fields on `scheduledJobs`). Run `bunx convex codegen` if you only need the generated types refreshed.

### 5. Run Development Server

```bash
bun dev
```

Open [http://localhost:3000](http://localhost:3000)

### 6. Bitaroo connection status

General credential connection is intentionally unsupported while Settings and tenant credential
writes are locked. Do not use the pre-migration single-owner legacy installer as a self-host or
tenant-onboarding flow. The reviewed cutover remains tracked in
[`MULTI-TENANT-PLAN.md`](./MULTI-TENANT-PLAN.md); no second user may connect a key until Bitaroo
confirms withdrawal-disabled order keys and the legal/external gates are complete.

## Strategies Explained

### Dollar Cost Averaging (DCA)

The simplest strategy. Buy a fixed AUD amount at regular intervals regardless of price.

**Best for:** Beginners, passive investors, reducing timing risk

**Config:**
- Amount (AUD): How much to buy each time
- Frequency: Daily, weekly, or monthly

### Value Averaging

Dynamically adjusts purchase amounts to meet a target portfolio growth rate. Buys more when prices drop, less when prices rise.

**Best for:** Active investors who want to optimize entry prices

**Config:**
- Target Growth (AUD): Desired portfolio increase per period
- Frequency: Daily, weekly, or monthly

### 200-Day Moving Average

Applies a multiplier when Bitcoin's price is below its 200-day moving average - a historically bullish signal.

**Best for:** Technical traders, accumulating during dips

**Config:**
- Base Amount (AUD): Standard purchase amount
- Multiplier: Factor when below MA (e.g., 2x means double purchases)

### RSI Strategy

Uses the Relative Strength Index to identify oversold conditions and increase purchases accordingly.

**Best for:** Technical traders, buying fear

**Config:**
- Base Amount (AUD): Standard purchase amount
- RSI Thresholds: Multipliers for different RSI levels
  - Below 30: Extreme oversold (default 2x)
  - Below 40: Oversold (default 1.5x)
  - Below 50: Mild oversold (default 1.2x)

### Drawdown Buying

Buys a tiered multiple of the base amount the further Bitcoin trades below its all-time high. The deeper the drawdown, the larger the purchase.

**Best for:** Accumulating through bear markets and capitulation

**Config:**
- Base Amount (AUD): Standard purchase amount
- Drawdown Tiers: Multipliers for how far price sits below the ATH
  - 15% or more below: default 1.5x
  - 30% or more below: default 2x
  - 50% or more below: default 3x
  - 70% or more below: default 4x

The all-time high is tracked as a running maximum stored in Convex, seeded from the last 365 days of CoinGecko history, because the free CoinGecko tier caps price history at 365 days. The cron and strategy execution paths raise the stored ATH if the current price or recent history exceeds it; `GET /api/bitaroo/market` reads it read-only and caches it for 60 seconds so dashboard polling does not write to Convex on every request.

If the true AUD all-time high is older than 365 days, the stored ATH starts too low and drawdowns are understated until price makes a new high. Set `ATH_SEED_AUD` to the true historical high to seed the stored value on the next market data fetch. The seed is re-evaluated on every fetch: it raises the stored ATH whenever the stored value is read successfully and is lower than the seed, so leave it set only while the stored value is below the true high and unset it once the running maximum has passed it. If the stored value cannot be read (a Convex error), no write happens at all and the seed is only used locally for that response, so a transient failure can never lower the stored ATH.

Two guards protect the stored ATH from being permanently inflated by a bad price point:

- A candidate more than 50% above the stored ATH is clamped to 1.5x the stored value in `lib/ath.ts` (the Convex `athState.set` mutation rejects anything above that ratio), so a spurious Bitaroo mid or bad CoinGecko point cannot ratchet the value up in one step, while a genuinely higher 365-day high still converges over a few fetches.
- `DELETE /ath` on the Convex HTTP API resets the stored ATH: no query string clears it (it reseeds from history on the next fetch), `?athAUD=183000` sets it to an exact value.

```bash
curl -X DELETE "$CONVEX_URL/ath" -H "Authorization: Bearer $CRON_SECRET"
```

This was the strongest and most parameter-robust strategy in backtesting, improving average cost basis by roughly 24-35% versus fixed DCA across 2014-2026 windows and staying positive in every parameterization tested.

### Volatility Scaling

Scales purchases up when 30-day annualized realized volatility is elevated, on the basis that turbulent markets offer better average entries.

**Best for:** Diversifying signals alongside another strategy

**Config:**
- Base Amount (AUD): Standard purchase amount
- Volatility Tiers: Multipliers for annualized 30-day realized volatility
  - Above 60%: default 1.5x
  - Above 80%: default 2x

Be aware of the tradeoff: in backtesting this was the most complementary signal available - essentially uncorrelated with the trend and momentum strategies - but modest on its own, improving cost basis by only 0.2-7.3%. It is best run alongside another strategy rather than as the sole approach.

## Project Structure

```
├── app/
│   ├── api/                 # API routes
│   │   ├── bitaroo/         # Bitaroo proxy endpoints
│   │   │   ├── balance/     # Account balances
│   │   │   ├── market/      # Market data & indicators
│   │   │   ├── orders/      # Order management
│   │   │   └── trades/      # Trade history
│   │   ├── strategies/      # Strategy execution & config sync
│   │   ├── purchases/       # Purchase history & manual records
│   │   ├── cron/            # Scheduled job handler
│   │   ├── health/          # Health check endpoint
│   │   └── settings/        # API key management
│   ├── dashboard/           # Dashboard pages
│   └── page.tsx             # Landing page
├── components/
│   ├── dashboard/           # Dashboard components
│   └── ui/                  # Base UI components
├── convex/                  # Database schema & functions
│   ├── crons.ts             # Convex cron schedule (owns all scheduling)
│   ├── cronTrigger.ts       # Internal action the cron invokes
│   ├── http.ts              # HTTP router for cron integration
│   └── ...                  # Queries & mutations
├── lib/
│   ├── bitaroo.ts           # Bitaroo API client
│   ├── convex-http.ts       # Convex HTTP actions URL resolution
│   ├── crypto.ts            # Encryption utilities
│   ├── market-data.ts       # Price & indicator fetching
│   ├── scheduler.ts         # Cron utilities
│   └── strategies/          # Strategy implementations
├── tests/                   # Unit tests (Bun test runner)
├── env.example              # Example environment variables
└── public/                  # Static assets
```

## API Routes

| Route | Method | Description |
|-------|--------|-------------|
| `/api/bitaroo/balance` | GET | Fetch AUD/BTC balances |
| `/api/bitaroo/orders` | GET | Read orders; POST/DELETE are migration-locked with 405 |
| `/api/bitaroo/market` | GET | Get price and indicators |
| `/api/bitaroo/trades` | GET | Fetch trade history |
| `/api/strategies/execute` | POST | Migration-locked with 405 |
| `/api/strategies/sync` | POST | Migration-locked with 405 |
| `/api/strategies/config` | GET | Read the strategy configs and schedules actually stored in Convex |
| `/api/purchases` | GET | Purchase history; POST is migration-locked with 405 |
| `/api/cron` | GET | Strategy executor, invoked hourly by the Convex cron |
| `/api/settings` | POST | Migration-locked with 405 |
| `/api/health` | GET | Health check endpoint |

### Strategy Sync

Strategy editing and `/api/strategies/sync` are currently locked during the tenancy migration. The
reviewed target flow will authenticate the exact tenant, derive an allowlisted cron expression and
next run on the server, and then upsert that tenant's strategy and scheduled job. Existing production
schedules continue to run; browser-only edits are not authoritative and cannot change them.

### Verifying your schedule

The Strategies page hydrates from Convex via `GET /api/strategies/config`, so the values on screen are the ones that will actually be executed: the stored config, the derived cron expression, and each strategy's real next run, last run and last error. `localStorage` is only a fallback for the first paint and for when Convex cannot be reached; it is never the source of truth, and a value that exists only in `localStorage` has not been scheduled.

Use this page for read-only schedule inspection during the migration. If a strategy shows a next run
of "never", it was not scheduled; a displayed last error explains why the most recent scheduled run
did not buy. Do not try to repair it by invoking cron or manually replaying an order.

**A strategy that is enabled with an amount of 0, or with no amount at all, will never buy.** Both are honoured literally as "do not buy" rather than being replaced by a default, so the strategy runs on schedule and places nothing. Clearing an amount field stores it as unset - the page then shows it as unset and warns that the strategy will never buy, and it stays unset on reload. Confirm the amount shown here is the amount you intended.

An unset tier multiplier (RSI, drawdown, volatility) or an unset 200MA multiplier is executed as **1x**, so the strategy buys its base amount rather than a defaulted multiple of it. Clearing one multiplier does not block the rest of the configuration from syncing.

### Purchases

`GET /api/purchases` returns purchase history (optional `?limit=`, newest first) after owner
authentication and the temporary encrypted browser-key check. `POST /api/purchases` is locked with
`405` until the user-bound server-side cutover; manual purchase records cannot be added from the UI.

## Scheduling & Timezones

Scheduling is owned by **Convex crons** (`convex/crons.ts`), not Vercel. A single hourly cron at minute 17 UTC calls `internal.cronTrigger.run`, which invokes `/api/cron` on the deployed app. Minute 17 rather than minute 0 follows Convex's guidance to avoid top-of-hour peak load, and `crons.hourly` is used rather than `crons.interval` because interval crons also fire on every deployment - which would place real orders on deploy.

Because the tick is hourly, each strategy's own cron expression is honoured to within an hour of its configured time. Cron expressions are evaluated in UTC, so a schedule of "9:00" means 09:00 UTC (~19:00 AEST).

There must only ever be **one** scheduler. `vercel.json` deliberately contains no `crons` block: running a Vercel cron alongside the Convex cron would trigger execution twice. Vercel's Hobby plan also caps crons at one run per day with ±59 minutes of jitter, which is why scheduling moved to Convex.

### Exactly-once execution

Placing an order is not idempotent - the Bitaroo API accepts no client order ID or idempotency key, so a duplicate request is a duplicate buy. Execution therefore uses a **claim-before-side-effect** pattern:

1. `POST /cron/claim-due` runs `internal.scheduledJobs.claimDue`, a Convex **mutation**. Convex mutations are transactional and exactly-once, so within one transaction it selects due jobs, advances each job's `nextRun`, and stamps a deterministic `attemptKey` of `<jobId>:<previous nextRun>`.
2. Only then does the executor place orders. Because `nextRun` was already advanced, a concurrent or repeated run sees nothing due and cannot re-place the order.
3. `POST /cron/record-execution` writes the purchase keyed by `attemptKey`. The executor records the order **before** reconciling it (so an overrun cannot leave spent money unrecorded) and again after, under the same key: the second write patches the existing row with the reconciled amount, price, BTC received and status instead of inserting a duplicate. A late `pending` re-send never overwrites an already-reconciled row.

This yields **at-most-once** execution: if the executor crashes after the exchange accepts an order but before it is recorded, the result is a missing history row rather than a duplicate purchase. Reconcile those from the exchange rather than by re-running the job.

The claim protects the *job*, but a single claimed attempt must also not turn into two orders at the HTTP layer. `BitarooClient.request()` retries idempotent reads on 429/502/503/504, timeouts and dropped connections, but `createOrder` passes `idempotent: false`, which narrows retries to **429 only**. A rate-limited request was provably never executed, so re-sending it is safe; every ambiguous outcome (5xx, client timeout, dropped connection) is one where the exchange may already have filled the order, so it surfaces as an error instead of being re-sent. Do not add a generic retrier around order placement.

Jobs are also claimed **one at a time** rather than as a batch. Claiming advances `nextRun` before the order is placed, so anything claimed but not executed is skipped until its next scheduled run; claiming singly bounds that loss to the job actually in flight rather than the whole batch. The executor stops claiming after 45 seconds (inside the 60-second function limit) and reports `budgetExhausted: true`; remaining jobs are picked up on the next hourly tick.

A configured amount of **0 means "do not buy"**, and an **unset amount also means "do not buy"** - neither is silently replaced by a default. Nothing in the execution path invents an amount to spend.

### Re-arming a failed run

The claim advances `nextRun` before the order is attempted, so a failure would otherwise skip the whole slot. `record-execution` may therefore send a `rearmAt` that pulls `nextRun` earlier, but only for failures that **provably happened before the order request was sent** - the executor sets that flag immediately before calling `buyWithAUD`, and never afterwards. A missing order ID is not proof: a timeout or dropped connection can leave an accepted order on the exchange, and retrying it would double-buy.

Failures that cannot heal on their own are not re-armed at all: undecryptable credentials need a new API key, and an insufficient balance needs a deposit. Convex additionally caps consecutive re-arms (3 within a 6-hour window) so no failure can loop on the hourly cron indefinitely; a successful run clears the counter.

## Security

> **Status: authenticated single-owner production; multi-tenant cutover incomplete.** WorkOS AuthKit
> and the exact owner allowlist are deployed. Anonymous human routes fail closed, and credential,
> order, strategy and manual-purchase writes remain locked. Additive tenant foundations are being
> implemented on a separate, undeployed branch. Do not invite a second person until every gate in
> [`MULTI-TENANT-PLAN.md`](./MULTI-TENANT-PLAN.md) is complete.


- **Encryption:** API keys are encrypted using AES-256-GCM before server-side persistence. Legacy
  browser ciphertext remains temporarily during the reviewed compatibility window; plaintext keys
  must never be stored in the browser or logged.
- **Tenant custody:** Server-only per-tenant credential resolution is implemented but remains
  intentionally unwired until the staged cutover. The production key-write path is locked.
- **Buy-only boundary:** The application only constructs buy orders and contains no withdrawal
  client. This protects only the application path, not a key stolen and used elsewhere.
- **Withdrawal-disabled requirement:** Do not onboard another user unless the signed-in Bitaroo UI
  and written Bitaroo confirmation establish an order-capable key with withdrawals disabled.
- **Operational runbooks:** See
  [`docs/INCIDENT-RESPONSE-AND-KEY-REVOCATION.md`](./docs/INCIDENT-RESPONSE-AND-KEY-REVOCATION.md)
  and [`docs/BITAROO-ACCESS-AND-TERMS-REVIEW.md`](./docs/BITAROO-ACCESS-AND-TERMS-REVIEW.md).

## Deployment

### Vercel (Recommended)

1. Run `bunx convex codegen` and commit `convex/_generated` (it is checked in, so a fresh clone and CI type-check without a Convex login)
2. Push to GitHub
3. Import project in Vercel
4. Add environment variables in Vercel dashboard:
   - `ENCRYPTION_KEY` - 64-character hex string for a new install, or the reviewed
     `ENCRYPTION_KEYS` + `ENCRYPTION_PRIMARY_KEY_ID` ring during rotation
   - `CRON_SECRET` - Secret for cron authentication (generate with `openssl rand -hex 32`)
   - `CONVEX_URL` - Your Convex HTTP actions URL (server-side, `https://your-project.convex.site`)
   - `NEXT_PUBLIC_CONVEX_URL` - Your Convex deployment URL (client-side, `https://your-project.convex.cloud`)
   - `WORKOS_CLIENT_ID` and `WORKOS_API_KEY` - AuthKit server configuration
   - `WORKOS_COOKIE_PASSWORD` - random session-cookie encryption password, at least 32 characters
   - `WORKOS_COOKIE_SAMESITE=strict` - production session-cookie policy; AuthKit uses its separate
     short-lived PKCE verifier cookie for the cross-site callback
   - `NEXT_PUBLIC_WORKOS_REDIRECT_URI` - exact registered callback URL
   - `WORKOS_ALLOWED_USER_IDS` - exactly one stable WorkOS user ID until tenant routing ships
5. Deploy

**Convex and the app deploy separately, and Convex must go first** whenever a change adds a table, index, function module, or schema field:

```bash
bunx convex deploy      # push schema + functions
git push                # Vercel builds and deploys the app
```

As shipped, `vercel.json` sets `buildCommand: "bun run build"`, so Vercel does **not** push Convex - you run `bunx convex deploy` yourself. The `build:deploy` script (`convex deploy --cmd 'bun run build'`) exists to combine the two, but using it requires adding a `CONVEX_DEPLOY_KEY` env var in Vercel and changing the build command; neither is configured by default.

The ordering is load-bearing: the deployed schema must already accept what the app writes, otherwise `/api/strategies/sync` reports those strategies as failed until the schema is pushed (the other strategies still sync - each entry is applied independently). The pieces that must be pushed first are:

- the `athState` table and the `drawdown`/`volatility` strategy types
- `convex/validators.ts`, which makes every key of `strategies.config` optional - the previously deployed validator required all tier keys to be present numbers, so a config with a cleared field is rejected until it is pushed
- `lastError`, `lastErrorAt`, `rearmCount` and `lastRearmAt` on `scheduledJobs`, which `/cron/record-execution` writes on a failed run

If the app is deployed first, the dashboard surfaces a 502 naming the strategies that could not be saved rather than storing a partial configuration.

6. Set the Convex deployment's own environment variables (these live in Convex, not Vercel):

```bash
bunx convex env set --prod CRON_SECRET <same value as the Vercel CRON_SECRET>
bunx convex env set --prod APP_URL https://your-app.vercel.app
bunx convex env set --prod WORKOS_CLIENT_ID <same client ID as Vercel>
```

`CRON_SECRET` authenticates the Convex HTTP actions, `APP_URL` is the deployed app the Convex cron
calls each hour, and `WORKOS_CLIENT_ID` configures JWT verification for authenticated Convex
functions. Missing `APP_URL` or `CRON_SECRET` makes execution fail closed; missing
`WORKOS_CLIENT_ID` blocks deployment of the auth-enabled Convex configuration. There is no Vercel
cron to configure; scheduling lives in `convex/crons.ts` (see [Scheduling & Timezones](#scheduling--timezones)).

Use `/api/health` for uptime monitoring.

### Funding requirements

Bitaroo charges a taker fee on market buys, so an order needs more available AUD than its face amount. Both the scheduled executor and the dashboard's "Execute Now" require `amountAUD * (1 + TAKER_FEE_RATE + BALANCE_SAFETY_MARGIN)` - a 0.19% taker fee plus a 0.5% safety margin, both exported from `lib/bitaroo.ts` so every caller uses one definition. A $100 buy therefore needs about **$100.69** available, not $100.

If the available balance is short, that scheduled run is **skipped, not retried** - the job's `nextRun` has already been advanced by the claim, so the purchase does not roll into the next interval. Keep the AUD balance topped up ahead of each run rather than funded exactly.

### Self-Hosted

Build and run:

```bash
bun run build
bun start
```

## Tech Stack

- **Runtime:** Bun
- **Framework:** Next.js 16 (App Router + Turbopack)
- **Language:** TypeScript
- **Database:** Convex
- **Styling:** Tailwind CSS
- **Icons:** Lucide React

## Testing

The project includes a comprehensive test suite using Bun's built-in test runner.

### Run Tests

```bash
# Run all tests
bun test

# Run tests in watch mode
bun test --watch

# Run a specific test file
bun test tests/dca.test.ts
```

### Test Coverage

| Test File | Tests | Description |
|-----------|-------|-------------|
| `dca.test.ts` | 12 | DCA calculations, date scheduling, cron generation |
| `value-averaging.test.ts` | 11 | Portfolio math, growth calculations |
| `moving-average.test.ts` | 13 | MA strategy, tiered multipliers |
| `rsi.test.ts` | 10 | RSI thresholds, condition detection |
| `drawdown.test.ts` | 14 | Drawdown tiers, missing ATH handling |
| `volatility.test.ts` | 12 | Volatility tiers, missing data handling |
| `market-data.test.ts` | 17 | SMA, RSI, 200-day MA, realized volatility |
| `ath.test.ts` | 8 | ATH resolution, sanity bound, seeding, fallbacks |
| `crypto.test.ts` | 19 | Encryption round-trips, tampering detection |
| `bitaroo.test.ts` | 16 | API client with mocked fetch |
| `convex-http.test.ts` | 6 | Convex HTTP actions URL resolution |
| `order-reconciliation.test.ts` | 3 | Fill reconciliation from trade history |
| `strategies.test.ts` | 14 | Strategy orchestrator, combinations |

**Total:** 155 tests, 313 assertions

## Disclaimer

This software can place real Bitcoin buy orders. Bitcoin is volatile; orders, outages and credential
failures can cause financial loss or missed purchases. It does not provide investment, financial,
tax or legal advice. This repository notice is not the counsel-approved Terms, Privacy Policy or
credential consent required before another person is invited; see
[`docs/TERMS-PRIVACY-AND-RISK-REQUIREMENTS.md`](./docs/TERMS-PRIVACY-AND-RISK-REQUIREMENTS.md).

## License

MIT
