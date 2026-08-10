import { paginationOptsValidator } from "convex/server";
import { v, type Infer } from "convex/values";
import { internalMutation } from "./_generated/server";
import { authenticatedQuery } from "./tenantAuth";
import { credentialUseEventValidator } from "./validators";

// Credential-use writes and exchange integration are deliberately unwired. The
// generated public surface contains only the authenticated, sanitized reader.
// Future low-level Bitaroo instrumentation will create one immutable event for
// each Authorization-bearing fetch dispatch attempt (including each retry), then
// deliver buffered events as non-controlling operational evidence. Audit delivery
// must never retry, rearm, reinterpret, or otherwise influence an order attempt.
const MAX_BATCH_SIZE = 64;
const MAX_PAGE_SIZE = 100;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const USE_ID_PATTERN =
  /^cua_[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type CredentialUseEvent = Infer<typeof credentialUseEventValidator>;

const ALLOWED_CONTEXTS: Record<
  CredentialUseEvent["operation"],
  ReadonlySet<CredentialUseEvent["context"]>
> = {
  balances_read: new Set([
    "scheduled_strategy",
    "manual_strategy",
    "credential_verification",
    "balance_view",
  ]),
  orderbook_read: new Set([
    "scheduled_strategy",
    "manual_strategy",
    "market_view",
  ]),
  orders_read: new Set(["orders_view", "order_reconciliation"]),
  trades_read: new Set(["trades_view", "order_reconciliation"]),
  buy_order_create: new Set(["scheduled_strategy", "manual_strategy"]),
  order_cancel: new Set(["orders_view"]),
};

function sameEvent(left: CredentialUseEvent, right: CredentialUseEvent): boolean {
  return (
    left.userId === right.userId &&
    left.credentialSource === right.credentialSource &&
    left.exchangeCredentialId === right.exchangeCredentialId &&
    left.useId === right.useId &&
    left.operation === right.operation &&
    left.context === right.context &&
    left.occurredAt === right.occurredAt
  );
}

function requireSourceChronology(
  occurredAt: number,
  sourceCreatedAt: number,
  recordedAt: number,
  label: string
): void {
  if (
    !Number.isSafeInteger(sourceCreatedAt) ||
    sourceCreatedAt <= 0 ||
    sourceCreatedAt > recordedAt + MAX_FUTURE_SKEW_MS
  ) {
    throw new Error(`${label} creation time is invalid`);
  }
  if (occurredAt < sourceCreatedAt - MAX_FUTURE_SKEW_MS) {
    throw new Error(`Credential-use audit predates ${label}`);
  }
}

export const recordBatch = internalMutation({
  args: { events: v.array(credentialUseEventValidator) },
  handler: async (ctx, args) => {
    if (args.events.length < 1 || args.events.length > MAX_BATCH_SIZE) {
      throw new Error("Invalid credential-use audit batch size");
    }

    const recordedAt = Date.now();
    const uniqueEvents = new Map<string, CredentialUseEvent>();
    let duplicates = 0;

    for (const event of args.events) {
      if (!USE_ID_PATTERN.test(event.useId)) {
        throw new Error("Invalid credential-use audit ID");
      }
      if (
        !Number.isSafeInteger(event.occurredAt) ||
        event.occurredAt <= 0 ||
        event.occurredAt > recordedAt + MAX_FUTURE_SKEW_MS
      ) {
        throw new Error("Invalid credential-use audit timestamp");
      }
      if (!ALLOWED_CONTEXTS[event.operation].has(event.context)) {
        throw new Error("Invalid credential-use audit operation context");
      }

      const prior = uniqueEvents.get(event.useId);
      if (prior) {
        if (!sameEvent(prior, event)) {
          throw new Error("Conflicting credential-use audit ID");
        }
        duplicates += 1;
        continue;
      }
      uniqueEvents.set(event.useId, event);
    }

    const newEvents: CredentialUseEvent[] = [];
    for (const event of uniqueEvents.values()) {
      const existing = await ctx.db
        .query("credentialUseAuditEvents")
        .withIndex("by_use_id", (q) => q.eq("useId", event.useId))
        .unique();

      if (existing) {
        if (!sameEvent(existing, event)) {
          throw new Error("Conflicting credential-use audit ID");
        }
        duplicates += 1;
        continue;
      }
      newEvents.push(event);
    }

    for (const event of newEvents) {
      const user = await ctx.db.get(event.userId);
      if (!user) {
        throw new Error("Credential-use audit user does not exist");
      }
      requireSourceChronology(
        event.occurredAt,
        user.createdAt,
        recordedAt,
        "its user"
      );

      const credential = await ctx.db
        .query("exchangeCredentials")
        .withIndex("by_user", (q) => q.eq("userId", event.userId))
        .unique();

      if (event.credentialSource === "legacy_user") {
        if (
          event.exchangeCredentialId !== undefined ||
          credential !== null ||
          typeof user.encryptedApiKey !== "string" ||
          user.encryptedApiKey.length === 0 ||
          typeof user.encryptedApiSecret !== "string" ||
          user.encryptedApiSecret.length === 0
        ) {
          throw new Error("Legacy credential-use audit source is invalid");
        }
      } else if (
        event.exchangeCredentialId === undefined ||
        credential?._id !== event.exchangeCredentialId
      ) {
        throw new Error("Tenant credential-use audit source is invalid");
      } else {
        requireSourceChronology(
          event.occurredAt,
          credential.createdAt,
          recordedAt,
          "its credential"
        );
      }
    }

    let inserted = 0;
    for (const event of newEvents) {
      await ctx.db.insert("credentialUseAuditEvents", {
        userId: event.userId,
        credentialSource: event.credentialSource,
        ...(event.exchangeCredentialId
          ? { exchangeCredentialId: event.exchangeCredentialId }
          : {}),
        useId: event.useId,
        operation: event.operation,
        context: event.context,
        occurredAt: event.occurredAt,
        recordedAt,
      });
      inserted += 1;
    }

    return { inserted, duplicates };
  },
});

export const listMine = authenticatedQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    if (
      !Number.isInteger(args.paginationOpts.numItems) ||
      args.paginationOpts.numItems < 1 ||
      args.paginationOpts.numItems > MAX_PAGE_SIZE
    ) {
      throw new Error("Invalid credential-use audit page size");
    }

    const result = await ctx.db
      .query("credentialUseAuditEvents")
      .withIndex("by_user_and_occurred_at", (q) =>
        q.eq("userId", ctx.tenant._id)
      )
      .order("desc")
      .paginate({
        ...args.paginationOpts,
        maximumRowsRead: MAX_PAGE_SIZE,
        maximumBytesRead: 128_000,
      });

    return {
      ...result,
      page: result.page.map((event) => ({
        id: event._id,
        credentialSource: event.credentialSource,
        operation: event.operation,
        context: event.context,
        occurredAt: event.occurredAt,
        recordedAt: event.recordedAt,
      })),
    };
  },
});
