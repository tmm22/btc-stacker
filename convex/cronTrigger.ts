import { internalAction } from "./_generated/server";

export const run = internalAction({
  args: {},
  handler: async () => {
    const appUrl = process.env.APP_URL;
    const cronSecret = process.env.CRON_SECRET;

    if (!appUrl || !cronSecret) {
      console.error("APP_URL or CRON_SECRET environment variable is not configured");
      return { triggered: false };
    }

    const url = `${appUrl.trim().replace(/\/+$/, "")}/api/cron`;

    try {
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${cronSecret}` },
      });

      if (!response.ok) {
        console.error("Strategy execution trigger failed:", response.status);
        return { triggered: false };
      }

      const result = await response.json();
      console.log(
        `Strategy execution completed: ${result?.jobsProcessed ?? 0} job(s) processed`
      );

      return { triggered: true, jobsProcessed: result?.jobsProcessed ?? 0 };
    } catch (error) {
      console.error(
        "Strategy execution trigger failed:",
        error instanceof Error ? error.message : "Unknown error"
      );
      return { triggered: false };
    }
  },
});
