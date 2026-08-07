import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";

const http = httpRouter();

const STRATEGY_TYPES = ["dca", "value_averaging", "moving_average", "rsi"] as const;
const PURCHASE_STATUSES = ["pending", "filled", "partial", "cancelled", "failed"] as const;

type StrategyType = (typeof STRATEGY_TYPES)[number];
type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];

type StrategyConfig = {
  amountAUD?: number;
  frequency?: string;
  targetGrowthAUD?: number;
  baseAmountAUD?: number;
  multiplierBelow200MA?: number;
  rsiThresholds?: {
    below30: number;
    below40: number;
    below50: number;
  };
};

type StrategySyncEntry = {
  type: StrategyType;
  enabled: boolean;
  config: StrategyConfig;
  cronExpression: string;
  nextRun: number;
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function sanitizeStrategyConfig(input: unknown): StrategyConfig | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return null;
  }

  const raw = input as Record<string, unknown>;
  const config: StrategyConfig = {};

  const numericKeys = [
    "amountAUD",
    "targetGrowthAUD",
    "baseAmountAUD",
    "multiplierBelow200MA",
  ] as const;

  for (const key of numericKeys) {
    const value = raw[key];
    if (value === undefined) {
      continue;
    }
    if (!isFiniteNumber(value)) {
      return null;
    }
    config[key] = value;
  }

  if (raw.frequency !== undefined) {
    if (typeof raw.frequency !== "string") {
      return null;
    }
    config.frequency = raw.frequency;
  }

  if (raw.rsiThresholds !== undefined) {
    const thresholds = raw.rsiThresholds;
    if (!thresholds || typeof thresholds !== "object" || Array.isArray(thresholds)) {
      return null;
    }
    const { below30, below40, below50 } = thresholds as Record<string, unknown>;
    if (!isFiniteNumber(below30) || !isFiniteNumber(below40) || !isFiniteNumber(below50)) {
      return null;
    }
    config.rsiThresholds = { below30, below40, below50 };
  }

  return config;
}

type PurchaseInput = {
  userId: Id<"users">;
  strategyId?: Id<"strategies">;
  strategyType: string;
  amountAUD: number;
  price: number;
  btcReceived: number;
  orderId: string;
  status: PurchaseStatus;
};

function parsePurchaseInput(input: unknown): PurchaseInput | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return null;
  }

  const { userId, strategyId, strategyType, amountAUD, price, btcReceived, orderId, status } =
    input as Record<string, unknown>;

  if (
    typeof userId !== "string" ||
    userId.length === 0 ||
    typeof strategyType !== "string" ||
    strategyType.length === 0 ||
    !isFiniteNumber(amountAUD) ||
    !isFiniteNumber(price) ||
    !isFiniteNumber(btcReceived) ||
    typeof orderId !== "string" ||
    orderId.length === 0 ||
    typeof status !== "string" ||
    !PURCHASE_STATUSES.includes(status as PurchaseStatus)
  ) {
    return null;
  }

  if (strategyId !== undefined && (typeof strategyId !== "string" || strategyId.length === 0)) {
    return null;
  }

  return {
    userId: userId as Id<"users">,
    strategyId: strategyId === undefined ? undefined : (strategyId as Id<"strategies">),
    strategyType,
    amountAUD,
    price,
    btcReceived,
    orderId,
    status: status as PurchaseStatus,
  };
}

function parseStrategySyncEntries(input: unknown): StrategySyncEntry[] | null {
  if (!Array.isArray(input)) {
    return null;
  }

  const entries: StrategySyncEntry[] = [];

  for (const item of input) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return null;
    }

    const { type, enabled, config, cronExpression, nextRun } = item as Record<string, unknown>;

    if (typeof type !== "string" || !STRATEGY_TYPES.includes(type as StrategyType)) {
      return null;
    }
    if (typeof enabled !== "boolean") {
      return null;
    }
    if (typeof cronExpression !== "string" || cronExpression.trim().length === 0) {
      return null;
    }
    if (!isFiniteNumber(nextRun)) {
      return null;
    }

    const sanitizedConfig = sanitizeStrategyConfig(config);
    if (!sanitizedConfig) {
      return null;
    }

    entries.push({
      type: type as StrategyType,
      enabled,
      config: sanitizedConfig,
      cronExpression,
      nextRun,
    });
  }

  return entries;
}

