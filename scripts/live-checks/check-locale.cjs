// Focused live check: initialize a default locale without replacing a later
// explicit user choice. Uses only a new device-scoped fixture and clears its
// content (the existing clear-all-data contract retains the account row).
const { randomUUID } = require("node:crypto");
const { client, fn, run, waitFor, check, finish } = require("./lib.cjs");

const deviceId = `locale-check-${randomUUID()}`;
let userId = null;

(async () => {
  try {
    const preexisting = await client.query(fn("users:getByDevice"), { deviceId });
    check("the isolated fixture has no preexisting user", preexisting === null);
    if (preexisting) throw new Error("Refusing to mutate a preexisting profile");

    userId = await client.mutation(fn("users:login"), {
      deviceId, nickname: "Locale QA", lang: "en",
    });
    const initial = await client.query(fn("users:getByDevice"), { deviceId });
    check("first sign-in initializes English", initial?.lang === "en");

    await client.mutation(fn("users:login"), {
      deviceId, nickname: "Locale QA", lang: "zh",
    });
    const next = await client.query(fn("users:getByDevice"), { deviceId });
    check("another environment does not override the initialized language", next?.lang === "en");

    await client.mutation(fn("users:setLang"), { userId, lang: "zh" });
    const chosen = await client.query(fn("users:getByDevice"), { deviceId });
    check("a manual language choice is retained", chosen?.lang === "zh");

    await client.mutation(fn("users:login"), {
      deviceId, nickname: "Locale QA", lang: "en",
    });
    const final = await client.query(fn("users:getByDevice"), { deviceId });
    check("subsequent locale detection does not override the manual choice", final?.lang === "zh");
  } catch (error) {
    check("language initialization live check", false, String(error));
  } finally {
    try {
      if (userId) {
        const { jobId } = await client.mutation(fn("sessions:clearMyData"), { userId });
        check("the fixture has an account cleanup job", Boolean(jobId));
        const completed = await waitFor(async () => {
          const result = run("cleanupTasks:cleanupProgress", { jobId });
          if (!result.ok) throw new Error(result.err || "Could not read cleanup progress");
          const job = JSON.parse(result.out);
          return job?.stage === "done" ? job : null;
        }, { tries: 25, every: 1000 });
        check("fixture cleanup reaches the completed stage", completed?.stage === "done");
        const retained = await client.query(fn("users:getByDevice"), { deviceId });
        check("the account row survives by the existing data-cleanup contract", retained?._id === userId);
        const sessions = await client.query(fn("sidecar:listSessions"), { userId });
        check("the fixture's application data is empty", Array.isArray(sessions) && sessions.length === 0);
      }
    } catch (error) {
      check("fixture cleanup", false, String(error));
    }
    finish();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
