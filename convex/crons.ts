import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Hourly, so per-strategy cron expressions land within an hour of their configured
// time instead of only at a single daily tick. Minute 17 avoids top-of-hour peak load.
// Never use crons.interval here: interval crons also fire on every deployment, which
// would place real orders on deploy.
crons.hourly(
  "execute due strategies",
  { minuteUTC: 17 },
  internal.cronTrigger.run
);

export default crons;
