import { describe, expect, test } from "bun:test";
import { convexTest } from "convex-test";
import { internal } from "@/convex/_generated/api";
import schema from "@/convex/schema";

const modules = {
  "./_generated/api.js": () => import("@/convex/_generated/api"),
  "./exchangeCredentials.ts": () => import("@/convex/exchangeCredentials"),
  "./users.ts": () => import("@/convex/users"),
};

function backend() {
  return convexTest(schema, modules);
}

async function seedUser(t: ReturnType<typeof backend>, createdAt = 1) {
  return await t.run(async (ctx) =>
    ctx.db.insert("users", {
      workosUserId: `workos-${createdAt}`,
      email: `user-${createdAt}@example.com`,
      tradingEnabled: false,
      createdAt,
    })
  );
}

async function seedCredential(
  t: ReturnType<typeof backend>,
  userId: Awaited<ReturnType<typeof seedUser>>,
  values: { key?: string; secret?: string } = {}
) {
  return await t.run(async (ctx) =>
    ctx.db.insert("exchangeCredentials", {
      userId,
      encryptedApiKey: values.key ?? "key-old",
      encryptedApiSecret: values.secret ?? "secret-old",
      verifiedAt: 10,
      createdAt: 1,
      updatedAt: 1,
    })
  );
}

