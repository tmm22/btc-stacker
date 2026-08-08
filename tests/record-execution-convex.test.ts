import { describe, expect, test } from "bun:test";
import { convexTest } from "convex-test";
import { internal } from "@/convex/_generated/api";
import schema from "@/convex/schema";

const modules = {
  "./_generated/api.js": () => import("@/convex/_generated/api"),
  "./scheduledJobs.ts": () => import("@/convex/scheduledJobs"),
};

function backend() {
  return convexTest(schema, modules);
}

async function seedClaimedAttempt(
  t: ReturnType<typeof backend>,
  options: {
    mismatchedStrategyOwner?: boolean;
    due?: boolean;
    previouslyFinalized?: boolean;
  } = {}
) {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      encryptedApiKey: "encrypted-key",
      encryptedApiSecret: "encrypted-secret",
      createdAt: 1,
    });
    const strategyUserId = options.mismatchedStrategyOwner
      ? await ctx.db.insert("users", {
          encryptedApiKey: "other-key",
          encryptedApiSecret: "other-secret",
          createdAt: 2,
        })
      : userId;
    const strategyId = await ctx.db.insert("strategies", {
      userId: strategyUserId,
      type: "dca",
      enabled: true,
      config: { amountAUD: 90, frequency: "monthly" },
    });
    const nextRun = Date.now() + (options.due ? -60_000 : 60 * 60_000);
    const jobId = await ctx.db.insert("scheduledJobs", {
      userId,
      strategyId,
      cronExpression: "0 9 1 * *",
      enabled: true,
      nextRun,
      lastAttemptKey: "claimed-attempt",
      lastAttemptFinalizedAt: options.previouslyFinalized ? 123 : undefined,
      lastError: "old error",
      lastErrorAt: 1,
    });

    return { userId, strategyId, jobId, nextRun };
  });
}

const pendingPurchase = {
  amountAUD: 90,
  price: 180_000,
  btcReceived: 0.0005,
  orderId: "123",
  status: "pending" as const,
};

