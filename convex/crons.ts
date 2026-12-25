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

// While the user is quietly playing (fresh screen activity, no chat),
// naturally open a game-related line every few minutes.
crons.interval(
  "idle game chat",
  { minutes: 5 },
  internal.proactive.gameChatTick,
  {},
);

// Screenshots only live for a day: purge files + rows older than the window.
crons.interval(
  "purge old screenshots",
  { hours: 1 },
  internal.cleanup.purgeOldSnapshots,
  { retentionHours: 24 },
);

// Usage events only need to live long enough for the weekly view.
crons.interval(
  "purge old usage",
  { hours: 24 },
  internal.cleanup.purgeOldUsage,
  { retentionDays: 90 },
);

// Error-log rows are shown for the last 7 days.
crons.interval(
  "purge old errors",
  { hours: 24 },
  internal.cleanup.purgeOldErrors,
  { retentionDays: 30 },
);

// Recovery for cleanup batches that were interrupted by a network/action error.
crons.interval(
  "resume stuck cleanup jobs",
  { hours: 1 },
  internal.cleanupTasks.resumeStalledCleanups,
  {},
);

export default crons;
