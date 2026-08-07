import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";

export const list = internalQuery({
  args: {
    userId: v.id("users"),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit || 50;
    return await ctx.db
      .query("purchases")
      .withIndex("by_user_and_date", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(limit);
  },
});

export const getStats = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const all = await ctx.db
      .query("purchases")
      .withIndex("by_user_and_date", (q) => q.eq("userId", args.userId))
      .collect();
    const purchases = all.filter((p) => p.status === "filled");

    const totalBTC = purchases.reduce((sum, p) => sum + p.btcReceived, 0);
    const totalAUD = purchases.reduce((sum, p) => sum + p.amountAUD, 0);
    const avgPrice = totalBTC > 0 ? totalAUD / totalBTC : 0;

    return {
      totalBTC,
      totalAUD,
      avgPrice,
      totalPurchases: purchases.length,
    };
  },
});

export const create = internalMutation({
  args: {
    userId: v.id("users"),
    strategyId: v.optional(v.id("strategies")),
    strategyType: v.string(),
    amountAUD: v.number(),
    price: v.number(),
    btcReceived: v.number(),
    orderId: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("filled"),
      v.literal("partial"),
      v.literal("cancelled"),
      v.literal("failed")
    ),
    attemptKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const attemptKey = args.attemptKey;

    if (attemptKey !== undefined) {
      const existing = await ctx.db
        .query("purchases")
        .withIndex("by_attempt_key", (q) => q.eq("attemptKey", attemptKey))
        .first();

      if (existing) {
        // The executor records the order before reconciling it and again afterwards
        // under the same attemptKey, so the second write refines the first rather than
        // inserting a duplicate. A late "pending" re-send never undoes a reconciled row.
        if (args.status === "pending" && existing.status !== "pending") {
          return existing._id;
        }

        await ctx.db.patch(existing._id, {
          strategyId: args.strategyId ?? existing.strategyId,
          strategyType: args.strategyType,
          amountAUD: args.amountAUD,
          price: args.price,
          btcReceived: args.btcReceived,
          orderId: args.orderId,
          status: args.status,
        });
        return existing._id;
      }
    }

    return await ctx.db.insert("purchases", {
      ...args,
      createdAt: Date.now(),
    });
  },
});

export const updateStatus = internalMutation({
  args: {
    id: v.id("purchases"),
    status: v.union(
      v.literal("pending"),
      v.literal("filled"),
      v.literal("partial"),
      v.literal("cancelled"),
      v.literal("failed")
    ),
    btcReceived: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { id, ...updates } = args;
    const filteredUpdates = Object.fromEntries(
      Object.entries(updates).filter(([, value]) => value !== undefined)
    );
    await ctx.db.patch(id, filteredUpdates);
  },
});
