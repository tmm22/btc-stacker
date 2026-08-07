import { v } from "convex/values";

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