http.route({
  path: "/keys/upsert",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const authHeader = request.headers.get("Authorization");
    const cronSecret = process.env.CRON_SECRET;

    if (!cronSecret) {
      return new Response(JSON.stringify({ error: "Server configuration error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (authHeader !== `Bearer ${cronSecret}`) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const body = await request.json();
    const { encryptedApiKey, encryptedApiSecret } = body ?? {};

    if (typeof encryptedApiKey !== "string" || typeof encryptedApiSecret !== "string") {
      return new Response(JSON.stringify({ error: "Invalid request" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const existing = await ctx.runQuery(internal.users.getFirst, {});
    if (!existing) {
      const createdUserId = await ctx.runMutation(internal.users.create, {
        encryptedApiKey,
        encryptedApiSecret,
      });
      return new Response(JSON.stringify({ success: true, userId: createdUserId }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    await ctx.runMutation(internal.users.updateApiKeys, {
      id: existing._id,
      encryptedApiKey,
      encryptedApiSecret,
    });

    return new Response(JSON.stringify({ success: true, userId: existing._id }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

http.route({
  path: "/strategies/sync",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const authHeader = request.headers.get("Authorization");
    const cronSecret = process.env.CRON_SECRET;

    if (!cronSecret) {
      return new Response(JSON.stringify({ error: "Server configuration error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (authHeader !== `Bearer ${cronSecret}`) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const body = await request.json();
    const entries = parseStrategySyncEntries(body?.strategies);

    if (!entries) {
      return new Response(JSON.stringify({ error: "Invalid request" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const user = await ctx.runQuery(internal.users.getFirst, {});
    if (!user) {
      return new Response(JSON.stringify({ error: "No user configured" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    for (const entry of entries) {
      const existing = await ctx.runQuery(internal.strategies.getByUserAndType, {
        userId: user._id,
        type: entry.type,
      });

      let strategyId: Id<"strategies">;

      if (existing) {
        strategyId = existing._id;
        await ctx.runMutation(internal.strategies.update, {
          id: strategyId,
          enabled: entry.enabled,
          config: entry.config,
        });
      } else {
        strategyId = await ctx.runMutation(internal.strategies.create, {
          userId: user._id,
          type: entry.type,
          enabled: entry.enabled,
          config: entry.config,
        });
      }

      const job = await ctx.runQuery(internal.scheduledJobs.getByStrategy, { strategyId });

      if (job) {
        const isDue = job.nextRun <= Date.now();
        const scheduleChanged = job.cronExpression !== entry.cronExpression;
        const wasReEnabled = entry.enabled && !job.enabled;
        const preserveNextRun = isDue && !scheduleChanged && !wasReEnabled;

        await ctx.runMutation(internal.scheduledJobs.update, {
          id: job._id,
          cronExpression: entry.cronExpression,
          enabled: entry.enabled,
          nextRun: preserveNextRun ? undefined : entry.nextRun,
        });
      } else {
        await ctx.runMutation(internal.scheduledJobs.create, {
          userId: user._id,
          strategyId,
          cronExpression: entry.cronExpression,
          enabled: entry.enabled,
          nextRun: entry.nextRun,
        });
      }
    }

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

http.route({
  path: "/purchases/list",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const authHeader = request.headers.get("Authorization");
    const cronSecret = process.env.CRON_SECRET;

    if (!cronSecret) {
      return new Response(JSON.stringify({ error: "Server configuration error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (authHeader !== `Bearer ${cronSecret}`) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const limitParam = new URL(request.url).searchParams.get("limit");
    let limit = 50;

    if (limitParam !== null) {
      const parsed = Number(limitParam);
      if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 500) {
        return new Response(JSON.stringify({ error: "Invalid request" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      limit = parsed;
    }

    const user = await ctx.runQuery(internal.users.getFirst, {});
    if (!user) {
      return new Response(JSON.stringify({ error: "No user configured" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    const purchases = await ctx.runQuery(internal.purchases.list, {
      userId: user._id,
      limit,
    });

    return new Response(JSON.stringify({ purchases }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

http.route({
  path: "/purchases/record",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const authHeader = request.headers.get("Authorization");
    const cronSecret = process.env.CRON_SECRET;

    if (!cronSecret) {
      return new Response(JSON.stringify({ error: "Server configuration error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (authHeader !== `Bearer ${cronSecret}`) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const body = await request.json();
    const { strategyType, amountAUD, price, btcReceived, orderId, status } = body ?? {};

    if (
      typeof strategyType !== "string" ||
      strategyType.length === 0 ||
      !isFiniteNumber(amountAUD) ||
      !isFiniteNumber(price) ||
      !isFiniteNumber(btcReceived) ||
      typeof orderId !== "string" ||
      orderId.length === 0 ||
      typeof status !== "string" ||
      !PURCHASE_STATUSES.includes(status as PurchaseStatus)
    ) {
      return new Response(JSON.stringify({ error: "Invalid request" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const user = await ctx.runQuery(internal.users.getFirst, {});
    if (!user) {
      return new Response(JSON.stringify({ error: "No user configured" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    await ctx.runMutation(internal.purchases.create, {
      userId: user._id,
      strategyType,
      amountAUD,
      price,
      btcReceived,
      orderId,
      status: status as PurchaseStatus,
    });

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

http.route({
  path: "/cron/due-jobs",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const authHeader = request.headers.get("Authorization");
    const cronSecret = process.env.CRON_SECRET;

    if (!cronSecret) {
      return new Response(JSON.stringify({ error: "Server configuration error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (authHeader !== `Bearer ${cronSecret}`) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const now = Date.now();
    const jobs = await ctx.runQuery(internal.scheduledJobs.listDue, { now });

    const jobsWithDetails = await Promise.all(
      jobs.map(async (job) => {
        const user = await ctx.runQuery(internal.users.getInternal, { id: job.userId });
        const strategy = await ctx.runQuery(internal.strategies.getInternal, { id: job.strategyId });
        return {
          job,
          user: user ? {
            _id: user._id,
            encryptedApiKey: user.encryptedApiKey,
            encryptedApiSecret: user.encryptedApiSecret,
          } : null,
          strategy,
        };
      })
    );

    return new Response(JSON.stringify({ jobs: jobsWithDetails }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

http.route({
  path: "/cron/record-execution",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const authHeader = request.headers.get("Authorization");
    const cronSecret = process.env.CRON_SECRET;

    if (!cronSecret) {
      return new Response(JSON.stringify({ error: "Server configuration error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (authHeader !== `Bearer ${cronSecret}`) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const body = await request.json();
    const { jobId, strategyId, purchase, nextRun } = body ?? {};

    if (typeof jobId !== "string" || jobId.length === 0 || !isFiniteNumber(nextRun)) {
      return new Response(JSON.stringify({ error: "Invalid request" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (strategyId !== undefined && (typeof strategyId !== "string" || strategyId.length === 0)) {
      return new Response(JSON.stringify({ error: "Invalid request" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    let purchaseInput: PurchaseInput | null = null;

    if (purchase !== undefined) {
      purchaseInput = parsePurchaseInput(purchase);

      if (!purchaseInput) {
        return new Response(JSON.stringify({ error: "Invalid request" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    const now = Date.now();

    if (purchaseInput) {
      await ctx.runMutation(internal.purchases.createInternal, purchaseInput);
    }

    await ctx.runMutation(internal.scheduledJobs.updateInternal, {
      id: jobId as Id<"scheduledJobs">,
      lastRun: now,
      nextRun,
    });

    if (strategyId) {
      await ctx.runMutation(internal.strategies.updateLastRunInternal, {
        id: strategyId as Id<"strategies">,
        lastRun: now,
      });
    }

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

export default http;
