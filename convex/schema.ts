import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  credentialUseContextValidator,
  credentialUseOperationValidator,
  credentialUseSourceValidator,
  strategyConfigValidator,
} from "./validators";

export default defineSchema({
  users: defineTable({
    // Legacy credential storage. These remain readable during the owner migration,
    // but all new identities store credentials in exchangeCredentials instead.
    encryptedApiKey: v.optional(v.string()),
    encryptedApiSecret: v.optional(v.string()),
    workosUserId: v.optional(v.string()),
    email: v.optional(v.string()),
    tradingEnabled: v.optional(v.boolean()),
    createdAt: v.number(),
  })
    .index("by_workos_user_id", ["workosUserId"])
    .index("by_email", ["email"]),

  exchangeCredentials: defineTable({
    userId: v.id("users"),
    encryptedApiKey: v.string(),
    encryptedApiSecret: v.string(),
    verifiedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  credentialUseAuditEvents: defineTable({
    userId: v.id("users"),
    credentialSource: credentialUseSourceValidator,
    exchangeCredentialId: v.optional(v.id("exchangeCredentials")),
    useId: v.string(),
    operation: credentialUseOperationValidator,
    context: credentialUseContextValidator,
    occurredAt: v.number(),
    recordedAt: v.number(),
  })
    .index("by_use_id", ["useId"])
    .index("by_user_and_occurred_at", ["userId", "occurredAt"])
    .index("by_recorded_at", ["recordedAt"]),

  strategies: defineTable({
    userId: v.id("users"),
    type: v.union(
      v.literal("dca"),
      v.literal("value_averaging"),
      v.literal("moving_average"),
      v.literal("rsi"),
      v.literal("drawdown"),
      v.literal("volatility")
    ),
    enabled: v.boolean(),
    config: strategyConfigValidator,
    lastRun: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_type", ["userId", "type"]),

  purchases: defineTable({
    userId: v.id("users"),
    strategyId: v.optional(v.id("strategies")),
    strategyType: v.string(),
    amountAUD: v.number(),
    price: v.number(),
    btcReceived: v.number(),
    orderId: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("filled"),
      v.literal("partial"),
      v.literal("cancelled"),
      v.literal("failed")
    ),
    attemptKey: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_user_and_date", ["userId", "createdAt"])
    .index("by_user_and_attempt_key", ["userId", "attemptKey"])
    .index("by_attempt_key", ["attemptKey"]),

  scheduledJobs: defineTable({
    userId: v.id("users"),
    strategyId: v.id("strategies"),
    cronExpression: v.string(),
    enabled: v.boolean(),
    nextRun: v.number(),
    lastRun: v.optional(v.number()),
    lastAttemptKey: v.optional(v.string()),
    lastAttemptFinalizedAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    lastErrorAt: v.optional(v.number()),
    rearmCount: v.optional(v.number()),
    lastRearmAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_strategy", ["strategyId"])
    .index("by_enabled_and_nextRun", ["enabled", "nextRun"]),

  athState: defineTable({
    athAUD: v.number(),
    updatedAt: v.number(),
    market: v.optional(v.string()),
  }),

  marketSnapshots: defineTable({
    price: v.number(),
    ma200: v.optional(v.number()),
    rsi14: v.optional(v.number()),
    timestamp: v.number(),
  }).index("by_timestamp", ["timestamp"]),

  cronHealth: defineTable({
    key: v.literal("executor"),
    lastTriggerAt: v.number(),
    lastHttpSuccessAt: v.optional(v.number()),
    lastSuccessAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    lastErrorAt: v.optional(v.number()),
    lastJobsProcessed: v.optional(v.number()),
    lastFailedJobs: v.optional(v.number()),
    lastBudgetExhausted: v.optional(v.boolean()),
    lastResponseMalformed: v.optional(v.boolean()),
  }).index("by_key", ["key"]),
});
