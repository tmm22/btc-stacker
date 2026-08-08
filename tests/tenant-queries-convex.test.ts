import { describe, expect, test } from "bun:test";
import { convexTest } from "convex-test";
import { api, internal } from "@/convex/_generated/api";
import schema from "@/convex/schema";

const modules = {
  "./_generated/api.js": () => import("@/convex/_generated/api"),
  "./tenantAuth.ts": () => import("@/convex/tenantAuth"),
  "./tenantQueries.ts": () => import("@/convex/tenantQueries"),
  "./users.ts": () => import("@/convex/users"),
};

function backend() {
  return convexTest(schema, modules);
}

async function seedTenant(
  t: ReturnType<typeof backend>,
  subject: string,
  createdAt: number
) {
  return await t.run(async (ctx) =>
    ctx.db.insert("users", {
      workosUserId: subject,
      email: `${subject}@example.com`,
      tradingEnabled: false,
      createdAt,
    })
  );
}

describe("authenticated tenant queries", () => {
  test("authentication and exact-subject provisioning are required", async () => {
    const t = backend();
    await seedTenant(t, "user_owner", 1);

    await expect(t.query(api.tenantQueries.getAccountState, {})).rejects.toThrow(
      "Unauthenticated"
    );
    await expect(
      t
        .withIdentity({ subject: "user_unknown" })
        .query(api.tenantQueries.getAccountState, {})
    ).rejects.toThrow("Tenant identity is not provisioned");
  });

  test("duplicate subject or credential rows fail closed", async () => {
    const t = backend();
    const userId = await seedTenant(t, "user_owner", 1);
    await t.run(async (ctx) => {
      await ctx.db.insert("users", {
        workosUserId: "user_owner",
        email: "duplicate@example.com",
        tradingEnabled: false,
        createdAt: 2,
      });
    });
    await expect(
      t
        .withIdentity({ subject: "user_owner" })
        .query(api.tenantQueries.getAccountState, {})
    ).rejects.toThrow();

    const clean = backend();
    const cleanUserId = await seedTenant(clean, "user_clean", 1);
    await clean.run(async (ctx) => {
      for (const suffix of ["one", "two"]) {
        await ctx.db.insert("exchangeCredentials", {
          userId: cleanUserId,
          encryptedApiKey: `secret-key-${suffix}`,
          encryptedApiSecret: `secret-value-${suffix}`,
          createdAt: 1,
          updatedAt: 1,
        });
      }
    });
    await expect(
      clean
        .withIdentity({ subject: "user_clean" })
        .query(api.tenantQueries.getAccountState, {})
    ).rejects.toThrow();
    expect(userId).toBeDefined();
  });

  test("each subject sees only its own strategies, schedule, and purchases", async () => {
    const t = backend();
    const ownerId = await seedTenant(t, "user_owner", 1);
    const otherId = await seedTenant(t, "user_other", 2);

    await t.run(async (ctx) => {
      const ownerStrategyId = await ctx.db.insert("strategies", {
        userId: ownerId,
        type: "dca",
        enabled: true,
        config: { amountAUD: 90, frequency: "monthly" },
        lastRun: 111,
      });
      await ctx.db.insert("scheduledJobs", {
        userId: ownerId,
        strategyId: ownerStrategyId,
        cronExpression: "0 9 1 * *",
        enabled: true,
        nextRun: 1788253200000,
        lastRun: 222,
      });
      const otherStrategyId = await ctx.db.insert("strategies", {
        userId: otherId,
        type: "rsi",
        enabled: false,
        config: { baseAmountAUD: 999, frequency: "weekly" },
      });
      await ctx.db.insert("scheduledJobs", {
        userId: otherId,
        strategyId: otherStrategyId,
        cronExpression: "0 9 * * 1",
        enabled: false,
        nextRun: 1786352400000,
      });
      await ctx.db.insert("purchases", {
        userId: ownerId,
        strategyId: ownerStrategyId,
        strategyType: "dca",
        amountAUD: 90,
        price: 150000,
        btcReceived: 0.0006,
        orderId: "owner-order",
        status: "filled",
        createdAt: 10,
      });
      await ctx.db.insert("purchases", {
        userId: otherId,
        strategyType: "manual",
        amountAUD: 999,
        price: 1,
        btcReceived: 999,
        orderId: "other-order",
        status: "filled",
        createdAt: 20,
      });
    });

    const owner = t.withIdentity({ subject: "user_owner" });
    const strategies = await owner.query(api.tenantQueries.listStrategies, {});
    const purchases = await owner.query(api.tenantQueries.listPurchases, {});
    const other = t.withIdentity({ subject: "user_other" });
    const otherStrategies = await other.query(
      api.tenantQueries.listStrategies,
      {}
    );
    const otherPurchases = await other.query(
      api.tenantQueries.listPurchases,
      {}
    );

    expect(strategies).toEqual([
      expect.objectContaining({
        type: "dca",
        enabled: true,
        cronExpression: "0 9 1 * *",
        nextRun: 1788253200000,
        lastRun: 222,
      }),
    ]);
    expect(purchases).toHaveLength(1);
    expect(purchases[0]).toMatchObject({
      strategyType: "dca",
      amountAUD: 90,
      status: "filled",
    });
    expect(JSON.stringify({ strategies, purchases })).not.toContain(
      "other-order"
    );
    expect(otherStrategies).toEqual([
      expect.objectContaining({ type: "rsi", enabled: false }),
    ]);
    expect(otherPurchases).toEqual([
      expect.objectContaining({ strategyType: "manual", amountAUD: 999 }),
    ]);
    expect(JSON.stringify({ otherStrategies, otherPurchases })).not.toContain(
      "owner-order"
    );
  });

  test("a cross-tenant strategy/job relationship fails closed", async () => {
    const t = backend();
    const ownerId = await seedTenant(t, "user_owner", 1);
    const otherId = await seedTenant(t, "user_other", 2);
    await t.run(async (ctx) => {
      const strategyId = await ctx.db.insert("strategies", {
        userId: ownerId,
        type: "dca",
        enabled: true,
        config: { amountAUD: 50, frequency: "daily" },
      });
      await ctx.db.insert("scheduledJobs", {
        userId: otherId,
        strategyId,
        cronExpression: "0 9 * * *",
        enabled: true,
        nextRun: 1786093200000,
      });
    });

    await expect(
      t
        .withIdentity({ subject: "user_owner" })
        .query(api.tenantQueries.listStrategies, {})
    ).rejects.toThrow("Strategy schedule ownership is invalid");
  });

  test("duplicate jobs for one strategy fail closed", async () => {
    const t = backend();
    const userId = await seedTenant(t, "user_owner", 1);
    await t.run(async (ctx) => {
      const strategyId = await ctx.db.insert("strategies", {
        userId,
        type: "dca",
        enabled: true,
        config: { amountAUD: 50, frequency: "daily" },
      });
      for (const nextRun of [1786093200000, 1786179600000]) {
        await ctx.db.insert("scheduledJobs", {
          userId,
          strategyId,
          cronExpression: "0 9 * * *",
          enabled: true,
          nextRun,
        });
      }
    });

    await expect(
      t
        .withIdentity({ subject: "user_owner" })
        .query(api.tenantQueries.listStrategies, {})
    ).rejects.toThrow();
  });

  test("account state and operator inspection never return ciphertext", async () => {
    const t = backend();
    const userId = await seedTenant(t, "user_owner", 1);
    await t.run(async (ctx) => {
      await ctx.db.insert("exchangeCredentials", {
        userId,
        encryptedApiKey: "cipher-key-do-not-return",
        encryptedApiSecret: "cipher-secret-do-not-return",
        verifiedAt: 10,
        createdAt: 1,
        updatedAt: 1,
      });
    });

    const account = await t
      .withIdentity({ subject: "user_owner" })
      .query(api.tenantQueries.getAccountState, {});
    const locator = await t
      .withIdentity({ subject: "user_owner" })
      .query(api.tenantQueries.getCredentialLocator, {});
    const inspection = await t.query(internal.users.inspectByWorkosUserId, {
      workosUserId: "user_owner",
    });

    expect(account).toEqual({
      tradingEnabled: false,
      credentialPresent: true,
      credentialVerified: true,
    });
    expect(locator).toEqual({
      userId,
      credentialId: expect.any(String),
      credentialVerified: true,
    });
    expect(inspection).toMatchObject({
      userId,
      tradingEnabled: false,
      legacyCredentialFieldsPresent: false,
      credentialCount: 1,
      verifiedCredentialCount: 1,
      strategyCount: 0,
      jobCount: 0,
      purchaseCount: 0,
    });
    expect(JSON.stringify({ account, locator, inspection })).not.toContain("cipher-");
  });

  test("purchase limits are bounded", async () => {
    const t = backend();
    await seedTenant(t, "user_owner", 1);
    const owner = t.withIdentity({ subject: "user_owner" });

    for (const limit of [0, -1, 1.5, 501]) {
      await expect(
        owner.query(api.tenantQueries.listPurchases, { limit })
      ).rejects.toThrow("Invalid purchase limit");
    }
    expect(
      await owner.query(api.tenantQueries.listPurchases, { limit: 500 })
    ).toEqual([]);
  });
});
