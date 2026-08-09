import { describe, expect, test } from "bun:test";
import { convexTest } from "convex-test";
import { api, internal } from "@/convex/_generated/api";
import schema from "@/convex/schema";

const modules = {
  "./_generated/api.js": () => import("@/convex/_generated/api"),
  "./credentialUseAudit.ts": () => import("@/convex/credentialUseAudit"),
  "./tenantAuth.ts": () => import("@/convex/tenantAuth"),
  "./validators.ts": () => import("@/convex/validators"),
};

function backend() {
  return convexTest(schema, modules);
}

function auditUseId(sequence: number): string {
  return `cua_00000000-0000-4000-8000-${sequence.toString().padStart(12, "0")}`;
}

async function seedExchangeTenant(
  t: ReturnType<typeof backend>,
  subject: string,
  createdAt: number
) {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      workosUserId: subject,
      email: `${subject}@example.com`,
      tradingEnabled: false,
      createdAt,
    });
    const credentialId = await ctx.db.insert("exchangeCredentials", {
      userId,
      encryptedApiKey: `v2:key:${subject}`,
      encryptedApiSecret: `v2:secret:${subject}`,
      verifiedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
    });
    return { userId, credentialId };
  });
}

async function seedLegacyTenant(t: ReturnType<typeof backend>) {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      encryptedApiKey: "legacy-key-ciphertext",
      encryptedApiSecret: "legacy-secret-ciphertext",
      createdAt: 1,
    });
    return { userId };
  });
}

type ExchangeTenant = Awaited<ReturnType<typeof seedExchangeTenant>>;

function exchangeEvent(
  tenant: ExchangeTenant,
  sequence: number,
  overrides: Record<string, unknown> = {}
) {
  return {
    userId: tenant.userId,
    credentialSource: "exchange_credential" as const,
    exchangeCredentialId: tenant.credentialId,
    useId: auditUseId(sequence),
    operation: "balances_read" as const,
    context: "scheduled_strategy" as const,
    occurredAt: 1_000 + sequence,
    ...overrides,
  };
}

