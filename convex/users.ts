import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";

export const upsertLegacyApiKeys = internalMutation({
  args: {
    encryptedApiKey: v.string(),
    encryptedApiSecret: v.string(),
  },
  handler: async (ctx, args) => {
    const users = await ctx.db.query("users").collect();
    const legacyOwners = users.filter(
      (user) =>
        user.workosUserId === undefined &&
        user.encryptedApiKey !== undefined &&
        user.encryptedApiSecret !== undefined
    );

    if (legacyOwners.length === 1) {
      await ctx.db.patch(legacyOwners[0]._id, {
        encryptedApiKey: args.encryptedApiKey,
        encryptedApiSecret: args.encryptedApiSecret,
      });
      return {
        updated: true as const,
        created: false as const,
        userId: legacyOwners[0]._id,
      };
    }

    if (users.length === 0) {
      const userId = await ctx.db.insert("users", {
        encryptedApiKey: args.encryptedApiKey,
        encryptedApiSecret: args.encryptedApiSecret,
        createdAt: Date.now(),
      });
      return { updated: true as const, created: true as const, userId };
    }

    return { updated: false as const, reason: "conflict" as const };
  },
});

export const get = internalQuery({
  args: { id: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.id);
  },
});

export const getInternal = internalQuery({
  args: { id: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.id);
  },
});

export const getFirst = internalQuery({
  args: {},
  handler: async (ctx) => {
    const users = await ctx.db.query("users").take(1);
    return users[0] || null;
  },
});

// Operator-only migration/acceptance inspection. This intentionally returns
// presence flags and counts, never credential ciphertext or user email.
export const inspectByWorkosUserId = internalQuery({
  args: { workosUserId: v.string() },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_workos_user_id", (q) =>
        q.eq("workosUserId", args.workosUserId)
      )
      .unique();

    if (!user) {
      return null;
    }

    const [credentials, strategies, jobs, purchases] = await Promise.all([
      ctx.db
        .query("exchangeCredentials")
        .withIndex("by_user", (q) => q.eq("userId", user._id))
        .collect(),
      ctx.db
        .query("strategies")
        .withIndex("by_user", (q) => q.eq("userId", user._id))
        .collect(),
      ctx.db
        .query("scheduledJobs")
        .withIndex("by_user", (q) => q.eq("userId", user._id))
        .collect(),
      ctx.db
        .query("purchases")
        .withIndex("by_user_and_date", (q) => q.eq("userId", user._id))
        .collect(),
    ]);

    return {
      userId: user._id,
      tradingEnabled: user.tradingEnabled === true,
      legacyCredentialFieldsPresent:
        user.encryptedApiKey !== undefined ||
        user.encryptedApiSecret !== undefined,
      credentialCount: credentials.length,
      verifiedCredentialCount: credentials.filter(
        (credential) => credential.verifiedAt !== undefined
      ).length,
      strategyCount: strategies.length,
      jobCount: jobs.length,
      purchaseCount: purchases.length,
    };
  },
});

export const ensureForIdentity = internalMutation({
  args: {
    workosUserId: v.string(),
    email: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("users")
      .withIndex("by_workos_user_id", (q) =>
        q.eq("workosUserId", args.workosUserId)
      )
      .unique();

    if (existing) {
      const updates: { email?: string; tradingEnabled?: boolean } = {};
      if (existing.email !== args.email) {
        updates.email = args.email;
      }
      if (existing.tradingEnabled === undefined) {
        updates.tradingEnabled = false;
      }
      if (Object.keys(updates).length > 0) {
        await ctx.db.patch(existing._id, updates);
      }
      return existing._id;
    }

    return await ctx.db.insert("users", {
      workosUserId: args.workosUserId,
      email: args.email,
      tradingEnabled: false,
      createdAt: Date.now(),
    });
  },
});

export const compareAndSwapLegacyRotation = internalMutation({
  args: {
    id: v.id("users"),
    expectedEncryptedApiKey: v.string(),
    expectedEncryptedApiSecret: v.string(),
    encryptedApiKey: v.string(),
    encryptedApiSecret: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.id);
    if (
      !user ||
      user.workosUserId !== undefined ||
      user.encryptedApiKey === undefined ||
      user.encryptedApiSecret === undefined
    ) {
      return { updated: false as const, reason: "not_found" as const };
    }
    if (
      user.encryptedApiKey !== args.expectedEncryptedApiKey ||
      user.encryptedApiSecret !== args.expectedEncryptedApiSecret
    ) {
      return { updated: false as const, reason: "conflict" as const };
    }

    await ctx.db.patch(user._id, {
      encryptedApiKey: args.encryptedApiKey,
      encryptedApiSecret: args.encryptedApiSecret,
    });
    return { updated: true as const };
  },
});
