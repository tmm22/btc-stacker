import { internalMutation, internalQuery } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { v } from "convex/values";

const EXPECTED_STRATEGY_COUNT = 6;
const EXPECTED_JOB_COUNT = 6;

const expectedJobValidator = v.object({
  jobId: v.id("scheduledJobs"),
  strategyId: v.id("strategies"),
  nextRun: v.number(),
  cronExpression: v.string(),
  enabled: v.boolean(),
});

type ExpectedJob = {
  jobId: Id<"scheduledJobs">;
  strategyId: Id<"strategies">;
  nextRun: number;
  cronExpression: string;
  enabled: boolean;
};

function assertExactSchedule(
  strategies: Doc<"strategies">[],
  jobs: Doc<"scheduledJobs">[],
  expectedJobs: ExpectedJob[]
) {
  if (strategies.length !== EXPECTED_STRATEGY_COUNT) {
    throw new Error("Source must have exactly 6 strategies");
  }
  if (jobs.length !== EXPECTED_JOB_COUNT) {
    throw new Error("Source must have exactly 6 scheduled jobs");
  }
  if (expectedJobs.length !== EXPECTED_JOB_COUNT) {
    throw new Error("Expected schedule must contain exactly 6 jobs");
  }

  const strategyIds = new Set(strategies.map((strategy) => strategy._id));
  if (new Set(strategies.map((strategy) => strategy.type)).size !== 6) {
    throw new Error("Source strategy types must be unique");
  }

  const expectedByJobId = new Map(
    expectedJobs.map((expected) => [expected.jobId, expected])
  );
  if (expectedByJobId.size !== EXPECTED_JOB_COUNT) {
    throw new Error("Expected schedule contains duplicate job IDs");
  }
  if (
    new Set(expectedJobs.map((expected) => expected.strategyId)).size !==
    EXPECTED_STRATEGY_COUNT
  ) {
    throw new Error("Expected schedule must contain one job per strategy");
  }

  const scheduledStrategyIds = new Set<Id<"strategies">>();
  for (const job of jobs) {
    if (!strategyIds.has(job.strategyId)) {
      throw new Error("Scheduled job does not belong to a source strategy");
    }
    scheduledStrategyIds.add(job.strategyId);

    const expected = expectedByJobId.get(job._id);
    if (!expected) {
      throw new Error("Scheduled job is absent from the expected snapshot");
    }
    if (
      expected.strategyId !== job.strategyId ||
      expected.nextRun !== job.nextRun ||
      expected.cronExpression !== job.cronExpression ||
      expected.enabled !== job.enabled
    ) {
      throw new Error("Scheduled job does not match the expected snapshot");
    }
  }

  if (scheduledStrategyIds.size !== EXPECTED_STRATEGY_COUNT) {
    throw new Error("Source must have exactly one scheduled job per strategy");
  }
}

function assertPurchaseStrategies(
  purchases: Doc<"purchases">[],
  strategies: Doc<"strategies">[]
) {
  const strategyIds = new Set(strategies.map((strategy) => strategy._id));
  for (const purchase of purchases) {
    if (purchase.strategyId && !strategyIds.has(purchase.strategyId)) {
      throw new Error("Purchase does not belong to a source strategy");
    }
  }
}

function assertNoInFlightAttempts(jobs: Doc<"scheduledJobs">[]) {
  for (const job of jobs) {
    if (
      job.lastAttemptKey !== undefined &&
      job.lastAttemptFinalizedAt === undefined
    ) {
      throw new Error("Scheduled job has an unfinalized execution attempt");
    }
  }
}

function isV2Ciphertext(value: string) {
  const parts = value.split(":");
  return (
    parts.length === 5 &&
    parts[0] === "v2" &&
    parts.slice(1).every((part) => part.length > 0)
  );
}

function assertVerifiedV2Credential(
  credential: Doc<"exchangeCredentials"> | null
) {
  if (!credential) {
    throw new Error("Destination credential is missing");
  }
  if (
    credential.verifiedAt === undefined ||
    !Number.isFinite(credential.verifiedAt) ||
    credential.verifiedAt <= 0
  ) {
    throw new Error("Destination credential is not verified");
  }
  if (
    !isV2Ciphertext(credential.encryptedApiKey) ||
    !isV2Ciphertext(credential.encryptedApiSecret)
  ) {
    throw new Error("Destination credential is not v2 encrypted");
  }
}

function assertIdentity(
  user: Doc<"users"> | null,
  indexedIdentity: Doc<"users"> | null,
  userId: Id<"users">,
  workosUserId: string
) {
  if (
    !user ||
    user._id !== userId ||
    user.workosUserId !== workosUserId ||
    user.email === undefined ||
    user.email.length === 0 ||
    !indexedIdentity ||
    indexedIdentity._id !== userId
  ) {
    throw new Error("Destination WorkOS identity is invalid");
  }
}

