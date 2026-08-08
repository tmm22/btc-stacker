import { internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { getNextRunTime } from "../lib/scheduler";
import {
  canRearmAttempt,
  canRefinePurchaseStatus,
  isSameExchangeOrder,
  shouldFinalizeAttempt,
} from "./executionReporting";

const DEFAULT_CLAIM_LIMIT = 25;
const FALLBACK_RETRY_MS = 24 * 60 * 60 * 1000;
const MAX_ERROR_LENGTH = 500;
const MAX_CONSECUTIVE_REARMS = 3;
const REARM_CHAIN_RESET_MS = 6 * 60 * 60 * 1000;

export const list = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("scheduledJobs")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
  },
});

export const listWithStrategies = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const [strategies, jobs] = await Promise.all([
      ctx.db
        .query("strategies")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .collect(),
      ctx.db
        .query("scheduledJobs")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .collect(),
    ]);

    const jobsByStrategyId = new Map<string, (typeof jobs)[number]>();
    for (const job of jobs) {
      if (!jobsByStrategyId.has(job.strategyId)) {
        jobsByStrategyId.set(job.strategyId, job);
      }
    }

    return strategies.map((strategy) => ({
      strategy,
      job: jobsByStrategyId.get(strategy._id) ?? null,
    }));
  },
});

export const claimDue = internalMutation({
  args: { now: v.number(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const due = await ctx.db
      .query("scheduledJobs")
      .withIndex("by_enabled_and_nextRun", (q) =>
        q.eq("enabled", true).lte("nextRun", args.now)
      )
      .take(args.limit ?? DEFAULT_CLAIM_LIMIT);

    const claimed = [];

    for (const job of due) {
      let nextRun: number;
      try {
        nextRun = getNextRunTime(job.cronExpression, args.now);
      } catch {
        console.error(
          `Invalid cron expression on job ${job._id}: ${job.cronExpression}`
        );
        await ctx.db.patch(job._id, { nextRun: args.now + FALLBACK_RETRY_MS });
        continue;
      }

      if (!Number.isFinite(nextRun) || nextRun <= args.now) {
        nextRun = args.now + FALLBACK_RETRY_MS;
      }

      const attemptKey = `${job._id}:${job.nextRun}`;

      await ctx.db.patch(job._id, {
        nextRun,
        lastRun: args.now,
        lastAttemptKey: attemptKey,
        lastAttemptFinalizedAt: undefined,
      });

      const user = await ctx.db.get(job.userId);
      const strategy = await ctx.db.get(job.strategyId);

      // Dual-read during the ownership migration. The new credential row always
      // wins when present; a corrupt, incomplete, or unverified row must never fall
      // back to legacy user fields. .unique() makes duplicate rows fail closed and
      // rolls back the claim transaction instead of selecting credentials at random.
      const exchangeCredential = await ctx.db
        .query("exchangeCredentials")
        .withIndex("by_user", (q) => q.eq("userId", job.userId))
        .unique();

      const resolvedCredential = exchangeCredential
        ? {
            credentialId: exchangeCredential._id,
            credentialSource: "exchangeCredentials" as const,
            encryptedApiKey: exchangeCredential.encryptedApiKey,
            encryptedApiSecret: exchangeCredential.encryptedApiSecret,
            verifiedAt: exchangeCredential.verifiedAt,
          }
        : user?.encryptedApiKey !== undefined &&
            user.encryptedApiSecret !== undefined
          ? {
              credentialId: user._id,
              credentialSource: "legacy" as const,
              encryptedApiKey: user.encryptedApiKey,
              encryptedApiSecret: user.encryptedApiSecret,
            }
          : null;

      claimed.push({
        attemptKey,
        job: { ...job, nextRun, lastRun: args.now },
        user: user
          ? {
              _id: user._id,
              tradingEnabled: user.tradingEnabled,
              ...resolvedCredential,
            }
          : null,
        strategy,
      });
    }

    return claimed;
  },
});

export const getByStrategy = internalQuery({
  args: { strategyId: v.id("strategies") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("scheduledJobs")
      .withIndex("by_strategy", (q) => q.eq("strategyId", args.strategyId))
      .first();
  },
});

export const create = internalMutation({
  args: {
    userId: v.id("users"),
    strategyId: v.id("strategies"),
    cronExpression: v.string(),
    enabled: v.boolean(),
    nextRun: v.number(),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("scheduledJobs", args);
  },
});

export const update = internalMutation({
  args: {
    id: v.id("scheduledJobs"),
    cronExpression: v.optional(v.string()),
    enabled: v.optional(v.boolean()),
    nextRun: v.optional(v.number()),
    lastRun: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { id, ...updates } = args;
    const filteredUpdates = Object.fromEntries(
      Object.entries(updates).filter(([, value]) => value !== undefined)
    );
    await ctx.db.patch(id, filteredUpdates);
  },
});

export function resolveRearmNextRun(
  currentNextRun: number,
  rearmAt: number,
  now: number
): number | null {
  if (!Number.isFinite(rearmAt) || rearmAt <= now || rearmAt >= currentNextRun) {
    return null;
  }
  return rearmAt;
}

// A failure that cannot heal would otherwise re-arm, fail, and re-arm forever, so a
// chain of consecutive re-arms is capped. A chain that has gone quiet for longer than
// the reset window is a new failure rather than the same one looping.
export function resolveRearmAttempt(
  job: { nextRun: number; rearmCount?: number; lastRearmAt?: number },
  rearmAt: number,
  now: number
): { nextRun: number; rearmCount: number } | null {
  const nextRun = resolveRearmNextRun(job.nextRun, rearmAt, now);
  if (nextRun === null) {
    return null;
  }

  const inChain =
    job.lastRearmAt !== undefined && now - job.lastRearmAt < REARM_CHAIN_RESET_MS;
  const attempts = inChain ? job.rearmCount ?? 0 : 0;

  if (attempts >= MAX_CONSECUTIVE_REARMS) {
    return null;
  }

  return { nextRun, rearmCount: attempts + 1 };
}

export const recordOutcome = internalMutation({
  args: {
    jobId: v.id("scheduledJobs"),
    error: v.optional(v.string()),
    clearError: v.optional(v.boolean()),
    rearmAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) {
      return;
    }

    const now = Date.now();
    const updates: {
      lastError?: string;
      lastErrorAt?: number;
      nextRun?: number;
      rearmCount?: number;
      lastRearmAt?: number;
    } = {};

    if (args.error !== undefined) {
      updates.lastError = args.error.slice(0, MAX_ERROR_LENGTH);
      updates.lastErrorAt = now;
    } else if (args.clearError) {
      updates.lastError = undefined;
      updates.lastErrorAt = undefined;
      updates.rearmCount = undefined;
      updates.lastRearmAt = undefined;
    }

    if (args.rearmAt !== undefined) {
      const rearmed = resolveRearmAttempt(job, args.rearmAt, now);
      if (rearmed !== null) {
        updates.nextRun = rearmed.nextRun;
        updates.rearmCount = rearmed.rearmCount;
        updates.lastRearmAt = now;
      }
    }

    if (Object.keys(updates).length === 0) {
      return;
    }

    await ctx.db.patch(args.jobId, updates);
  },
});

