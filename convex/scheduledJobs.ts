import { internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { getNextRunTime } from "../lib/scheduler";

const DEFAULT_CLAIM_LIMIT = 25;
const FALLBACK_RETRY_MS = 24 * 60 * 60 * 1000;

export const list = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("scheduledJobs")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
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

export const remove = internalMutation({
  args: { id: v.id("scheduledJobs") },
  handler: async (ctx, args) => {
    await ctx.db.delete(args.id);
  },
});
