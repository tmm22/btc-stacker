import { internalAction, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { summarizeCronResult } from "./cronHealthState";

const MAX_HEARTBEAT_ERROR_LENGTH = 500;

async function writeHeartbeat(
  ctx: ActionCtx,
  args: {
    triggeredAt: number;
    success?: boolean;
    httpSucceeded?: boolean;
    error?: string;
    jobsProcessed?: number;
    failedJobs?: number;
    budgetExhausted?: boolean;
    responseMalformed?: boolean;
  }
): Promise<void> {
  try {
    await ctx.runMutation(internal.cronHealth.record, {
      ...args,
      error: args.error?.slice(0, MAX_HEARTBEAT_ERROR_LENGTH),
    });
  } catch (error) {
    // Observability must never become a prerequisite for scheduled execution.
    console.error(
      "Failed to record cron heartbeat:",
      error instanceof Error ? error.message : "Unknown error"
    );
  }
}

export const run = internalAction({
  args: {},
  handler: async (ctx) => {
    const triggeredAt = Date.now();
    await writeHeartbeat(ctx, { triggeredAt });

    const appUrl = process.env.APP_URL;
    const cronSecret = process.env.CRON_SECRET;

    if (!appUrl || !cronSecret) {
      const error = "APP_URL or CRON_SECRET environment variable is not configured";
      console.error(error);
      await writeHeartbeat(ctx, { triggeredAt, success: false, error });
      return { triggered: false };
    }

    const url = `${appUrl.trim().replace(/\/+$/, "")}/api/cron`;

    try {
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${cronSecret}` },
      });

      if (!response.ok) {
        const error = `Strategy execution trigger failed: ${response.status}`;
        console.error(error);
        await writeHeartbeat(ctx, { triggeredAt, success: false, error });
        return { triggered: false };
      }

      const result = await response.json();
      const {
        jobsProcessed,
        failedJobs,
        budgetExhausted,
        responseMalformed,
        executorSucceeded,
      } = summarizeCronResult(result);
      console.log(
        `Strategy execution completed: ${jobsProcessed} job(s) processed`
      );

      await writeHeartbeat(ctx, {
        triggeredAt,
        success: executorSucceeded,
        httpSucceeded: true,
        error: executorSucceeded
          ? undefined
          : responseMalformed
            ? "Malformed executor response"
            : `${failedJobs} job(s) failed; budget exhausted: ${budgetExhausted}`,
        jobsProcessed,
        failedJobs,
        budgetExhausted,
        responseMalformed,
      });

      return { triggered: true, jobsProcessed };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      console.error(
        "Strategy execution trigger failed:",
        message
      );
      await writeHeartbeat(ctx, { triggeredAt, success: false, error: message });
      return { triggered: false };
    }
  },
});
