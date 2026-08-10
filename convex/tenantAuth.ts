import { customCtx, customQuery } from "convex-helpers/server/customFunctions";
import { query } from "./_generated/server";

// This is the only module allowed to import Convex's raw public query builder.
// Public tenant functions must use this builder so authentication and exact-
// subject resolution cannot be forgotten by an individual handler.
export const authenticatedQuery = customQuery(
  query,
  customCtx(async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity?.subject) {
      throw new Error("Unauthenticated");
    }

    // WorkOS `sub` is the stable tenant key. `unique()` deliberately fails
    // closed if corrupt or duplicated identity rows ever exist.
    const tenant = await ctx.db
      .query("users")
      .withIndex("by_workos_user_id", (q) =>
        q.eq("workosUserId", identity.subject)
      )
      .unique();

    if (!tenant) {
      throw new Error("Tenant identity is not provisioned");
    }

    return { tenant };
  })
);