describe("recordExecution Convex transaction", () => {
  test("claimDue clears prior finalization before the claimed attempt is reported", async () => {
    const t = backend();
    const ids = await seedClaimedAttempt(t, {
      due: true,
      previouslyFinalized: true,
    });
    const now = Date.now();

    const claims = await t.mutation(internal.scheduledJobs.claimDue, {
      now,
      limit: 1,
    });
    expect(claims).toHaveLength(1);
    const expectedAttemptKey = `${ids.jobId}:${ids.nextRun}`;
    expect(claims[0]?.attemptKey).toBe(expectedAttemptKey);
    const claimedJob = await t.run(async (ctx) => await ctx.db.get(ids.jobId));
    expect(claimedJob?.lastAttemptKey).toBe(expectedAttemptKey);
    expect(claimedJob?.lastAttemptFinalizedAt).toBeUndefined();
    expect(claimedJob?.nextRun).toBeGreaterThan(now);

    const result = await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: expectedAttemptKey,
      purchase: pendingPurchase,
    });
    expect(result.accepted).toBe(true);
    const purchase = await t.run(
      async (ctx) => await ctx.db.query("purchases").unique()
    );
    expect(purchase).toMatchObject({
      userId: ids.userId,
      strategyId: ids.strategyId,
      attemptKey: expectedAttemptKey,
      orderId: "123",
    });
  });

  test("atomically derives ownership, inserts the purchase, and updates outcome state", async () => {
    const t = backend();
    const ids = await seedClaimedAttempt(t);

    const result = await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      purchase: pendingPurchase,
    });

    expect(result.accepted).toBe(true);
    const state = await t.run(async (ctx) => ({
      purchase: await ctx.db.query("purchases").unique(),
      strategy: await ctx.db.get(ids.strategyId),
      job: await ctx.db.get(ids.jobId),
    }));
    expect(state.purchase).toMatchObject({
      userId: ids.userId,
      strategyId: ids.strategyId,
      strategyType: "dca",
      attemptKey: "claimed-attempt",
      orderId: "123",
      status: "pending",
    });
    expect(state.strategy?.lastRun).toEqual(expect.any(Number));
    expect(state.job?.lastError).toBeUndefined();
    expect(state.job?.lastAttemptFinalizedAt).toBeUndefined();
  });

  test("finalizes and refines one order, then ignores contradictory late reports", async () => {
    const t = backend();
    const ids = await seedClaimedAttempt(t);
    await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      purchase: pendingPurchase,
    });
    await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      finalize: true,
      purchase: {
        ...pendingPurchase,
        amountAUD: 89.5,
        btcReceived: 0.000497,
        status: "filled",
      },
    });

    const late = await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      failure: { error: "late contradictory failure" },
      rearmAt: Date.now() + 5 * 60_000,
    });
    expect(late).toMatchObject({ accepted: true, duplicate: true });

    const state = await t.run(async (ctx) => ({
      purchase: await ctx.db.query("purchases").unique(),
      job: await ctx.db.get(ids.jobId),
    }));
    expect(state.purchase).toMatchObject({
      orderId: "123",
      status: "filled",
      amountAUD: 89.5,
    });
    expect(state.job?.nextRun).toBe(ids.nextRun);
    expect(state.job?.lastAttemptFinalizedAt).toEqual(expect.any(Number));
    expect(state.job?.lastError).toBeUndefined();
  });

  test("a purchase row blocks rearm even before the explicit final report", async () => {
    const t = backend();
    const ids = await seedClaimedAttempt(t);
    await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      purchase: pendingPurchase,
    });

    await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      failure: { error: "reporting failed after order placement" },
      rearmAt: Date.now() + 5 * 60_000,
    });

    const job = await t.run(async (ctx) => await ctx.db.get(ids.jobId));
    expect(job?.nextRun).toBe(ids.nextRun);
    expect(job?.lastError).toBe("reporting failed after order placement");
    expect(job?.lastAttemptFinalizedAt).toEqual(expect.any(Number));
  });

  test("a proven pre-order failure may only move the next run earlier", async () => {
    const t = backend();
    const ids = await seedClaimedAttempt(t);
    const rearmAt = Date.now() + 5 * 60_000;

    await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      failure: { error: "market data unavailable" },
      rearmAt,
    });

    const job = await t.run(async (ctx) => await ctx.db.get(ids.jobId));
    expect(job?.nextRun).toBe(rearmAt);
    expect(job?.nextRun).toBeLessThan(ids.nextRun);
    expect(job?.rearmCount).toBe(1);
  });

  test("later, equal, and past rearm requests cannot change nextRun", async () => {
    const cases = [
      { name: "later", getRearmAt: (nextRun: number) => nextRun + 1_000 },
      { name: "equal", getRearmAt: (nextRun: number) => nextRun },
      { name: "past", getRearmAt: () => Date.now() - 1_000 },
    ];

    for (const testCase of cases) {
      const t = backend();
      const ids = await seedClaimedAttempt(t);
      await t.mutation(internal.scheduledJobs.recordExecution, {
        jobId: ids.jobId,
        attemptKey: "claimed-attempt",
        failure: { error: `${testCase.name} rearm` },
        rearmAt: testCase.getRearmAt(ids.nextRun),
      });

      const job = await t.run(async (ctx) => await ctx.db.get(ids.jobId));
      expect(job?.nextRun).toBe(ids.nextRun);
      expect(job?.rearmCount).toBeUndefined();
    }
  });

  test("a capped rearm chain cannot change nextRun", async () => {
    const t = backend();
    const ids = await seedClaimedAttempt(t);
    await t.run(async (ctx) => {
      await ctx.db.patch(ids.jobId, {
        rearmCount: 3,
        lastRearmAt: Date.now(),
      });
    });

    await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      failure: { error: "capped rearm" },
      rearmAt: Date.now() + 5 * 60_000,
    });

    const job = await t.run(async (ctx) => await ctx.db.get(ids.jobId));
    expect(job?.nextRun).toBe(ids.nextRun);
    expect(job?.rearmCount).toBe(3);
    expect(job?.lastError).toBe("capped rearm");
  });

  test("rejects a conflicting order ID without overwriting purchase history", async () => {
    const t = backend();
    const ids = await seedClaimedAttempt(t);
    await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      purchase: pendingPurchase,
    });

    const result = await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      finalize: true,
      purchase: { ...pendingPurchase, orderId: "456", status: "filled" },
    });

    expect(result).toMatchObject({ accepted: false, reason: "order_id_conflict" });
    const state = await t.run(async (ctx) => ({
      purchase: await ctx.db.query("purchases").unique(),
      job: await ctx.db.get(ids.jobId),
    }));
    expect(state.purchase?.orderId).toBe("123");
    expect(state.purchase?.status).toBe("pending");
    expect(state.job?.lastError).toBe(
      "Conflicting exchange order IDs for one attempt"
    );
    expect(state.job?.lastAttemptFinalizedAt).toEqual(expect.any(Number));
  });

  test("a stale attempt is rejected without any database write", async () => {
    const t = backend();
    const ids = await seedClaimedAttempt(t);

    const result = await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "stale-attempt",
      purchase: pendingPurchase,
    });

    expect(result).toMatchObject({ accepted: false, reason: "stale_attempt" });
    const state = await t.run(async (ctx) => ({
      purchases: await ctx.db.query("purchases").collect(),
      strategy: await ctx.db.get(ids.strategyId),
      job: await ctx.db.get(ids.jobId),
    }));
    expect(state.purchases).toHaveLength(0);
    expect(state.strategy?.lastRun).toBeUndefined();
    expect(state.job).toMatchObject({
      nextRun: ids.nextRun,
      lastError: "old error",
      lastErrorAt: 1,
    });
    expect(state.job?.lastAttemptFinalizedAt).toBeUndefined();
  });

  test("invalid strategy ownership is rejected and made visible on the job", async () => {
    const t = backend();
    const ids = await seedClaimedAttempt(t, { mismatchedStrategyOwner: true });

    const result = await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      failure: { error: "caller-controlled text" },
    });

    expect(result).toMatchObject({
      accepted: false,
      reason: "invalid_job_strategy",
    });
    const state = await t.run(async (ctx) => ({
      purchases: await ctx.db.query("purchases").collect(),
      job: await ctx.db.get(ids.jobId),
    }));
    expect(state.purchases).toHaveLength(0);
    expect(state.job?.lastError).toBe(
      "Scheduled job strategy ownership is invalid"
    );
    expect(state.job?.lastAttemptFinalizedAt).toEqual(expect.any(Number));
  });

  test("purchase ownership cannot cross tenant boundaries", async () => {
    const t = backend();
    const ids = await seedClaimedAttempt(t);
    const foreignPurchaseId = await t.run(async (ctx) => {
      const foreignUserId = await ctx.db.insert("users", {
        encryptedApiKey: "foreign-key",
        encryptedApiSecret: "foreign-secret",
        createdAt: 3,
      });
      return await ctx.db.insert("purchases", {
        userId: foreignUserId,
        strategyType: "dca",
        amountAUD: 1,
        price: 1,
        btcReceived: 1,
        orderId: "foreign-order",
        status: "pending",
        attemptKey: "claimed-attempt",
        createdAt: 3,
      });
    });

    const result = await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      purchase: pendingPurchase,
    });

    expect(result).toMatchObject({
      accepted: false,
      reason: "attempt_owner_mismatch",
    });
    const state = await t.run(async (ctx) => ({
      purchase: await ctx.db.get(foreignPurchaseId),
      strategy: await ctx.db.get(ids.strategyId),
      job: await ctx.db.get(ids.jobId),
    }));
    expect(state.purchase).toMatchObject({
      orderId: "foreign-order",
      amountAUD: 1,
    });
    expect(state.strategy?.lastRun).toBeUndefined();
    expect(state.job?.lastError).toBe("Purchase attempt ownership mismatch");
    expect(state.job?.lastAttemptFinalizedAt).toEqual(expect.any(Number));
  });

  test("a late report cannot downgrade an existing filled purchase", async () => {
    const t = backend();
    const ids = await seedClaimedAttempt(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("purchases", {
        userId: ids.userId,
        strategyId: ids.strategyId,
        strategyType: "dca",
        amountAUD: 90,
        price: 180_000,
        btcReceived: 0.0005,
        orderId: "123",
        status: "filled",
        attemptKey: "claimed-attempt",
        createdAt: 3,
      });
    });

    const result = await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      finalize: true,
      purchase: {
        ...pendingPurchase,
        amountAUD: 80,
        status: "partial",
      },
    });

    expect(result.accepted).toBe(true);
    const purchase = await t.run(
      async (ctx) => await ctx.db.query("purchases").unique()
    );
    expect(purchase).toMatchObject({ status: "filled", amountAUD: 90 });
  });

  test("conflicting failure and purchase input makes no writes", async () => {
    const t = backend();
    const ids = await seedClaimedAttempt(t);

    const result = await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: ids.jobId,
      attemptKey: "claimed-attempt",
      failure: { error: "conflict" },
      purchase: pendingPurchase,
    });

    expect(result).toMatchObject({
      accepted: false,
      reason: "conflicting_outcome",
    });
    const state = await t.run(async (ctx) => ({
      purchases: await ctx.db.query("purchases").collect(),
      strategy: await ctx.db.get(ids.strategyId),
      job: await ctx.db.get(ids.jobId),
    }));
    expect(state.purchases).toHaveLength(0);
    expect(state.strategy?.lastRun).toBeUndefined();
    expect(state.job?.lastError).toBe("old error");
    expect(state.job?.lastAttemptFinalizedAt).toBeUndefined();
  });
});
