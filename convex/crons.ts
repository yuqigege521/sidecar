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

export default crons;
