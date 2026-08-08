import { describe, expect, test } from "bun:test";
import { convexTest } from "convex-test";
import { internal } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import schema from "@/convex/schema";

const modules = {
  "./_generated/api.js": () => import("@/convex/_generated/api"),
  "./admin.ts": () => import("@/convex/admin"),
  "./scheduledJobs.ts": () => import("@/convex/scheduledJobs"),
};

const strategyTypes = [
  "dca",
  "value_averaging",
  "moving_average",
  "rsi",
  "drawdown",
  "volatility",
] as const;

function backend() {
  return convexTest(schema, modules);
}

async function seedAdoption(t: ReturnType<typeof backend>) {
  return await t.run(async (ctx) => {
    const legacyUserId = await ctx.db.insert("users", {
      encryptedApiKey: "legacy-key",
      encryptedApiSecret: "legacy-secret",
      createdAt: 1,
    });
    const destinationUserId = await ctx.db.insert("users", {
      workosUserId: "user_owner",
      email: "owner@example.com",
      tradingEnabled: false,
      createdAt: 2,
    });
    const credentialId = await ctx.db.insert("exchangeCredentials", {
      userId: destinationUserId,
      encryptedApiKey: "v2:key-id:key-iv:key-cipher:key-tag",
      encryptedApiSecret: "v2:key-id:secret-iv:secret-cipher:secret-tag",
      verifiedAt: 50,
      createdAt: 3,
      updatedAt: 50,
    });

    const strategyIds: Id<"strategies">[] = [];
    const jobIds: Id<"scheduledJobs">[] = [];
    for (const [index, type] of strategyTypes.entries()) {
      const strategyId = await ctx.db.insert("strategies", {
        userId: legacyUserId,
        type,
        enabled: index % 2 === 0,
        config: { amountAUD: 10 + index, frequency: "monthly" },
        lastRun: 1_700_000_000_000 + index,
      });
      strategyIds.push(strategyId);
      jobIds.push(
        await ctx.db.insert("scheduledJobs", {
          userId: legacyUserId,
          strategyId,
          cronExpression: `${index} 9 ${index + 1} * *`,
          enabled: index % 2 === 0,
          nextRun: 1_800_000_000_000 + index,
          lastRun: 1_700_000_000_000 + index,
          lastAttemptKey: `attempt-${index}`,
          lastAttemptFinalizedAt: 1_710_000_000_000 + index,
          lastError: `error-${index}`,
          lastErrorAt: 1_720_000_000_000 + index,
          rearmCount: index,
          lastRearmAt: 1_730_000_000_000 + index,
        })
      );
    }

    const purchaseIds = [
      await ctx.db.insert("purchases", {
        userId: legacyUserId,
        strategyId: strategyIds[0],
        strategyType: "dca",
        amountAUD: 90,
        price: 180_000,
        btcReceived: 0.0005,
        orderId: "order-1",
        status: "filled",
        attemptKey: "purchase-attempt-1",
        createdAt: 100,
      }),
      await ctx.db.insert("purchases", {
        userId: legacyUserId,
        strategyType: "manual",
        amountAUD: 20,
        price: 170_000,
        btcReceived: 0.0001,
        orderId: "order-2",
        status: "pending",
        createdAt: 200,
      }),
    ];

    const expectedJobs = [];
    for (let index = jobIds.length - 1; index >= 0; index -= 1) {
      expectedJobs.push({
        jobId: jobIds[index],
        strategyId: strategyIds[index],
        nextRun: 1_800_000_000_000 + index,
        cronExpression: `${index} 9 ${index + 1} * *`,
        enabled: index % 2 === 0,
      });
    }

    return {
      legacyUserId,
      destinationUserId,
      credentialId,
      strategyIds,
      jobIds,
      purchaseIds,
      expectedJobs,
    };
  });
}

