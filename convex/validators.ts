import { v } from "convex/values";

export const credentialUseSourceValidator = v.union(
  v.literal("legacy_user"),
  v.literal("exchange_credential")
);

export const credentialUseOperationValidator = v.union(
  v.literal("balances_read"),
  v.literal("orderbook_read"),
  v.literal("orders_read"),
  v.literal("trades_read"),
  v.literal("buy_order_create"),
  v.literal("order_cancel")
);

export const credentialUseContextValidator = v.union(
  v.literal("scheduled_strategy"),
  v.literal("manual_strategy"),
  v.literal("credential_verification"),
  v.literal("balance_view"),
  v.literal("market_view"),
  v.literal("orders_view"),
  v.literal("trades_view"),
  v.literal("order_reconciliation")
);

export const credentialUseEventValidator = v.object({
  userId: v.id("users"),
  credentialSource: credentialUseSourceValidator,
  exchangeCredentialId: v.optional(v.id("exchangeCredentials")),
  useId: v.string(),
  operation: credentialUseOperationValidator,
  context: credentialUseContextValidator,
  occurredAt: v.number(),
});

// Every field is optional because clearing a field in the dashboard stores it as
// absent rather than as a default. Execution treats an absent amount as "never buy"
// and an absent multiplier as 1x, so the stored config is exactly what was configured.
export const strategyConfigValidator = v.object({
  amountAUD: v.optional(v.number()),
  frequency: v.optional(v.string()),
  targetGrowthAUD: v.optional(v.number()),
  baseAmountAUD: v.optional(v.number()),
  multiplierBelow200MA: v.optional(v.number()),
  rsiThresholds: v.optional(
    v.object({
      below30: v.optional(v.number()),
      below40: v.optional(v.number()),
      below50: v.optional(v.number()),
    })
  ),
  drawdownTiers: v.optional(
    v.object({
      down15: v.optional(v.number()),
      down30: v.optional(v.number()),
      down50: v.optional(v.number()),
      down70: v.optional(v.number()),
    })
  ),
  volTiers: v.optional(
    v.object({
      above60: v.optional(v.number()),
      above80: v.optional(v.number()),
    })
  ),
});
