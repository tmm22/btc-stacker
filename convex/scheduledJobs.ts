import { internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { getNextRunTime } from "../lib/scheduler";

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
      });

      const user = await ctx.db.get(job.userId);
      const strategy = await ctx.db.get(job.strategyId);

      claimed.push({
        attemptKey,
        job: { ...job, nextRun, lastRun: args.now },
        user: user
          ? {
              _id: user._id,
              encryptedApiKey: user.encryptedApiKey,
              encryptedApiSecret: user.encryptedApiSecret,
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

export const remove = internalMutation({
  args: { id: v.id("scheduledJobs") },
  handler: async (ctx, args) => {
    await ctx.db.delete(args.id);
  },
});