export const preflight = internalQuery({
  args: {
    userId: v.id("users"),
    workosUserId: v.string(),
    expectedJobs: v.array(expectedJobValidator),
  },
  handler: async (ctx, args) => {
    const [user, indexedIdentity, credential, strategies, jobs, purchases] =
      await Promise.all([
        ctx.db.get(args.userId),
        ctx.db
          .query("users")
          .withIndex("by_workos_user_id", (q) =>
            q.eq("workosUserId", args.workosUserId)
          )
          .unique(),
        ctx.db
          .query("exchangeCredentials")
          .withIndex("by_user", (q) => q.eq("userId", args.userId))
          .unique(),
        ctx.db
          .query("strategies")
          .withIndex("by_user", (q) => q.eq("userId", args.userId))
          .collect(),
        ctx.db
          .query("scheduledJobs")
          .withIndex("by_user", (q) => q.eq("userId", args.userId))
          .collect(),
        ctx.db
          .query("purchases")
          .withIndex("by_user_and_date", (q) => q.eq("userId", args.userId))
          .collect(),
      ]);

    assertIdentity(user, indexedIdentity, args.userId, args.workosUserId);
    if (user!.tradingEnabled !== true) {
      throw new Error("Destination trading is not enabled");
    }
    if (
      user!.encryptedApiKey !== undefined ||
      user!.encryptedApiSecret !== undefined
    ) {
      throw new Error("Destination still has legacy credentials");
    }
    assertVerifiedV2Credential(credential);
    assertNoInFlightAttempts(jobs);
    assertExactSchedule(strategies, jobs, args.expectedJobs);
    assertPurchaseStrategies(purchases, strategies);

    return {
      ready: true as const,
      userId: args.userId,
      credentialId: credential!._id,
      strategyCount: strategies.length,
      jobCount: jobs.length,
      purchaseCount: purchases.length,
    };
  },
});

export const adoptLegacyUser = internalMutation({
  args: {
    legacyUserId: v.id("users"),
    destinationUserId: v.id("users"),
    destinationWorkosUserId: v.string(),
    expectedJobs: v.array(expectedJobValidator),
  },
  handler: async (ctx, args) => {
    if (args.legacyUserId === args.destinationUserId) {
      throw new Error("Legacy and destination users must be different");
    }

    const [
      legacyUser,
      destinationUser,
      indexedIdentity,
      sourceCredential,
      destinationCredential,
      sourceStrategies,
      sourceJobs,
      sourcePurchases,
      destinationStrategies,
      destinationJobs,
      destinationPurchases,
    ] = await Promise.all([
      ctx.db.get(args.legacyUserId),
      ctx.db.get(args.destinationUserId),
      ctx.db
        .query("users")
        .withIndex("by_workos_user_id", (q) =>
          q.eq("workosUserId", args.destinationWorkosUserId)
        )
        .unique(),
      ctx.db
        .query("exchangeCredentials")
        .withIndex("by_user", (q) => q.eq("userId", args.legacyUserId))
        .unique(),
      ctx.db
        .query("exchangeCredentials")
        .withIndex("by_user", (q) => q.eq("userId", args.destinationUserId))
        .unique(),
      ctx.db
        .query("strategies")
        .withIndex("by_user", (q) => q.eq("userId", args.legacyUserId))
        .collect(),
      ctx.db
        .query("scheduledJobs")
        .withIndex("by_user", (q) => q.eq("userId", args.legacyUserId))
        .collect(),
      ctx.db
        .query("purchases")
        .withIndex("by_user_and_date", (q) => q.eq("userId", args.legacyUserId))
        .collect(),
      ctx.db
        .query("strategies")
        .withIndex("by_user", (q) => q.eq("userId", args.destinationUserId))
        .collect(),
      ctx.db
        .query("scheduledJobs")
        .withIndex("by_user", (q) => q.eq("userId", args.destinationUserId))
        .collect(),
      ctx.db
        .query("purchases")
        .withIndex("by_user_and_date", (q) =>
          q.eq("userId", args.destinationUserId)
        )
        .collect(),
    ]);

    if (
      !legacyUser ||
      legacyUser.workosUserId !== undefined ||
      !legacyUser.encryptedApiKey ||
      !legacyUser.encryptedApiSecret
    ) {
      throw new Error("Legacy user is invalid");
    }
    assertIdentity(
      destinationUser,
      indexedIdentity,
      args.destinationUserId,
      args.destinationWorkosUserId
    );
    if (
      destinationUser!.tradingEnabled !== false ||
      destinationUser!.encryptedApiKey !== undefined ||
      destinationUser!.encryptedApiSecret !== undefined
    ) {
      throw new Error("Destination user is not a disabled empty identity");
    }
    if (sourceCredential) {
      throw new Error("Legacy user already has tenant credentials");
    }
    assertVerifiedV2Credential(destinationCredential);
    if (
      destinationStrategies.length > 0 ||
      destinationJobs.length > 0 ||
      destinationPurchases.length > 0
    ) {
      throw new Error("Destination trading data is not empty");
    }

    // Adoption must never race an executor that still holds the legacy user and
    // credential snapshot. In particular, its deferred legacy key rotation could
    // otherwise arrive after the user pointer changes and target the wrong row.
    assertNoInFlightAttempts(sourceJobs);
    assertExactSchedule(sourceStrategies, sourceJobs, args.expectedJobs);
    assertPurchaseStrategies(sourcePurchases, sourceStrategies);

    for (const strategy of sourceStrategies) {
      await ctx.db.patch(strategy._id, { userId: args.destinationUserId });
    }
    for (const job of sourceJobs) {
      // Load-bearing: adoption may change only the tenant pointer. The claimed
      // slot, next run, cron, errors, and re-arm state remain byte-for-byte intact.
      await ctx.db.patch(job._id, { userId: args.destinationUserId });
    }
    for (const purchase of sourcePurchases) {
      await ctx.db.patch(purchase._id, { userId: args.destinationUserId });
    }
    await ctx.db.patch(args.destinationUserId, { tradingEnabled: true });
    await ctx.db.delete(args.legacyUserId);

    return {
      adopted: true as const,
      strategyCount: sourceStrategies.length,
      jobCount: sourceJobs.length,
      purchaseCount: sourcePurchases.length,
    };
  },
});
