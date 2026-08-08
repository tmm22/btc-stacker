import { v } from "convex/values";
import { authenticatedQuery } from "./tenantAuth";

export const getAccountState = authenticatedQuery({
  args: {},
  handler: async (ctx) => {
    const credential = await ctx.db
      .query("exchangeCredentials")
      .withIndex("by_user", (q) => q.eq("userId", ctx.tenant._id))
      .unique();

    return {
      tradingEnabled: ctx.tenant.tradingEnabled === true,
      credentialPresent: credential !== null,
      credentialVerified: credential?.verifiedAt !== undefined,
    };
  },
});

// This locator is safe to call with the user's WorkOS token: document IDs are
// not secrets, and no credential ciphertext crosses the public Convex boundary.
// The Next server uses the result to bind its separate server-secret read to the
// exact authenticated tenant and credential row.
export const getCredentialLocator = authenticatedQuery({
  args: {},
  handler: async (ctx) => {
    const credential = await ctx.db
      .query("exchangeCredentials")
      .withIndex("by_user", (q) => q.eq("userId", ctx.tenant._id))
      .unique();

    return {
      userId: ctx.tenant._id,
      credentialId: credential?._id ?? null,
      credentialVerified: credential?.verifiedAt !== undefined,
    };
  },
});

export const listStrategies = authenticatedQuery({
  args: {},
  handler: async (ctx) => {
    const strategies = await ctx.db
      .query("strategies")
      .withIndex("by_user", (q) => q.eq("userId", ctx.tenant._id))
      .collect();

    return await Promise.all(
      strategies.map(async (strategy) => {
        const job = await ctx.db
          .query("scheduledJobs")
          .withIndex("by_strategy", (q) => q.eq("strategyId", strategy._id))
          .unique();

        if (job && job.userId !== ctx.tenant._id) {
          throw new Error("Strategy schedule ownership is invalid");
        }

        return {
          type: strategy.type,
          enabled: strategy.enabled,
          config: strategy.config,
          cronExpression: job?.cronExpression ?? null,
          nextRun: job?.nextRun ?? null,
          // Preserve the existing API contract: job.lastRun is claim time,
          // while strategy.lastRun is updated later by execution reporting.
          lastRun: job?.lastRun ?? null,
          lastError: job?.lastError ?? null,
          lastErrorAt: job?.lastErrorAt ?? null,
        };
      })
    );
  },
});

export const listPurchases = authenticatedQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 50;
    if (!Number.isInteger(limit) || limit <= 0 || limit > 500) {
      throw new Error("Invalid purchase limit");
    }

    const purchases = await ctx.db
      .query("purchases")
      .withIndex("by_user_and_date", (q) =>
        q.eq("userId", ctx.tenant._id)
      )
      .order("desc")
      .take(limit);

    return purchases.map((purchase) => ({
      id: purchase._id,
      strategyType: purchase.strategyType,
      amountAUD: purchase.amountAUD,
      price: purchase.price,
      btcReceived: purchase.btcReceived,
      status: purchase.status,
      createdAt: purchase.createdAt,
    }));
  },
});