const purchaseStatusValidator = v.union(
  v.literal("pending"),
  v.literal("filled"),
  v.literal("partial"),
  v.literal("cancelled"),
  v.literal("failed")
);

// Records one claimed attempt atomically. Tenant and strategy IDs are derived
// from the claimed job, never trusted from the HTTP caller.
export const recordExecution = internalMutation({
  args: {
    jobId: v.id("scheduledJobs"),
    attemptKey: v.string(),
    finalize: v.optional(v.boolean()),
    failure: v.optional(v.object({ error: v.string() })),
    rearmAt: v.optional(v.number()),
    purchase: v.optional(
      v.object({
        amountAUD: v.number(),
        price: v.number(),
        btcReceived: v.number(),
        orderId: v.string(),
        status: purchaseStatusValidator,
      })
    ),
  },
  handler: async (ctx, args) => {
    if (args.failure && args.purchase) {
      return { accepted: false as const, reason: "conflicting_outcome" as const };
    }

    if (args.rearmAt !== undefined && !args.failure) {
      return { accepted: false as const, reason: "rearm_without_failure" as const };
    }

    const job = await ctx.db.get(args.jobId);
    if (!job) {
      return { accepted: false as const, reason: "job_not_found" as const };
    }

    if (job.lastAttemptKey !== args.attemptKey) {
      return { accepted: false as const, reason: "stale_attempt" as const };
    }

    if (job.lastAttemptFinalizedAt !== undefined) {
      return { accepted: true as const, duplicate: true as const };
    }

    const now = Date.now();
    const existing = await ctx.db
      .query("purchases")
      .withIndex("by_attempt_key", (q) => q.eq("attemptKey", args.attemptKey))
      .first();

    if (
      existing &&
      (existing.userId !== job.userId || existing.strategyId !== job.strategyId)
    ) {
      await ctx.db.patch(job._id, {
        lastError: "Purchase attempt ownership mismatch",
        lastErrorAt: now,
        lastAttemptFinalizedAt: now,
      });
      return { accepted: false as const, reason: "attempt_owner_mismatch" as const };
    }

    const strategy = await ctx.db.get(job.strategyId);
    if (!strategy || strategy.userId !== job.userId) {
      await ctx.db.patch(job._id, {
        lastError: "Scheduled job strategy ownership is invalid",
        lastErrorAt: now,
        lastAttemptFinalizedAt: now,
      });
      return { accepted: false as const, reason: "invalid_job_strategy" as const };
    }

    let purchaseId = undefined;

    if (args.purchase) {
      if (existing) {
        purchaseId = existing._id;

        if (!isSameExchangeOrder(existing.orderId, args.purchase.orderId)) {
          await ctx.db.patch(job._id, {
            lastError: "Conflicting exchange order IDs for one attempt",
            lastErrorAt: now,
            lastAttemptFinalizedAt: now,
          });
          return { accepted: false as const, reason: "order_id_conflict" as const };
        }

        if (canRefinePurchaseStatus(existing.status, args.purchase.status)) {
          await ctx.db.patch(existing._id, {
            strategyId: job.strategyId,
            strategyType: strategy.type,
            amountAUD: args.purchase.amountAUD,
            price: args.purchase.price,
            btcReceived: args.purchase.btcReceived,
            orderId: args.purchase.orderId,
            status: args.purchase.status,
          });
        }
      } else {
        purchaseId = await ctx.db.insert("purchases", {
          userId: job.userId,
          strategyId: job.strategyId,
          strategyType: strategy.type,
          amountAUD: args.purchase.amountAUD,
          price: args.purchase.price,
          btcReceived: args.purchase.btcReceived,
          orderId: args.purchase.orderId,
          status: args.purchase.status,
          attemptKey: args.attemptKey,
          createdAt: now,
        });
      }
    }

    await ctx.db.patch(strategy._id, { lastRun: now });

    const jobUpdates: {
      lastError?: string;
      lastErrorAt?: number;
      nextRun?: number;
      rearmCount?: number;
      lastRearmAt?: number;
      lastAttemptFinalizedAt?: number;
    } = {};

    if (args.failure) {
      jobUpdates.lastError = args.failure.error.slice(0, MAX_ERROR_LENGTH);
      jobUpdates.lastErrorAt = now;
    } else {
      jobUpdates.lastError = undefined;
      jobUpdates.lastErrorAt = undefined;
      jobUpdates.rearmCount = undefined;
      jobUpdates.lastRearmAt = undefined;
    }

    // A purchase row proves the exchange order request was sent. No later error
    // for the same attempt may re-arm it, even if that error claims otherwise.
    if (
      args.rearmAt !== undefined &&
      canRearmAttempt(existing !== null, args.purchase !== undefined)
    ) {
      const rearmed = resolveRearmAttempt(job, args.rearmAt, now);
      if (rearmed !== null) {
        jobUpdates.nextRun = rearmed.nextRun;
        jobUpdates.rearmCount = rearmed.rearmCount;
        jobUpdates.lastRearmAt = now;
      }
    }

    // New executors mark their final report explicitly. No-purchase reports are
    // terminal skips/failures. During a rolling deploy, an old executor may leave
    // a purchase attempt unfinalized, but the purchase-presence guard above still
    // makes contradictory re-arm reports harmless.
    if (shouldFinalizeAttempt(args.finalize === true, args.purchase !== undefined)) {
      jobUpdates.lastAttemptFinalizedAt = now;
    }

    await ctx.db.patch(job._id, jobUpdates);

    return { accepted: true as const, purchaseId };
  },
});

export const remove = internalMutation({
  args: { id: v.id("scheduledJobs") },
  handler: async (ctx, args) => {
    await ctx.db.delete(args.id);
  },
});
