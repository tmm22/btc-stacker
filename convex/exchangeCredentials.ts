import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";

// The executor always names the tenant explicitly. A duplicate credential row is
// an invalid state and .unique() deliberately fails closed instead of selecting one.
export const getForExecutor = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("exchangeCredentials")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
  },
});

// Reserve a credential document ID before v2 encryption so that ID can be part
// of AES-GCM AAD. This is allowed only for a new WorkOS identity with no trading
// state; creating a row for the legacy scheduled user would block its fallback.
export const createPending = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user?.workosUserId || user.tradingEnabled !== false) {
      throw new Error("Credential staging requires a disabled WorkOS identity");
    }

    const [existing, strategies, jobs] = await Promise.all([
      ctx.db
        .query("exchangeCredentials")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .unique(),
      ctx.db
        .query("strategies")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .take(1),
      ctx.db
        .query("scheduledJobs")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .take(1),
    ]);

    if (existing || strategies.length > 0 || jobs.length > 0) {
      throw new Error("Credential staging destination is not empty");
    }

    const now = Date.now();
    return await ctx.db.insert("exchangeCredentials", {
      userId: args.userId,
      encryptedApiKey: "pending",
      encryptedApiSecret: "pending",
      createdAt: now,
      updatedAt: now,
    });
  },
});

// Rotation is compare-and-swap across both encrypted fields. An executor holding
// an old snapshot therefore cannot overwrite credentials saved after its read.
export const compareAndSwapRotation = internalMutation({
  args: {
    id: v.id("exchangeCredentials"),
    userId: v.id("users"),
    expectedEncryptedApiKey: v.string(),
    expectedEncryptedApiSecret: v.string(),
    encryptedApiKey: v.string(),
    encryptedApiSecret: v.string(),
  },
  handler: async (ctx, args) => {
    const byUser = await ctx.db
      .query("exchangeCredentials")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();

    if (!byUser || byUser._id !== args.id) {
      return { updated: false as const, reason: "not_found" as const };
    }

    if (
      byUser.encryptedApiKey !== args.expectedEncryptedApiKey ||
      byUser.encryptedApiSecret !== args.expectedEncryptedApiSecret
    ) {
      return { updated: false as const, reason: "conflict" as const };
    }

    await ctx.db.patch(byUser._id, {
      encryptedApiKey: args.encryptedApiKey,
      encryptedApiSecret: args.encryptedApiSecret,
      updatedAt: Date.now(),
    });

    return { updated: true as const };
  },
});

export const markVerified = internalMutation({
  args: {
    id: v.id("exchangeCredentials"),
    userId: v.id("users"),
    expectedEncryptedApiKey: v.string(),
    expectedEncryptedApiSecret: v.string(),
  },
  handler: async (ctx, args) => {
    const credential = await ctx.db
      .query("exchangeCredentials")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();

    if (!credential || credential._id !== args.id) {
      return { verified: false as const, reason: "not_found" as const };
    }
    if (
      credential.encryptedApiKey !== args.expectedEncryptedApiKey ||
      credential.encryptedApiSecret !== args.expectedEncryptedApiSecret
    ) {
      return { verified: false as const, reason: "conflict" as const };
    }
    if (
      !credential.encryptedApiKey.startsWith("v2:") ||
      !credential.encryptedApiSecret.startsWith("v2:")
    ) {
      return { verified: false as const, reason: "invalid_version" as const };
    }

    const now = Date.now();
    await ctx.db.patch(credential._id, { verifiedAt: now, updatedAt: now });
    return { verified: true as const, verifiedAt: now };
  },
});