async function captureDatabase(t: ReturnType<typeof backend>) {
  return await t.run(async (ctx) => {
    const sort = <T extends { _id: string }>(rows: T[]) =>
      rows.sort((a, b) => a._id.localeCompare(b._id));
    return {
      users: sort(await ctx.db.query("users").collect()),
      credentials: sort(await ctx.db.query("exchangeCredentials").collect()),
      strategies: sort(await ctx.db.query("strategies").collect()),
      jobs: sort(await ctx.db.query("scheduledJobs").collect()),
      purchases: sort(await ctx.db.query("purchases").collect()),
    };
  });
}

function adoptionArgs(fixture: Awaited<ReturnType<typeof seedAdoption>>) {
  return {
    legacyUserId: fixture.legacyUserId,
    destinationUserId: fixture.destinationUserId,
    destinationWorkosUserId: "user_owner",
    expectedJobs: fixture.expectedJobs,
  };
}

async function expectRejectedWithoutWrites(
  t: ReturnType<typeof backend>,
  fixture: Awaited<ReturnType<typeof seedAdoption>>,
  expectedJobs = fixture.expectedJobs
) {
  const before = await captureDatabase(t);
  await expect(
    t.mutation(internal.admin.adoptLegacyUser, {
      ...adoptionArgs(fixture),
      expectedJobs,
    })
  ).rejects.toThrow();
  expect(await captureDatabase(t)).toEqual(before);
}

