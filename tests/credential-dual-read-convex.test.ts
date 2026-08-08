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

async function seedDueJob(t: ReturnType<typeof backend>) {
  const now = Date.now();
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      encryptedApiKey: "legacy-key",
      encryptedApiSecret: "legacy-secret",
      createdAt: 1,
    });
    const strategyId = await ctx.db.insert("strategies", {
      userId,
      type: "dca",
      enabled: true,
      config: { amountAUD: 90, frequency: "monthly" },
    });
    const nextRun = now - 60_000;
    const jobId = await ctx.db.insert("scheduledJobs", {
      userId,
      strategyId,
      cronExpression: "0 9 1 * *",
      enabled: true,
      nextRun,
    });
    return { now, userId, strategyId, jobId, nextRun };
  });
}

describe("claimDue credential dual-read", () => {
  test("preserves the legacy claim response until a new credential row exists", async () => {
    const t = backend();
    const ids = await seedDueJob(t);

    const [claim] = await t.mutation(internal.scheduledJobs.claimDue, {
      now: ids.now,
      limit: 1,
    });

    expect(claim.user).toMatchObject({
      _id: ids.userId,
      credentialId: ids.userId,
      credentialSource: "legacy",
      encryptedApiKey: "legacy-key",
      encryptedApiSecret: "legacy-secret",
    });
  });

  test("always prefers the tenant credential and includes its AAD identity", async () => {
    const t = backend();
    const ids = await seedDueJob(t);
    const credentialId = await t.run(async (ctx) =>
      ctx.db.insert("exchangeCredentials", {
        userId: ids.userId,
        encryptedApiKey: "v2-key",
        encryptedApiSecret: "v2-secret",
        verifiedAt: 10,
        createdAt: 1,
        updatedAt: 1,
      })
    );

    const [claim] = await t.mutation(internal.scheduledJobs.claimDue, {
      now: ids.now,
      limit: 1,
    });

    expect(claim.user).toMatchObject({
      _id: ids.userId,
      credentialId,
      credentialSource: "exchangeCredentials",
      encryptedApiKey: "v2-key",
      encryptedApiSecret: "v2-secret",
      verifiedAt: 10,
    });
  });

  test("an invalid new row blocks legacy fallback", async () => {
    const t = backend();
    const ids = await seedDueJob(t);
    const credentialId = await t.run(async (ctx) =>
      ctx.db.insert("exchangeCredentials", {
        userId: ids.userId,
        encryptedApiKey: "",
        encryptedApiSecret: "",
        createdAt: 1,
        updatedAt: 1,
      })
    );

    const [claim] = await t.mutation(internal.scheduledJobs.claimDue, {
      now: ids.now,
      limit: 1,
    });

    expect(claim.user).toMatchObject({
      credentialId,
      credentialSource: "exchangeCredentials",
      encryptedApiKey: "",
      encryptedApiSecret: "",
    });
    expect(
      claim.user && "verifiedAt" in claim.user
        ? claim.user.verifiedAt
        : undefined
    ).toBeUndefined();
  });

  test("duplicate credential rows roll back the claim instead of selecting one", async () => {
    const t = backend();
    const ids = await seedDueJob(t);
    await t.run(async (ctx) => {
      for (const suffix of ["a", "b"]) {
        await ctx.db.insert("exchangeCredentials", {
          userId: ids.userId,
          encryptedApiKey: `key-${suffix}`,
          encryptedApiSecret: `secret-${suffix}`,
          createdAt: 1,
          updatedAt: 1,
        });
      }
    });

    await expect(
      t.mutation(internal.scheduledJobs.claimDue, {
        now: ids.now,
        limit: 1,
      })
    ).rejects.toThrow();

    const job = await t.run(async (ctx) => ctx.db.get(ids.jobId));
    expect(job?.nextRun).toBe(ids.nextRun);
    expect(job?.lastAttemptKey).toBeUndefined();
  });
});
