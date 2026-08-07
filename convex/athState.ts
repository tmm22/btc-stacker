import { internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";

const MAX_ATH_INCREASE_RATIO = 1.5;

export const get = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("athState").take(1);
    return rows[0] || null;
  },
});

export const set = internalMutation({
  args: {
    athAUD: v.number(),
    force: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("athState").take(1);
    const existing = rows[0];

    if (existing) {
      if (args.force) {
        await ctx.db.patch(existing._id, {
          athAUD: args.athAUD,
          updatedAt: Date.now(),
        });
        return args.athAUD;
      }

      if (args.athAUD > existing.athAUD * MAX_ATH_INCREASE_RATIO) {
        console.warn(
          `Rejected implausible ATH candidate ${args.athAUD} against stored ${existing.athAUD}`
        );
        return existing.athAUD;
      }

      const athAUD = Math.max(existing.athAUD, args.athAUD);
      await ctx.db.patch(existing._id, { athAUD, updatedAt: Date.now() });
      return athAUD;
    }

    await ctx.db.insert("athState", {
      athAUD: args.athAUD,
      updatedAt: Date.now(),
    });
    return args.athAUD;
  },
});

export const reset = internalMutation({
  args: {
    athAUD: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("athState").take(1);
    const existing = rows[0];

    if (existing) {
      if (args.athAUD === undefined) {
        await ctx.db.delete(existing._id);
        return null;
      }

      await ctx.db.patch(existing._id, {
        athAUD: args.athAUD,
        updatedAt: Date.now(),
      });
      return args.athAUD;
    }

    if (args.athAUD === undefined) {
      return null;
    }

    await ctx.db.insert("athState", {
      athAUD: args.athAUD,
      updatedAt: Date.now(),
    });
    return args.athAUD;
  },
});
