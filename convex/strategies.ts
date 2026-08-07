import { internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { strategyConfigValidator } from "./validators";

export const list = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("strategies")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
  },
});

export const get = internalQuery({
  args: { id: v.id("strategies") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.id);
  },
});

export const getInternal = internalQuery({
  args: { id: v.id("strategies") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.id);
  },
});

export const getByUserAndType = internalQuery({
  args: {
    userId: v.id("users"),
    type: v.union(
      v.literal("dca"),
      v.literal("value_averaging"),
      v.literal("moving_average"),
      v.literal("rsi"),
      v.literal("drawdown"),
      v.literal("volatility")
    ),
  },
  handler: async (ctx, args) => {
    const strategies = await ctx.db
      .query("strategies")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    return strategies.find((strategy) => strategy.type === args.type) || null;
  },
});

export const create = internalMutation({
  args: {
    userId: v.id("users"),
    type: v.union(
      v.literal("dca"),
      v.literal("value_averaging"),
      v.literal("moving_average"),
      v.literal("rsi"),
      v.literal("drawdown"),
      v.literal("volatility")
    ),
    enabled: v.boolean(),
    config: strategyConfigValidator,
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("strategies", {
      userId: args.userId,
      type: args.type,
      enabled: args.enabled,
      config: args.config,
    });
  },
});

export const update = internalMutation({
  args: {
    id: v.id("strategies"),
    enabled: v.optional(v.boolean()),
    config: v.optional(strategyConfigValidator),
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

export const toggle = internalMutation({
  args: {
    id: v.id("strategies"),
    enabled: v.boolean(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.id, { enabled: args.enabled });
  },
});

export const updateLastRunInternal = internalMutation({
  args: {
    id: v.id("strategies"),
    lastRun: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.id, { lastRun: args.lastRun });
  },
});