describe("legacy owner adoption", () => {
  test("atomically adopts the exact snapshot and preserves every non-owner field", async () => {
    const t = backend();
    const fixture = await seedAdoption(t);
    const before = await captureDatabase(t);

    const result = await t.mutation(
      internal.admin.adoptLegacyUser,
      adoptionArgs(fixture)
    );

    expect(result).toEqual({
      adopted: true,
      strategyCount: 6,
      jobCount: 6,
      purchaseCount: 2,
    });
    const after = await captureDatabase(t);
    expect(after.users.find((user) => user._id === fixture.legacyUserId)).toBeUndefined();
    const destinationBefore = before.users.find(
      (user) => user._id === fixture.destinationUserId
    );
    if (!destinationBefore) {
      throw new Error("Test fixture destination is missing");
    }
    expect(
      after.users.find((user) => user._id === fixture.destinationUserId)
    ).toEqual({
      ...destinationBefore,
      tradingEnabled: true,
    });
    expect(after.credentials).toEqual(before.credentials);
    expect(after.strategies).toEqual(
      before.strategies.map((strategy) => ({
        ...strategy,
        userId: fixture.destinationUserId,
      }))
    );
    expect(after.jobs).toEqual(
      before.jobs.map((job) => ({
        ...job,
        userId: fixture.destinationUserId,
      }))
    );
    expect(after.purchases).toEqual(
      before.purchases.map((purchase) => ({
        ...purchase,
        userId: fixture.destinationUserId,
      }))
    );

    const preflight = await t.query(internal.admin.preflight, {
      userId: fixture.destinationUserId,
      workosUserId: "user_owner",
      expectedJobs: fixture.expectedJobs,
    });
    expect(preflight).toEqual({
      ready: true,
      userId: fixture.destinationUserId,
      credentialId: fixture.credentialId,
      strategyCount: 6,
      jobCount: 6,
      purchaseCount: 2,
    });
  });

  test("adopts a fresh finalized post-September claim snapshot without changing claim state", async () => {
    const t = backend();
    const fixture = await seedAdoption(t);
    const septemberNextRun = Date.UTC(2026, 8, 1, 9, 0);
    const claimAt = Date.UTC(2026, 8, 1, 9, 17);
    const claimedJobId = fixture.jobIds[0];

    await t.run(async (ctx) =>
      ctx.db.patch(claimedJobId, {
        cronExpression: "0 9 1 * *",
        enabled: true,
        nextRun: septemberNextRun,
        lastAttemptKey: "previous-attempt",
        lastAttemptFinalizedAt: claimAt - 1,
      })
    );

    const claims = await t.mutation(internal.scheduledJobs.claimDue, {
      now: claimAt,
      limit: 1,
    });
    expect(claims).toHaveLength(1);
    expect(claims[0]?.job._id).toBe(claimedJobId);

    const postClaim = await captureDatabase(t);
    const claimedJob = postClaim.jobs.find((job) => job._id === claimedJobId);
    if (!claimedJob) {
      throw new Error("Claimed job is missing from the fresh schedule snapshot");
    }

    expect(claimedJob.nextRun).toBeGreaterThan(claimAt);
    expect(claimedJob.nextRun).not.toBe(septemberNextRun);
    expect(claimedJob.lastRun).toBe(claimAt);
    expect(claimedJob.lastAttemptKey).toBe(
      `${claimedJobId}:${septemberNextRun}`
    );
    expect(claimedJob.lastAttemptFinalizedAt).toBeUndefined();

    const unfinalizedExpectedJobs = postClaim.jobs.map((job) => ({
      jobId: job._id,
      strategyId: job.strategyId,
      nextRun: job.nextRun,
      cronExpression: job.cronExpression,
      enabled: job.enabled,
    }));

    await expectRejectedWithoutWrites(t, fixture, unfinalizedExpectedJobs);

    const report = await t.mutation(internal.scheduledJobs.recordExecution, {
      jobId: claimedJobId,
      attemptKey: claimedJob.lastAttemptKey!,
      finalize: true,
    });
    expect(report).toMatchObject({ accepted: true });

    const finalizedSnapshot = await captureDatabase(t);
    const finalizedJob = finalizedSnapshot.jobs.find(
      (job) => job._id === claimedJobId
    );
    expect(finalizedJob?.lastAttemptFinalizedAt).toBeNumber();

    const freshExpectedJobs = finalizedSnapshot.jobs.map((job) => ({
      jobId: job._id,
      strategyId: job.strategyId,
      nextRun: job.nextRun,
      cronExpression: job.cronExpression,
      enabled: job.enabled,
    }));

    const result = await t.mutation(internal.admin.adoptLegacyUser, {
      ...adoptionArgs(fixture),
      expectedJobs: freshExpectedJobs,
    });
    expect(result.adopted).toBe(true);

    const postAdoption = await captureDatabase(t);
    expect(postAdoption.jobs).toEqual(
      finalizedSnapshot.jobs.map((job) => ({
        ...job,
        userId: fixture.destinationUserId,
      }))
    );

    await expect(
      t.query(internal.admin.preflight, {
        userId: fixture.destinationUserId,
        workosUserId: "user_owner",
        expectedJobs: freshExpectedJobs,
      })
    ).resolves.toMatchObject({ ready: true, jobCount: 6 });
  });

  test("every expected snapshot field is exact and every mismatch aborts", async () => {
    const mutations = [
      (jobs: Awaited<ReturnType<typeof seedAdoption>>["expectedJobs"]) =>
        jobs.map((job, index) =>
          index === 0 ? { ...job, nextRun: job.nextRun + 1 } : job
        ),
      (jobs: Awaited<ReturnType<typeof seedAdoption>>["expectedJobs"]) =>
        jobs.map((job, index) =>
          index === 0
            ? { ...job, cronExpression: `${job.cronExpression} ` }
            : job
        ),
      (jobs: Awaited<ReturnType<typeof seedAdoption>>["expectedJobs"]) =>
        jobs.map((job, index) =>
          index === 0 ? { ...job, enabled: !job.enabled } : job
        ),
      (jobs: Awaited<ReturnType<typeof seedAdoption>>["expectedJobs"]) => {
        const changed = jobs.map((job) => ({ ...job }));
        [changed[0].strategyId, changed[1].strategyId] = [
          changed[1].strategyId,
          changed[0].strategyId,
        ];
        return changed;
      },
      (jobs: Awaited<ReturnType<typeof seedAdoption>>["expectedJobs"]) =>
        jobs.map((job, index) =>
          index === 0 ? { ...job, jobId: jobs[1].jobId } : job
        ),
      (jobs: Awaited<ReturnType<typeof seedAdoption>>["expectedJobs"]) =>
        jobs.slice(1),
    ];

    for (const mutate of mutations) {
      const t = backend();
      const fixture = await seedAdoption(t);
      await expectRejectedWithoutWrites(t, fixture, mutate(fixture.expectedJobs));
    }
  });

  test("source strategy and job counts must both be exactly six", async () => {
    for (const mutate of [
      async (
        t: ReturnType<typeof backend>,
        fixture: Awaited<ReturnType<typeof seedAdoption>>
      ) => {
        await t.run(async (ctx) => ctx.db.delete(fixture.jobIds[0]));
      },
      async (
        t: ReturnType<typeof backend>,
        fixture: Awaited<ReturnType<typeof seedAdoption>>
      ) => {
        await t.run(async (ctx) =>
          ctx.db.insert("strategies", {
            userId: fixture.legacyUserId,
            type: "dca",
            enabled: false,
            config: {},
          })
        );
      },
    ]) {
      const t = backend();
      const fixture = await seedAdoption(t);
      await mutate(t, fixture);
      await expectRejectedWithoutWrites(t, fixture);
    }
  });

  test("a job outside the source strategy set aborts without normalizing it", async () => {
    const t = backend();
    const fixture = await seedAdoption(t);
    const foreignStrategyId = await t.run(async (ctx) => {
      const foreignUserId = await ctx.db.insert("users", { createdAt: 5 });
      return await ctx.db.insert("strategies", {
        userId: foreignUserId,
        type: "dca",
        enabled: true,
        config: {},
      });
    });
    await t.run(async (ctx) =>
      ctx.db.patch(fixture.jobIds[0], { strategyId: foreignStrategyId })
    );
    const expectedJobs = fixture.expectedJobs.map((job) =>
      job.jobId === fixture.jobIds[0]
        ? { ...job, strategyId: foreignStrategyId }
        : job
    );
    await expectRejectedWithoutWrites(t, fixture, expectedJobs);
  });

  test("destination trading data must be empty before adoption", async () => {
    const mutations = [
      async (
        t: ReturnType<typeof backend>,
        fixture: Awaited<ReturnType<typeof seedAdoption>>
      ) => {
        await t.run(async (ctx) =>
          ctx.db.insert("strategies", {
            userId: fixture.destinationUserId,
            type: "dca",
            enabled: false,
            config: {},
          })
        );
      },
      async (
        t: ReturnType<typeof backend>,
        fixture: Awaited<ReturnType<typeof seedAdoption>>
      ) => {
        await t.run(async (ctx) =>
          ctx.db.insert("scheduledJobs", {
            userId: fixture.destinationUserId,
            strategyId: fixture.strategyIds[0],
            cronExpression: "0 0 * * *",
            enabled: false,
            nextRun: 1,
          })
        );
      },
      async (
        t: ReturnType<typeof backend>,
        fixture: Awaited<ReturnType<typeof seedAdoption>>
      ) => {
        await t.run(async (ctx) =>
          ctx.db.insert("purchases", {
            userId: fixture.destinationUserId,
            strategyType: "manual",
            amountAUD: 1,
            price: 1,
            btcReceived: 1,
            orderId: "destination-order",
            status: "pending",
            createdAt: 1,
          })
        );
      },
    ];

    for (const mutate of mutations) {
      const t = backend();
      const fixture = await seedAdoption(t);
      await mutate(t, fixture);
      await expectRejectedWithoutWrites(t, fixture);
    }
  });

  test("destination credential must be unique, verified, and structurally v2", async () => {
    const mutations = [
      async (
        t: ReturnType<typeof backend>,
        fixture: Awaited<ReturnType<typeof seedAdoption>>
      ) => {
        await t.run(async (ctx) =>
          ctx.db.patch(fixture.credentialId, { verifiedAt: undefined })
        );
      },
      async (
        t: ReturnType<typeof backend>,
        fixture: Awaited<ReturnType<typeof seedAdoption>>
      ) => {
        await t.run(async (ctx) =>
          ctx.db.patch(fixture.credentialId, {
            encryptedApiKey: "v1:key:iv:cipher:tag",
          })
        );
      },
      async (
        t: ReturnType<typeof backend>,
        fixture: Awaited<ReturnType<typeof seedAdoption>>
      ) => {
        await t.run(async (ctx) =>
          ctx.db.patch(fixture.credentialId, {
            encryptedApiSecret: "v1:key:iv:cipher:tag",
          })
        );
      },
      async (
        t: ReturnType<typeof backend>,
        fixture: Awaited<ReturnType<typeof seedAdoption>>
      ) => {
        await t.run(async (ctx) =>
          ctx.db.insert("exchangeCredentials", {
            userId: fixture.destinationUserId,
            encryptedApiKey: "v2:k:i:c:t",
            encryptedApiSecret: "v2:k:i:c:t",
            verifiedAt: 10,
            createdAt: 10,
            updatedAt: 10,
          })
        );
      },
    ];

    for (const mutate of mutations) {
      const t = backend();
      const fixture = await seedAdoption(t);
      await mutate(t, fixture);
      await expectRejectedWithoutWrites(t, fixture);
    }
  });

  test("destination identity must remain disabled and free of legacy credentials", async () => {
    const mutations = [
      async (
        t: ReturnType<typeof backend>,
        fixture: Awaited<ReturnType<typeof seedAdoption>>
      ) => {
        await t.run(async (ctx) =>
          ctx.db.patch(fixture.destinationUserId, { tradingEnabled: true })
        );
      },
      async (
        t: ReturnType<typeof backend>,
        fixture: Awaited<ReturnType<typeof seedAdoption>>
      ) => {
        await t.run(async (ctx) =>
          ctx.db.patch(fixture.destinationUserId, {
            encryptedApiKey: "unexpected-legacy-key",
          })
        );
      },
    ];

    for (const mutate of mutations) {
      const t = backend();
      const fixture = await seedAdoption(t);
      await mutate(t, fixture);
      await expectRejectedWithoutWrites(t, fixture);
    }
  });

  test("duplicate WorkOS identity aborts without choosing one", async () => {
    const t = backend();
    const fixture = await seedAdoption(t);
    await t.run(async (ctx) =>
      ctx.db.insert("users", {
        workosUserId: "user_owner",
        email: "duplicate@example.com",
        tradingEnabled: false,
        createdAt: 4,
      })
    );
    await expectRejectedWithoutWrites(t, fixture);
  });

  test("source credential or cross-strategy purchase aborts migration", async () => {
    const mutations = [
      async (
        t: ReturnType<typeof backend>,
        fixture: Awaited<ReturnType<typeof seedAdoption>>
      ) => {
        await t.run(async (ctx) =>
          ctx.db.insert("exchangeCredentials", {
            userId: fixture.legacyUserId,
            encryptedApiKey: "v2:k:i:c:t",
            encryptedApiSecret: "v2:k:i:c:t",
            verifiedAt: 1,
            createdAt: 1,
            updatedAt: 1,
          })
        );
      },
      async (
        t: ReturnType<typeof backend>,
        fixture: Awaited<ReturnType<typeof seedAdoption>>
      ) => {
        const foreignStrategyId = await t.run(async (ctx) => {
          const foreignUserId = await ctx.db.insert("users", { createdAt: 6 });
          return await ctx.db.insert("strategies", {
            userId: foreignUserId,
            type: "dca",
            enabled: false,
            config: {},
          });
        });
        await t.run(async (ctx) =>
          ctx.db.patch(fixture.purchaseIds[0], {
            strategyId: foreignStrategyId,
          })
        );
      },
    ];

    for (const mutate of mutations) {
      const t = backend();
      const fixture = await seedAdoption(t);
      await mutate(t, fixture);
      await expectRejectedWithoutWrites(t, fixture);
    }
  });

  test("preflight independently rejects a changed post-adoption schedule", async () => {
    const t = backend();
    const fixture = await seedAdoption(t);
    await t.mutation(internal.admin.adoptLegacyUser, adoptionArgs(fixture));
    await t.run(async (ctx) =>
      ctx.db.patch(fixture.jobIds[0], {
        nextRun: fixture.expectedJobs[5].nextRun + 1,
      })
    );

    await expect(
      t.query(internal.admin.preflight, {
        userId: fixture.destinationUserId,
        workosUserId: "user_owner",
        expectedJobs: fixture.expectedJobs,
      })
    ).rejects.toThrow();
  });
});