describe("credential-use audit foundation", () => {
  test("records a minimal server-timestamped batch and redelivery is idempotent", async () => {
    const t = backend();
    const tenant = await seedExchangeTenant(t, "user_owner", 1);
    const events = [
      exchangeEvent(tenant, 1),
      exchangeEvent(tenant, 2, {
        operation: "buy_order_create",
        context: "manual_strategy",
      }),
    ];

    expect(
      await t.mutation(internal.credentialUseAudit.recordBatch, { events })
    ).toEqual({ inserted: 2, duplicates: 0 });
    expect(
      await t.mutation(internal.credentialUseAudit.recordBatch, { events })
    ).toEqual({ inserted: 0, duplicates: 2 });

    const stored = await t.run(async (ctx) =>
      ctx.db.query("credentialUseAuditEvents").collect()
    );
    expect(stored).toHaveLength(2);
    expect(stored[0]).toMatchObject(events[0]);
    expect(stored[0].recordedAt).toBeGreaterThan(0);
    expect(JSON.stringify(stored)).not.toContain("legacy-key-ciphertext");
  });

  test("concurrent redelivery and retry attempts remain duplicate-safe", async () => {
    const t = backend();
    const tenant = await seedExchangeTenant(t, "user_owner", 1);
    const oneAttempt = { events: [exchangeEvent(tenant, 1)] };
    const concurrent = await Promise.all([
      t.mutation(internal.credentialUseAudit.recordBatch, oneAttempt),
      t.mutation(internal.credentialUseAudit.recordBatch, oneAttempt),
    ]);
    expect(concurrent).toContainEqual({ inserted: 1, duplicates: 0 });
    expect(concurrent).toContainEqual({ inserted: 0, duplicates: 1 });

    expect(
      await t.mutation(internal.credentialUseAudit.recordBatch, {
        events: [exchangeEvent(tenant, 2), exchangeEvent(tenant, 3)],
      })
    ).toEqual({ inserted: 2, duplicates: 0 });
    expect(
      await t.run(async (ctx) =>
        ctx.db.query("credentialUseAuditEvents").collect()
      )
    ).toHaveLength(3);
  });

  test("an accepted event remains idempotent after credential state changes", async () => {
    const t = backend();
    const tenant = await seedExchangeTenant(t, "user_owner", 1);
    const event = exchangeEvent(tenant, 1);
    await t.mutation(internal.credentialUseAudit.recordBatch, {
      events: [event],
    });
    await t.run(async (ctx) => ctx.db.delete(tenant.credentialId));

    expect(
      await t.mutation(internal.credentialUseAudit.recordBatch, {
        events: [event],
      })
    ).toEqual({ inserted: 0, duplicates: 1 });
  });

  test("conflicting use IDs roll back the entire mutation", async () => {
    const t = backend();
    const tenant = await seedExchangeTenant(t, "user_owner", 1);
    await t.mutation(internal.credentialUseAudit.recordBatch, {
      events: [exchangeEvent(tenant, 1)],
    });

    await expect(
      t.mutation(internal.credentialUseAudit.recordBatch, {
        events: [
          exchangeEvent(tenant, 2),
          exchangeEvent(tenant, 1, {
            operation: "trades_read",
            context: "trades_view",
          }),
        ],
      })
    ).rejects.toThrow("Conflicting credential-use audit ID");
    expect(
      await t.run(async (ctx) =>
        ctx.db.query("credentialUseAuditEvents").collect()
      )
    ).toHaveLength(1);
  });

  test("identical in-batch IDs deduplicate and conflicting ones reject", async () => {
    const t = backend();
    const tenant = await seedExchangeTenant(t, "user_owner", 1);
    const event = exchangeEvent(tenant, 1);
    expect(
      await t.mutation(internal.credentialUseAudit.recordBatch, {
        events: [event, event],
      })
    ).toEqual({ inserted: 1, duplicates: 1 });

    await expect(
      t.mutation(internal.credentialUseAudit.recordBatch, {
        events: [
          exchangeEvent(tenant, 2),
          exchangeEvent(tenant, 2, { context: "balance_view" }),
        ],
      })
    ).rejects.toThrow("Conflicting credential-use audit ID");
  });

  test("source and credential ownership are exact and fail closed", async () => {
    const t = backend();
    const owner = await seedExchangeTenant(t, "user_owner", 1);
    const other = await seedExchangeTenant(t, "user_other", 2);
    const legacy = await seedLegacyTenant(t);

    for (const event of [
      exchangeEvent(owner, 1, { exchangeCredentialId: other.credentialId }),
      exchangeEvent(owner, 2, { exchangeCredentialId: undefined }),
      exchangeEvent(owner, 3, {
        credentialSource: "legacy_user",
        exchangeCredentialId: undefined,
      }),
      {
        userId: legacy.userId,
        credentialSource: "legacy_user" as const,
        exchangeCredentialId: owner.credentialId,
        useId: auditUseId(4),
        operation: "balances_read" as const,
        context: "credential_verification" as const,
        occurredAt: 1_004,
      },
    ]) {
      await expect(
        t.mutation(internal.credentialUseAudit.recordBatch, { events: [event] })
      ).rejects.toThrow();
    }

    expect(
      await t.mutation(internal.credentialUseAudit.recordBatch, {
        events: [
          {
            userId: legacy.userId,
            credentialSource: "legacy_user",
            useId: auditUseId(5),
            operation: "balances_read",
            context: "credential_verification",
            occurredAt: 1_005,
          },
        ],
      })
    ).toEqual({ inserted: 1, duplicates: 0 });
  });

  test("a first-time event cannot predate its credential source", async () => {
    const t = backend();
    const exchange = await seedExchangeTenant(t, "user_recent", 1_000_000);
    await t.run(async (ctx) => ctx.db.patch(exchange.userId, { createdAt: 1 }));
    const legacy = await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        encryptedApiKey: "legacy-key-ciphertext",
        encryptedApiSecret: "legacy-secret-ciphertext",
        createdAt: 1_000_000,
      });
      return { userId };
    });

    await expect(
      t.mutation(internal.credentialUseAudit.recordBatch, {
        events: [exchangeEvent(exchange, 1, { occurredAt: 699_999 })],
      })
    ).rejects.toThrow("Credential-use audit predates its credential");
    await expect(
      t.mutation(internal.credentialUseAudit.recordBatch, {
        events: [
          {
            userId: legacy.userId,
            credentialSource: "legacy_user",
            useId: auditUseId(2),
            operation: "balances_read",
            context: "credential_verification",
            occurredAt: 699_999,
          },
        ],
      })
    ).rejects.toThrow("Credential-use audit predates its user");
  });

  test("malformed persisted source timestamps fail closed", async () => {
    const t = backend();
    const exchange = await seedExchangeTenant(t, "user_exchange", 1);
    const legacy = await seedLegacyTenant(t);
    const invalidTimes = [0, Number.NaN, Number.POSITIVE_INFINITY];

    for (const [index, createdAt] of invalidTimes.entries()) {
      await t.run(async (ctx) =>
        ctx.db.patch(exchange.credentialId, { createdAt })
      );
      await expect(
        t.mutation(internal.credentialUseAudit.recordBatch, {
          events: [exchangeEvent(exchange, index + 1)],
        })
      ).rejects.toThrow("credential creation time is invalid");

      await t.run(async (ctx) => ctx.db.patch(legacy.userId, { createdAt }));
      await expect(
        t.mutation(internal.credentialUseAudit.recordBatch, {
          events: [
            {
              userId: legacy.userId,
              credentialSource: "legacy_user",
              useId: auditUseId(index + 10),
              operation: "balances_read",
              context: "credential_verification",
              occurredAt: 1_000,
            },
          ],
        })
      ).rejects.toThrow("user creation time is invalid");
    }
  });

  test("batch, ID, timestamp, enum, and object shape validation is strict", async () => {
    const t = backend();
    const tenant = await seedExchangeTenant(t, "user_owner", 1);

    await expect(
      t.mutation(internal.credentialUseAudit.recordBatch, { events: [] })
    ).rejects.toThrow("Invalid credential-use audit batch size");
    await expect(
      t.mutation(internal.credentialUseAudit.recordBatch, {
        events: Array.from({ length: 65 }, (_, index) =>
          exchangeEvent(tenant, index + 1)
        ),
      })
    ).rejects.toThrow("Invalid credential-use audit batch size");

    for (const [label, event] of [
      ["ID", exchangeEvent(tenant, 1, { useId: "not-a-use-id" })],
      ["zero timestamp", exchangeEvent(tenant, 2, { occurredAt: 0 })],
      ["fraction timestamp", exchangeEvent(tenant, 3, { occurredAt: 1.5 })],
      [
        "future timestamp",
        exchangeEvent(tenant, 4, { occurredAt: Number.MAX_SAFE_INTEGER }),
      ],
      ["operation enum", exchangeEvent(tenant, 5, { operation: "sell" })],
      ["context enum", exchangeEvent(tenant, 6, { context: "withdraw" })],
      ["unknown field", exchangeEvent(tenant, 7, { apiKey: "must-be-rejected" })],
      [
        "operation context",
        exchangeEvent(tenant, 8, {
          operation: "buy_order_create",
          context: "balance_view",
        }),
      ],
    ]) {
      let rejected = false;
      try {
        await t.mutation(internal.credentialUseAudit.recordBatch, {
          events: [event] as never,
        });
      } catch {
        rejected = true;
      }
      if (!rejected) {
        throw new Error(`Credential-use audit accepted invalid ${label}`);
      }
    }
  });

  test("every operation has an explicit valid context, including cancellation", async () => {
    const t = backend();
    const tenant = await seedExchangeTenant(t, "user_owner", 1);
    const pairs = [
      ["balances_read", "balance_view"],
      ["orderbook_read", "market_view"],
      ["orders_read", "orders_view"],
      ["trades_read", "trades_view"],
      ["buy_order_create", "manual_strategy"],
      ["order_cancel", "orders_view"],
    ] as const;
    const result = await t.mutation(internal.credentialUseAudit.recordBatch, {
      events: pairs.map(([operation, context], index) =>
        exchangeEvent(tenant, index + 1, { operation, context })
      ),
    });
    expect(result).toEqual({ inserted: pairs.length, duplicates: 0 });
  });

  test("authenticated pagination is bounded, descending, and tenant-scoped", async () => {
    const t = backend();
    const owner = await seedExchangeTenant(t, "user_owner", 1);
    const other = await seedExchangeTenant(t, "user_other", 2);
    await t.mutation(internal.credentialUseAudit.recordBatch, {
      events: [
        exchangeEvent(owner, 1, { occurredAt: 100 }),
        exchangeEvent(owner, 2, { occurredAt: 300 }),
        exchangeEvent(owner, 3, { occurredAt: 200 }),
        exchangeEvent(other, 4, { occurredAt: 400 }),
      ],
    });

    await expect(
      t.query(api.credentialUseAudit.listMine, {
        paginationOpts: { numItems: 2, cursor: null },
      })
    ).rejects.toThrow("Unauthenticated");
    await expect(
      t.withIdentity({ subject: "user_unknown" }).query(
        api.credentialUseAudit.listMine,
        { paginationOpts: { numItems: 2, cursor: null } }
      )
    ).rejects.toThrow("Tenant identity is not provisioned");

    const identity = t.withIdentity({ subject: "user_owner" });
    const first = await identity.query(api.credentialUseAudit.listMine, {
      paginationOpts: { numItems: 2, cursor: null },
    });
    const second = await identity.query(api.credentialUseAudit.listMine, {
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    });
    expect(first.page.map((event) => event.occurredAt)).toEqual([300, 200]);
    expect(second.page.map((event) => event.occurredAt)).toEqual([100]);
    expect(JSON.stringify({ first, second })).not.toContain(auditUseId(4));
    expect(JSON.stringify({ first, second })).not.toContain("user_");
    expect(JSON.stringify({ first, second })).not.toContain("credentialId");

    for (const numItems of [0, -1, 1.5, 101]) {
      await expect(
        identity.query(api.credentialUseAudit.listMine, {
          paginationOpts: { numItems, cursor: null },
        })
      ).rejects.toThrow("Invalid credential-use audit page size");
    }
  });

  test("a cursor cannot expose another tenant's events", async () => {
    const t = backend();
    const owner = await seedExchangeTenant(t, "user_owner", 1);
    const other = await seedExchangeTenant(t, "user_other", 2);
    await t.mutation(internal.credentialUseAudit.recordBatch, {
      events: [
        exchangeEvent(owner, 1, { occurredAt: 100 }),
        exchangeEvent(owner, 2, { occurredAt: 200 }),
        exchangeEvent(other, 3, { occurredAt: 300 }),
      ],
    });
    const first = await t
      .withIdentity({ subject: "user_owner" })
      .query(api.credentialUseAudit.listMine, {
        paginationOpts: { numItems: 1, cursor: null },
      });

    const otherIdentity = t.withIdentity({ subject: "user_other" });
    const allowed = await otherIdentity.query(api.credentialUseAudit.listMine, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    const attempted = await otherIdentity
      .query(api.credentialUseAudit.listMine, {
        paginationOpts: { numItems: 10, cursor: first.continueCursor },
      })
      .then(
        (result) => ({ ok: true as const, result }),
        () => ({ ok: false as const })
      );

    if (attempted.ok) {
      const allowedIds = new Set(allowed.page.map((event) => event.id));
      expect(
        attempted.result.page.every((event) => allowedIds.has(event.id))
      ).toBe(true);
      const ownerIds = new Set(first.page.map((event) => event.id));
      expect(
        attempted.result.page.some((event) => ownerIds.has(event.id))
      ).toBe(false);
    }
  });
});
