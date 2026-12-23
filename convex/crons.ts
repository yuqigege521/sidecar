import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Look for something to bring up for users who enabled proactive check-ins.
crons.interval(
  "proactive check-ins",
  { minutes: 30 },
  internal.proactive.tick,
  {},
);

// Screenshots only live for a day: purge files + rows older than the window.
crons.interval(
  "purge old screenshots",
  { hours: 1 },
  internal.cleanup.purgeOldSnapshots,
  { retentionHours: 24 },
);

export default crons;
