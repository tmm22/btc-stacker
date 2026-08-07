# BTC Stacker

Automated Bitcoin accumulation app for Bitaroo Exchange using proven, backtested strategies.

## Features

- **4 Accumulation Strategies:**
  - Dollar Cost Averaging (DCA) - Fixed amount at regular intervals
  - Value Averaging - Adjust purchases to meet target portfolio growth
  - 200-Day Moving Average - Buy more when price is below the MA
  - RSI Strategy - Increase purchases when oversold

- **Bitaroo Integration:** Direct API connection to Australia's Bitcoin exchange
- **Secure:** API keys encrypted with AES-256-GCM, stored locally
- **Buy-Only:** Cannot sell or withdraw - your Bitcoin stays safe
- **Scheduled & Manual:** Automate purchases or execute on-demand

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
```

Convex HTTP actions (the routes in `convex/http.ts`) are served on the deployment's `.convex.site` domain, while the client SDK uses `.convex.cloud`. If `CONVEX_URL` is set to a `.convex.cloud` URL the app auto-rewrites it to `.convex.site` as a fallback.

### 4. Set Up Convex Database

```bash
bunx convex dev
```

Follow the prompts to create a new Convex project or link an existing one.

### 5. Run Development Server

```bash
bun dev
```

Open [http://localhost:3000](http://localhost:3000)

### 6. Connect Bitaroo

1. Log in to [trade.bitaroo.com.au](https://trade.bitaroo.com.au)
2. Go to Account → API Keys
3. Generate a new API key with read + trade permissions
4. Enter your Key ID and Secret in the app's Settings page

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
| `/api/bitaroo/orders` | GET/POST/DELETE | Manage orders |
| `/api/bitaroo/market` | GET | Get price and indicators |
| `/api/bitaroo/trades` | GET | Fetch trade history |
| `/api/strategies/execute` | POST | Execute a strategy |
| `/api/strategies/sync` | POST | Sync strategy configs to Convex |
| `/api/purchases` | GET/POST | Purchase history / record a purchase |
| `/api/cron` | GET | Scheduled job endpoint |
| `/api/settings` | POST | Save/test API keys |
| `/api/health` | GET | Health check endpoint |

### Strategy Sync

Saving strategies in the dashboard posts them to `/api/strategies/sync`, which derives a cron expression and next run time from each strategy's frequency and forwards them to Convex. Convex upserts the strategy and its scheduled job, so the daily cron has something to execute - strategies that are never synced are never run.

### Purchases

`/api/purchases` returns purchase history (`GET`, optional `?limit=`, newest first) and records a manual purchase (`POST` with `strategyType`, `amountAUD`, `price`, `btcReceived`, `orderId`, `status`). Both proxy to Convex and require the encrypted API key header.

## Scheduling & Timezones

Cron expressions are evaluated in the server's timezone, which is UTC on Vercel. A schedule of "9:00" therefore means 09:00 UTC (~19:00 AEST). The Vercel cron in `vercel.json` fires once daily at 09:00 UTC, so schedules finer than daily (for example hourly) execute on the next daily tick rather than at their own interval.

## Security

- **Encryption:** API keys are encrypted using AES-256-GCM before storage
- **Local Storage:** Keys are stored in your browser, never on external servers
- **Buy-Only:** The app only executes buy orders - it cannot sell or withdraw
- **No Withdrawal Permissions:** When creating your Bitaroo API key, do NOT enable withdrawal permissions

## Deployment

### Vercel (Recommended)

1. Push to GitHub
2. Import project in Vercel
3. Add environment variables in Vercel dashboard:
   - `ENCRYPTION_KEY` - 64-character hex string (generate with `openssl rand -hex 32`)
   - `CRON_SECRET` - Secret for cron authentication (generate with `openssl rand -hex 32`)
   - `CONVEX_URL` - Your Convex HTTP actions URL (server-side, `https://your-project.convex.site`)
   - `NEXT_PUBLIC_CONVEX_URL` - Your Convex deployment URL (client-side, `https://your-project.convex.cloud`)
4. Deploy

The Vercel cron is pre-configured in `vercel.json` to run daily at 9 AM UTC:

```json
{
  "crons": [
    {
      "path": "/api/cron",
      "schedule": "0 9 * * *"
    }
  ]
}
```

Use `/api/health` for uptime monitoring.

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
| `market-data.test.ts` | 13 | SMA, RSI, 200-day MA calculations |
| `crypto.test.ts` | 16 | Encryption round-trips, tampering detection |
| `bitaroo.test.ts` | 8 | API client with mocked fetch |
| `strategies.test.ts` | 8 | Strategy orchestrator, combinations |

**Total:** 91 tests, 154 assertions

## Disclaimer

This software is for educational purposes only. Cryptocurrency trading carries significant risk. Past performance of any strategy does not guarantee future results. Always do your own research and never invest more than you can afford to lose.

## License

MIT
