import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { isOlderHeartbeat } from "./cronHealthState";

const MAX_ERROR_LENGTH = 500;

export const record = internalMutation({
  args: {
    triggeredAt: v.number(),
    success: v.optional(v.boolean()),
    httpSucceeded: v.optional(v.boolean()),
    error: v.optional(v.string()),
    jobsProcessed: v.optional(v.number()),
    failedJobs: v.optional(v.number()),
    budgetExhausted: v.optional(v.boolean()),
    responseMalformed: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("cronHealth")
      .withIndex("by_key", (q) => q.eq("key", "executor"))
      .unique();

    // Concurrent triggers can finish out of order. Never let an older outcome
    // overwrite the health state of a newer invocation.
    if (existing && isOlderHeartbeat(args.triggeredAt, existing.lastTriggerAt)) {
      return existing._id;
    }

    const outcome =
      args.success === undefined
        ? {}
        : args.success
          ? {
              lastSuccessAt: Date.now(),
              lastError: undefined,
              lastErrorAt: undefined,
              lastJobsProcessed: args.jobsProcessed,
              lastFailedJobs: args.failedJobs,
              lastBudgetExhausted: args.budgetExhausted,
              lastResponseMalformed: args.responseMalformed,
            }
          : {
              lastError: (args.error ?? "Unknown trigger failure").slice(
                0,
                MAX_ERROR_LENGTH
              ),
              lastErrorAt: Date.now(),
              lastJobsProcessed: args.jobsProcessed,
              lastFailedJobs: args.failedJobs,
              lastBudgetExhausted: args.budgetExhausted,
              lastResponseMalformed: args.responseMalformed,
            };

    const value = {
      lastTriggerAt: args.triggeredAt,
      ...(args.httpSucceeded
        ? { lastHttpSuccessAt: Date.now() }
        : {}),
      ...outcome,
    };

    if (existing) {
      await ctx.db.patch(existing._id, value);
      return existing._id;
    }

    return await ctx.db.insert("cronHealth", {
      key: "executor",
      ...value,
    });
  },
});

export const get = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("cronHealth")
      .withIndex("by_key", (q) => q.eq("key", "executor"))
      .unique();
  },
});