describe("additive tenancy foundation", () => {
  test("legacy users remain valid while new identities default to trading disabled", async () => {
    const t = backend();
    const legacyId = await t.run(async (ctx) =>
      ctx.db.insert("users", { createdAt: 1 })
    );

    const identityId = await t.mutation(internal.users.ensureForIdentity, {
      workosUserId: "user_123",
      email: "owner@example.com",
    });
    const repeatedId = await t.mutation(internal.users.ensureForIdentity, {
      workosUserId: "user_123",
      email: "new-address@example.com",
    });

    const state = await t.run(async (ctx) => ({
      legacy: await ctx.db.get(legacyId),
      identity: await ctx.db.get(identityId),
      users: await ctx.db.query("users").collect(),
    }));
    expect(repeatedId).toBe(identityId);
    expect(state.legacy).toMatchObject({ createdAt: 1 });
    expect(state.legacy?.tradingEnabled).toBeUndefined();
    expect(state.identity).toMatchObject({
      workosUserId: "user_123",
      email: "new-address@example.com",
      tradingEnabled: false,
    });
    expect(state.identity?.encryptedApiKey).toBeUndefined();
    expect(state.identity?.encryptedApiSecret).toBeUndefined();
    expect(state.users).toHaveLength(2);
  });

  test("legacy compatibility upsert resolves and writes in one transaction", async () => {
    const empty = backend();
    const created = await empty.mutation(internal.users.upsertLegacyApiKeys, {
      encryptedApiKey: "created-key",
      encryptedApiSecret: "created-secret",
    });
    expect(created).toMatchObject({ updated: true, created: true });

    const t = backend();
    const legacyId = await t.run(async (ctx) =>
      ctx.db.insert("users", {
        encryptedApiKey: "old-key",
        encryptedApiSecret: "old-secret",
        createdAt: 1,
      })
    );
    const identityId = await seedUser(t, 2);
    const updated = await t.mutation(internal.users.upsertLegacyApiKeys, {
      encryptedApiKey: "new-key",
      encryptedApiSecret: "new-secret",
    });
    expect(updated).toEqual({ updated: true, created: false, userId: legacyId });
    expect(await t.run(async (ctx) => ctx.db.get(legacyId))).toMatchObject({
      encryptedApiKey: "new-key",
      encryptedApiSecret: "new-secret",
    });
    expect((await t.run(async (ctx) => ctx.db.get(identityId)))?.encryptedApiKey).toBeUndefined();

    await t.run(async (ctx) => ctx.db.delete(legacyId));
    const conflict = await t.mutation(internal.users.upsertLegacyApiKeys, {
      encryptedApiKey: "must-not-write",
      encryptedApiSecret: "must-not-write",
    });
    expect(conflict).toEqual({ updated: false, reason: "conflict" });
    expect((await t.run(async (ctx) => ctx.db.get(identityId)))?.encryptedApiKey).toBeUndefined();
  });

  test("legacy rotation is scoped, compare-and-swap, and harmless after adoption deletes the user", async () => {
    const t = backend();
    const legacyId = await t.run(async (ctx) =>
      ctx.db.insert("users", {
        encryptedApiKey: "legacy-key-old",
        encryptedApiSecret: "legacy-secret-old",
        createdAt: 1,
      })
    );
    const destinationId = await seedUser(t, 2);

    const updated = await t.mutation(internal.users.compareAndSwapLegacyRotation, {
      id: legacyId,
      expectedEncryptedApiKey: "legacy-key-old",
      expectedEncryptedApiSecret: "legacy-secret-old",
      encryptedApiKey: "legacy-key-new",
      encryptedApiSecret: "legacy-secret-new",
    });
    expect(updated).toEqual({ updated: true });

    const conflict = await t.mutation(internal.users.compareAndSwapLegacyRotation, {
      id: legacyId,
      expectedEncryptedApiKey: "legacy-key-old",
      expectedEncryptedApiSecret: "legacy-secret-old",
      encryptedApiKey: "stale-key",
      encryptedApiSecret: "stale-secret",
    });
    expect(conflict).toEqual({ updated: false, reason: "conflict" });

    await t.run(async (ctx) => ctx.db.delete(legacyId));
    const afterDeletion = await t.mutation(
      internal.users.compareAndSwapLegacyRotation,
      {
        id: legacyId,
        expectedEncryptedApiKey: "legacy-key-new",
        expectedEncryptedApiSecret: "legacy-secret-new",
        encryptedApiKey: "late-key",
        encryptedApiSecret: "late-secret",
      }
    );
    expect(afterDeletion).toEqual({ updated: false, reason: "not_found" });
    const destination = await t.run(async (ctx) => ctx.db.get(destinationId));
    expect(destination?.encryptedApiKey).toBeUndefined();
    expect(destination?.encryptedApiSecret).toBeUndefined();
  });

  test("identity lookup fails closed on duplicates and preserves an explicit trading decision", async () => {
    const t = backend();
    const identityId = await t.mutation(internal.users.ensureForIdentity, {
      workosUserId: "user_preserved",
      email: "owner@example.com",
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(identityId, { tradingEnabled: true });
    });
    await t.mutation(internal.users.ensureForIdentity, {
      workosUserId: "user_preserved",
      email: "updated@example.com",
    });
    const preserved = await t.run(async (ctx) => ctx.db.get(identityId));
    expect(preserved).toMatchObject({
      email: "updated@example.com",
      tradingEnabled: true,
    });

    await t.run(async (ctx) => {
      await ctx.db.insert("users", {
        workosUserId: "user_preserved",
        email: "duplicate@example.com",
        tradingEnabled: false,
        createdAt: 2,
      });
    });
    await expect(
      t.mutation(internal.users.ensureForIdentity, {
        workosUserId: "user_preserved",
        email: "attacker@example.com",
      })
    ).rejects.toThrow();
    const rows = await t.run(async (ctx) =>
      ctx.db
        .query("users")
        .withIndex("by_workos_user_id", (q) =>
          q.eq("workosUserId", "user_preserved")
        )
        .collect()
    );
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row._id === identityId)?.email).toBe(
      "updated@example.com"
    );
  });

  test("explicit-user reads never select another tenant's credentials", async () => {
    const t = backend();
    const firstUserId = await seedUser(t, 1);
    const secondUserId = await seedUser(t, 2);
    const firstCredentialId = await seedCredential(t, firstUserId, {
      key: "first-key",
      secret: "first-secret",
    });
    const secondCredentialId = await seedCredential(t, secondUserId, {
      key: "second-key",
      secret: "second-secret",
    });

    const first = await t.query(internal.exchangeCredentials.getForExecutor, {
      userId: firstUserId,
    });
    const second = await t.query(internal.exchangeCredentials.getForExecutor, {
      userId: secondUserId,
    });

    expect(first).toMatchObject({
      _id: firstCredentialId,
      userId: firstUserId,
      encryptedApiKey: "first-key",
      encryptedApiSecret: "first-secret",
    });
    expect(second).toMatchObject({
      _id: secondCredentialId,
      userId: secondUserId,
      encryptedApiKey: "second-key",
      encryptedApiSecret: "second-secret",
    });
  });

  test("an existing invalid credential row is returned rather than treated as absent", async () => {
    const t = backend();
    const userId = await seedUser(t);
    const credentialId = await seedCredential(t, userId, { key: "", secret: "" });

    const credential = await t.query(
      internal.exchangeCredentials.getForExecutor,
      { userId }
    );

    expect(credential).toMatchObject({
      _id: credentialId,
      encryptedApiKey: "",
      encryptedApiSecret: "",
    });
  });

  test("CAS rotation atomically replaces both ciphertexts and preserves verification", async () => {
    const t = backend();
    const userId = await seedUser(t);
    const id = await seedCredential(t, userId);

    const result = await t.mutation(
      internal.exchangeCredentials.compareAndSwapRotation,
      {
        id,
        userId,
        expectedEncryptedApiKey: "key-old",
        expectedEncryptedApiSecret: "secret-old",
        encryptedApiKey: "key-rotated",
        encryptedApiSecret: "secret-rotated",
      }
    );

    const credential = await t.run(async (ctx) => ctx.db.get(id));
    expect(result).toEqual({ updated: true });
    expect(credential).toMatchObject({
      encryptedApiKey: "key-rotated",
      encryptedApiSecret: "secret-rotated",
      verifiedAt: 10,
    });
    expect(credential?.updatedAt).toBeGreaterThan(1);
  });

  test("either stale ciphertext blocks rotation from overwriting a newer save", async () => {
    const cases = [
      {
        encryptedApiKey: "newly-saved-key",
        encryptedApiSecret: "secret-old",
      },
      {
        encryptedApiKey: "key-old",
        encryptedApiSecret: "newly-saved-secret",
      },
    ];

    for (const saved of cases) {
      const t = backend();
      const userId = await seedUser(t);
      const id = await seedCredential(t, userId);
      await t.run(async (ctx) => {
        await ctx.db.patch(id, { ...saved, updatedAt: 20 });
      });

      const result = await t.mutation(
        internal.exchangeCredentials.compareAndSwapRotation,
        {
          id,
          userId,
          expectedEncryptedApiKey: "key-old",
          expectedEncryptedApiSecret: "secret-old",
          encryptedApiKey: "stale-rotated-key",
          encryptedApiSecret: "stale-rotated-secret",
        }
      );

      const credential = await t.run(async (ctx) => ctx.db.get(id));
      expect(result).toEqual({ updated: false, reason: "conflict" });
      expect(credential).toMatchObject({
        ...saved,
        updatedAt: 20,
        verifiedAt: 10,
      });
    }
  });

  test("CAS requires the credential id and explicit user to identify the same row", async () => {
    const t = backend();
    const ownerId = await seedUser(t, 1);
    const otherUserId = await seedUser(t, 2);
    const id = await seedCredential(t, ownerId);

    const result = await t.mutation(
      internal.exchangeCredentials.compareAndSwapRotation,
      {
        id,
        userId: otherUserId,
        expectedEncryptedApiKey: "key-old",
        expectedEncryptedApiSecret: "secret-old",
        encryptedApiKey: "cross-tenant-key",
        encryptedApiSecret: "cross-tenant-secret",
      }
    );

    const credential = await t.run(async (ctx) => ctx.db.get(id));
    expect(result).toEqual({ updated: false, reason: "not_found" });
    expect(credential).toMatchObject({
      userId: ownerId,
      encryptedApiKey: "key-old",
      encryptedApiSecret: "secret-old",
    });
  });

  test("duplicate credential rows fail closed for reads and rotations", async () => {
    const t = backend();
    const userId = await seedUser(t);
    const firstId = await seedCredential(t, userId);
    await seedCredential(t, userId, { key: "duplicate-key" });

    await expect(
      t.query(internal.exchangeCredentials.getForExecutor, { userId })
    ).rejects.toThrow();
    await expect(
      t.mutation(internal.exchangeCredentials.compareAndSwapRotation, {
        id: firstId,
        userId,
        expectedEncryptedApiKey: "key-old",
        expectedEncryptedApiSecret: "secret-old",
        encryptedApiKey: "key-rotated",
        encryptedApiSecret: "secret-rotated",
      })
    ).rejects.toThrow();

    const rows = await t.run(async (ctx) =>
      ctx.db
        .query("exchangeCredentials")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    );
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.encryptedApiKey).sort()).toEqual([
      "duplicate-key",
      "key-old",
    ]);
  });

  test("pending credential IDs can only be reserved for an empty disabled WorkOS user", async () => {
    const t = backend();
    const userId = await seedUser(t);
    const credentialId = await t.mutation(
      internal.exchangeCredentials.createPending,
      { userId }
    );
    const credential = await t.run(async (ctx) => ctx.db.get(credentialId));
    expect(credential).toMatchObject({
      userId,
      encryptedApiKey: "pending",
      encryptedApiSecret: "pending",
    });
    expect(credential?.verifiedAt).toBeUndefined();

    const legacyId = await t.run(async (ctx) =>
      ctx.db.insert("users", {
        encryptedApiKey: "legacy-key",
        encryptedApiSecret: "legacy-secret",
        createdAt: 3,
      })
    );
    await expect(
      t.mutation(internal.exchangeCredentials.createPending, {
        userId: legacyId,
      })
    ).rejects.toThrow("disabled WorkOS identity");

    const undefinedPermissionId = await t.run(async (ctx) =>
      ctx.db.insert("users", {
        workosUserId: "user_permission_missing",
        email: "permission-missing@example.com",
        createdAt: 4,
      })
    );
    await expect(
      t.mutation(internal.exchangeCredentials.createPending, {
        userId: undefinedPermissionId,
      })
    ).rejects.toThrow("disabled WorkOS identity");
  });

  test("verification requires the exact current pair and v2 ciphertexts", async () => {
    const t = backend();
    const userId = await seedUser(t);
    const id = await seedCredential(t, userId, {
      key: "v2:key:key-iv:key-cipher:key-tag",
      secret: "v2:key:secret-iv:secret-cipher:secret-tag",
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { verifiedAt: undefined });
    });

    const conflict = await t.mutation(
      internal.exchangeCredentials.markVerified,
      {
        id,
        userId,
        expectedEncryptedApiKey: "stale",
        expectedEncryptedApiSecret: "v2:key:secret-iv:secret-cipher:secret-tag",
      }
    );
    expect(conflict).toEqual({ verified: false, reason: "conflict" });

    const verified = await t.mutation(
      internal.exchangeCredentials.markVerified,
      {
        id,
        userId,
        expectedEncryptedApiKey: "v2:key:key-iv:key-cipher:key-tag",
        expectedEncryptedApiSecret:
          "v2:key:secret-iv:secret-cipher:secret-tag",
      }
    );
    expect(verified.verified).toBe(true);
    expect((await t.run(async (ctx) => ctx.db.get(id)))?.verifiedAt).toEqual(
      expect.any(Number)
    );

    const otherUserId = await seedUser(t, 2);
    const invalidId = await seedCredential(t, otherUserId, {
      key: "v1:key:iv:cipher:tag",
      secret: "v1:key:iv:cipher:tag",
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(invalidId, { verifiedAt: undefined });
    });
    const invalid = await t.mutation(
      internal.exchangeCredentials.markVerified,
      {
        id: invalidId,
        userId: otherUserId,
        expectedEncryptedApiKey: "v1:key:iv:cipher:tag",
        expectedEncryptedApiSecret: "v1:key:iv:cipher:tag",
      }
    );
    expect(invalid).toEqual({ verified: false, reason: "invalid_version" });
  });
});
